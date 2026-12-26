import { spawn } from 'node:child_process';
import { copyFileSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WorktreeCreation } from '../src/application/ports';
import { createPrimaryWithLinked, mustGit } from './helpers/gitFixture';

/**
 * Loads the *built* bundle (dist/extension.js) in a sandbox that provides a
 * stubbed `vscode` module. Unit tests import the TypeScript sources, where
 * node_modules is available; only this test catches artifacts that fail
 * outside the repository, such as a dependency esbuild could not follow.
 */
const BUNDLE = resolve(process.cwd(), 'dist/extension.js');
const STUB = resolve(process.cwd(), 'test/helpers/vscodeStub.cjs');

interface TreeProviderLike {
  getChildren(element?: unknown): unknown[];
  getTreeItem(element: unknown): { label: string; contextValue?: string; id?: string; command?: { command: string; arguments: unknown[] } };
  getParent(element: unknown): unknown;
}

interface StubState {
  outputChannels: string[];
  outputLines: Record<string, string[]>;
  treeViews: { id: string; badge?: { value: number; tooltip: string }; options: { treeDataProvider: TreeProviderLike } }[];
  terminals: unknown[];
  subscriptions: Record<string, Set<unknown> | undefined>;
  executed: { id: string; args: unknown[] }[];
  messages: string[];
  inputs: { branch?: string; base?: string; confirm?: string; mode?: string; existingBranch?: string };
  commands: Map<string, unknown>;
  contexts: Record<string, unknown>;
  workspaceFolders: { uri: { scheme: string; fsPath: string } }[] | undefined;
  reset(): void;
}

interface TestApi {
  refreshAll(): Promise<void>;
  refreshAgents(): Promise<void>;
  worktreeNode(path: string): unknown;
  createWorktree(repoPath: string, request: WorktreeCreation): Promise<string>;
  removeWorktree(repoPath: string, worktreePath: string): Promise<void>;
}

interface BundleModule {
  activate(context: unknown): TestApi | undefined;
  deactivate(): void;
}

interface Manifest {
  contributes: { commands: { command: string }[] };
}

const EXTENSION_MODE_TEST = 3;

function makeContext(extensionMode = 1): { subscriptions: { dispose(): void }[]; extensionMode: number; extensionUri: unknown; globalState: unknown } {
  const data = new Map<string, unknown>();
  return {
    subscriptions: [],
    extensionUri: { scheme: 'file', fsPath: '/ext' },
    extensionMode,
    globalState: {
      get: (key: string) => data.get(key),
      update: (key: string, value: unknown) => {
        data.set(key, value);
        return Promise.resolve();
      },
    },
  };
}

function disposeAll(context: { subscriptions: { dispose(): void }[] }): void {
  for (const subscription of context.subscriptions) subscription.dispose();
}

let sandbox: string;
let bundle: BundleModule;
let stub: StubState;

function projectsView(): StubState['treeViews'][number] {
  const view = stub.treeViews[0];
  if (view === undefined) throw new Error('expected the projects tree view');
  return view;
}

