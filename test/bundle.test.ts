import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrimaryWithLinked } from './helpers/gitFixture';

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
  getTreeItem(element: unknown): { label: string; contextValue?: string; id?: string };
  getParent(element: unknown): unknown;
}

interface StubState {
  outputChannels: string[];
  treeViews: { id: string; options: { treeDataProvider: TreeProviderLike } }[];
  executed: { id: string; args: unknown[] }[];
  messages: string[];
  commands: Map<string, unknown>;
  contexts: Record<string, unknown>;
  workspaceFolders: { uri: { scheme: string; fsPath: string } }[] | undefined;
  reset(): void;
}

interface TestApi {
  refreshAll(): Promise<void>;
  worktreeNode(path: string): unknown;
}

interface BundleModule {
  activate(context: unknown): TestApi | undefined;
  deactivate(): void;
}

interface Manifest {
  contributes: { commands: { command: string }[] };
}

const EXTENSION_MODE_TEST = 3;

function makeContext(extensionMode = 1): { subscriptions: { dispose(): void }[]; extensionMode: number; globalState: unknown } {
  const data = new Map<string, unknown>();
  return {
    subscriptions: [],
    extensionMode,
    globalState: {
      get: (key: string) => data.get(key),
      update: async (key: string, value: unknown) => {
        data.set(key, value);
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

      const provider = stub.treeViews[0].options.treeDataProvider;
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