beforeAll(() => {
  if (!existsSync(BUNDLE)) {
    throw new Error(`${BUNDLE} is missing - run "npm run build" before the tests`);
  }

  sandbox = mkdtempSync(join(tmpdir(), 'wa-bundle-'));
  const vscodeModule = join(sandbox, 'node_modules', 'vscode');
  mkdirSync(vscodeModule, { recursive: true });
  writeFileSync(
    join(vscodeModule, 'package.json'),
    JSON.stringify({ name: 'vscode', version: '0.0.0', main: 'index.js' }),
  );
  copyFileSync(STUB, join(vscodeModule, 'index.js'));

  mkdirSync(join(sandbox, 'dist'), { recursive: true });
  copyFileSync(BUNDLE, join(sandbox, 'dist', 'extension.js'));

  const requireFromSandbox = createRequire(join(sandbox, 'entry.js'));
  bundle = requireFromSandbox(join(sandbox, 'dist', 'extension.js')) as BundleModule;
  stub = (globalThis as unknown as { __vscodeStub: StubState }).__vscodeStub;
});

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe('built extension bundle', () => {
  beforeEach(() => {
    stub.reset();
  });

  it('exports activate and deactivate', () => {
    expect(typeof bundle.activate).toBe('function');
    expect(typeof bundle.deactivate).toBe('function');
  });

  it('activates, creating the output channel and the projects view', () => {
    const context = makeContext();

    expect(bundle.activate(context)).toBeUndefined();

    expect(stub.outputChannels).toContain('Worktree Agents');
    expect(stub.treeViews.map((view) => view.id)).toEqual(['worktreeAgents.projects']);
    disposeAll(context);
  });

  it('registers exactly the commands the manifest declares', () => {
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as Manifest;
    const context = makeContext();
    bundle.activate(context);

    expect([...stub.commands.keys()].sort()).toEqual(manifest.contributes.commands.map((c) => c.command).sort());
    disposeAll(context);
  });

  it('serves the project and its worktrees through the tree provider', async () => {
    const fixture = createPrimaryWithLinked();
    try {
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      expect(api).toBeDefined();
      await api?.refreshAll();

      const provider = projectsView().options.treeDataProvider;
      const roots = provider.getChildren();
      expect(roots).toHaveLength(1);
      expect(provider.getTreeItem(roots[0]).contextValue).toBe('project.workspace');
      expect(stub.contexts['worktreeAgents.hasProjects']).toBe(true);

      const children = provider.getChildren(roots[0]);
      expect(children.map((child) => provider.getTreeItem(child).contextValue)).toEqual(['worktree.primary', 'worktree.linked']);
      expect(provider.getParent(children[1])).toEqual(roots[0]);
      expect(api?.worktreeNode(fixture.worktree)).toBeDefined();
      disposeAll(context);
    } finally {
      fixture.dispose();
    }
  });

  it('reports a disabled Git extension when creating a worktree from the command', async () => {
    const fixture = createPrimaryWithLinked();
    try {
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      stub.inputs = { mode: 'New branch', branch: 'feat/new', base: 'main' };
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      await api?.refreshAll();

      const provider = projectsView().options.treeDataProvider;
      const create = stub.commands.get('worktreeAgents.createWorktree') as (node: unknown) => Promise<void>;
      await create(provider.getChildren()[0]);

      expect(stub.messages.some((m) => m.includes('built-in Git extension is disabled'))).toBe(true);
      await expect(api?.createWorktree(fixture.main, { kind: 'newBranch', branch: 'feature', base: 'main' })).rejects.toThrow('Branch already exists');
      disposeAll(context);
    } finally {
      fixture.dispose();
    }
  });

  it('creates from an existing branch without asking for a new branch name', async () => {
    const fixture = createPrimaryWithLinked();
    mustGit(['branch', 'e2e-local'], fixture.main);
    try {
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      stub.inputs = { mode: 'Existing branch', existingBranch: 'e2e-local' };
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      await api?.refreshAll();

      const provider = projectsView().options.treeDataProvider;
      const create = stub.commands.get('worktreeAgents.createWorktree') as (node: unknown) => Promise<void>;
      await create(provider.getChildren()[0]);

      expect(stub.messages.some((m) => m.includes('built-in Git extension is disabled'))).toBe(true);
      disposeAll(context);
    } finally {
      fixture.dispose();
    }
  });

  it('routes a remote branch selected in the command to worktree creation', async () => {
    const fixture = createPrimaryWithLinked();
    mustGit(['remote', 'add', 'origin', 'https://example.invalid/x.git'], fixture.main);
    const sha = mustGit(['rev-parse', 'main'], fixture.main).trim();
    mustGit(['update-ref', 'refs/remotes/origin/remote-only', sha], fixture.main);
    try {
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      stub.inputs = { mode: 'Existing branch', existingBranch: 'origin/remote-only' };
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      await api?.refreshAll();

      const provider = projectsView().options.treeDataProvider;
      const create = stub.commands.get('worktreeAgents.createWorktree') as (node: unknown) => Promise<void>;
      await create(provider.getChildren()[0]);

      expect(stub.messages.some((m) => m.includes('built-in Git extension is disabled'))).toBe(true);
      expect(stub.messages.some((m) => m.includes('no branches available'))).toBe(false);
      disposeAll(context);
    } finally {
      fixture.dispose();
    }
  });

  it('asks for confirmation before removing a worktree and refuses the primary', async () => {
    const fixture = createPrimaryWithLinked();
    try {
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      await api?.refreshAll();

      const provider = projectsView().options.treeDataProvider;
      const [primary, linked] = provider.getChildren(provider.getChildren()[0]);
      const remove = stub.commands.get('worktreeAgents.removeWorktree') as (node: unknown) => Promise<void>;

      // Cancelled confirmation: nothing is attempted.
      await remove(linked);
      expect(stub.messages.some((m) => m.includes('disabled'))).toBe(false);

      stub.inputs = { confirm: 'Remove' };
      await remove(linked);
      expect(stub.messages.some((m) => m.includes('built-in Git extension is disabled'))).toBe(true);

      stub.messages.length = 0;
      await remove(primary);
      expect(stub.messages).toContain('Select a linked worktree in the Worktree Agents view.');
      disposeAll(context);
    } finally {
      fixture.dispose();
    }
  });

  it('registers and disposes the agent poller subscriptions', () => {
    const context = makeContext();
    bundle.activate(context);
    expect(stub.subscriptions['onDidOpenTerminal']?.size).toBe(1);
    disposeAll(context);
    expect(stub.subscriptions['onDidOpenTerminal']?.size).toBe(0);
  });

  it('shows a detected agent under its worktree, sets the badge and focuses the terminal', async () => {
    const fixture = createPrimaryWithLinked();
    const bin = mkdtempSync(join(tmpdir(), 'wa-bundle-agent-'));
    // A symlink to node named like the agent: its argv0 basename is what the matcher sees.
    const hold = join(bin, 'hold.js');
    writeFileSync(hold, 'setTimeout(() => {}, 120000);\n');
    symlinkSync(process.execPath, join(bin, 'claude'));
    const shell = spawn('sh', ['-c', `"${join(bin, 'claude')}" "${hold}" & wait`], { cwd: fixture.worktree, detached: true, stdio: 'ignore' });
    const shown: unknown[] = [];
    try {
      // Give sh time to start the child; detection only needs it to exist.
      await new Promise((r) => setTimeout(r, 500));
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      stub.terminals.push({ name: 'agent shell', creationOptions: {}, processId: Promise.resolve(shell.pid), exitStatus: undefined, show: (...args: unknown[]) => { shown.push(args); } });
      const context = makeContext(EXTENSION_MODE_TEST);
      const api = bundle.activate(context);
      await api?.refreshAll();

      expect(projectsView().badge).toEqual({ value: 1, tooltip: '1 agent terminal' });
      const provider = projectsView().options.treeDataProvider;
      const worktree = provider.getChildren(provider.getChildren()[0])[1];
      const [agentNode] = provider.getChildren(worktree);
      const item = provider.getTreeItem(agentNode);
      expect(item.contextValue).toBe('agentTerminal');
      expect(item.command?.command).toBe('worktreeAgents.focusTerminal');

      const focus = stub.commands.get('worktreeAgents.focusTerminal') as (id: string) => Promise<void>;
      await focus(item.command?.arguments[0] as string);
      expect(shown).toEqual([[false]]);

      disposeAll(context);
    } finally {
      if (shell.pid !== undefined) process.kill(-shell.pid, 'SIGKILL');
      rmSync(bin, { recursive: true, force: true });
      fixture.dispose();
    }
  });

  it('tells the user when the terminal behind a node is gone', async () => {
    const context = makeContext();
    bundle.activate(context);
    const focus = stub.commands.get('worktreeAgents.focusTerminal') as (id: string) => Promise<void>;
    await focus('terminal-404');
    expect(stub.messages).toContain('That terminal is no longer open.');
    disposeAll(context);
  });

  it('prints diagnostics to the output channel', async () => {
    const context = makeContext();
    bundle.activate(context);
    const run = stub.commands.get('worktreeAgents.diagnostics') as () => Promise<void>;
    await run();
    const lines = stub.outputLines['Worktree Agents'] ?? [];
    expect(lines.some((line) => line.startsWith('Platform: '))).toBe(true);
    expect(lines.some((line) => line.includes('Detection') || line.includes('No detection'))).toBe(true);
    disposeAll(context);
  });

  it('registers no commands on an unsupported platform', () => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const context = makeContext();
      bundle.activate(context);
      expect(stub.commands.size).toBe(0);
      expect(stub.contexts['worktreeAgents.unsupportedPlatform']).toBe(true);
      expect(stub.treeViews.map((view) => view.id)).toEqual(['worktreeAgents.projects']);
      disposeAll(context);
    } finally {
      Object.defineProperty(process, 'platform', original);
    }
  });
});
