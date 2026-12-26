import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as vscode from 'vscode';
import { describe, expect, it } from 'vitest';
import { activate, deactivate, type TestApi } from '../../src/entrypoints/extension';
import type { TreeNode } from '../../src/entrypoints/vscode/treeNodes';
import type { GitExtensionApi, GitRepositoryApi } from '../../src/infrastructure/vscode/gitExtension';
import { createPrimaryWithLinked, mustGit } from '../helpers/gitFixture';
import { fireTaskEndProcess, VSCODE_EVENTS, vscodeStub, type StubTerminal } from '../helpers/vscodeState';

function makeContext(extensionMode: vscode.ExtensionMode = vscode.ExtensionMode.Production): vscode.ExtensionContext {
  const data = new Map<string, unknown>();
  const context = {
    subscriptions: [] as { dispose(): void }[],
    extensionUri: vscode.Uri.file('/ext'),
    extensionMode,
    globalState: {
      get: (key: string): unknown => data.get(key),
      update: (key: string, value: unknown): Promise<void> => {
        data.set(key, value);
        return Promise.resolve();
      },
    },
  };
  return context as unknown as vscode.ExtensionContext;
}

function disposeContext(context: vscode.ExtensionContext): void {
  for (const subscription of context.subscriptions.splice(0)) subscription.dispose();
}

function firstTreeView() {
  const view = vscodeStub().treeViews[0];
  if (view === undefined) throw new Error('expected a tree view');
  return view;
}

function outputLines(): string[] {
  const lines = vscodeStub().outputLines['Worktree Agents'];
  if (lines === undefined) throw new Error('expected Worktree Agents output lines');
  return lines;
}

type CreateOptions = NonNullable<Parameters<GitRepositoryApi['createWorktree']>[0]>;
type DeleteOptions = NonNullable<Parameters<GitRepositoryApi['deleteWorktree']>[1]>;

class FakeRepo implements GitRepositoryApi {
  readonly rootUri: vscode.Uri;
  readonly created: (CreateOptions | undefined)[] = [];
  readonly upstreams: { name: string; upstream: string }[] = [];
  readonly deleted: { path: string; options: DeleteOptions | undefined }[] = [];
  createHandler?: (options: CreateOptions | undefined) => string | Promise<string>;
  deleteHandler?: (path: string, options: DeleteOptions | undefined) => void | Promise<void>;

  constructor(root: string) {
    this.rootUri = vscode.Uri.file(root);
  }

  async createWorktree(options?: CreateOptions): Promise<string> {
    this.created.push(options);
    if (this.createHandler) return this.createHandler(options);
    if (options?.path) return options.path;
    return join(`${this.rootUri.fsPath}.worktrees`, (options?.branch ?? 'worktree').replaceAll('/', '-'));
  }

  setBranchUpstream(name: string, upstream: string): Promise<void> {
    this.upstreams.push({ name, upstream });
    return Promise.resolve();
  }

  async deleteWorktree(path: string, options?: DeleteOptions): Promise<void> {
    this.deleted.push({ path, options });
    await this.deleteHandler?.(path, options);
  }
}

class FakeApi implements GitExtensionApi {
  git = { path: 'git' };

  constructor(private readonly repo: GitRepositoryApi) {}

  getRepository(uri: vscode.Uri): GitRepositoryApi | null {
    return this.repo.rootUri.fsPath === uri.fsPath ? this.repo : null;
  }

  openRepository(uri: vscode.Uri): Promise<GitRepositoryApi | null> {
    return Promise.resolve(this.getRepository(uri));
  }
}

function useGitExtension(api: GitExtensionApi): void {
  vscodeStub().extensions.set('vscode.git', { isActive: true, exports: { getAPI: () => api } });
}

async function runCommand(id: string, ...args: unknown[]): Promise<void> {
  const handler = vscodeStub().commands.get(id);
  if (typeof handler !== 'function') throw new Error(`Command not registered: ${id}`);
  await (handler as (...handlerArgs: unknown[]) => unknown)(...args);
}

describe('extension activation', () => {
  it('activates on an unsupported platform with an empty view and no commands', () => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const context = makeContext();
    try {
      const api = activate(context);
      const stub = vscodeStub();

      expect(api).toBeUndefined();
      expect(stub.outputChannels).toEqual(['Worktree Agents']);
      expect(stub.commands.size).toBe(0);
      expect(stub.contexts['worktreeAgents.unsupportedPlatform']).toBe(true);
      expect(stub.executed).toContainEqual({ id: 'setContext', args: ['worktreeAgents.unsupportedPlatform', true] });
      expect(stub.outputLines['Worktree Agents']).toContain('Worktree Agents does not support win32.');
      expect(stub.treeViews.map((view) => view.id)).toEqual(['worktreeAgents.projects']);
      expect(context.subscriptions).toHaveLength(2);

      const provider = firstTreeView().options.treeDataProvider;
      expect(provider.getChildren()).toEqual([]);
      const element = { label: 'empty row' };
      expect(provider.getTreeItem(element)).toBe(element);
    } finally {
      disposeContext(context);
      Object.defineProperty(process, 'platform', original);
    }
  });

  it('registers the view, manifest commands and providers in production mode and disposes them', () => {
    const context = makeContext(vscode.ExtensionMode.Production);
    try {
      const api = activate(context);
      const stub = vscodeStub();
      const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
        contributes: { commands: { command: string }[] };
      };

      expect(api).toBeUndefined();
      expect(stub.outputChannels).toEqual(['Worktree Agents']);
      expect(outputLines().some((line) => line.includes(`Activated on ${process.platform}.`))).toBe(true);
      expect(stub.treeViews).toHaveLength(1);
      const view = firstTreeView();
      expect(view.id).toBe('worktreeAgents.projects');
      expect(view.options.showCollapseAll).toBe(true);
      expect(stub.fileDecorationProviders).toHaveLength(1);
      expect(stub.textDocumentContentProviders.has('worktree-agents-head')).toBe(true);
      expect([...stub.commands.keys()].sort()).toEqual(manifest.contributes.commands.map((c) => c.command).sort());
      expect(context.subscriptions.length).toBeGreaterThan(manifest.contributes.commands.length);

      disposeContext(context);
      expect(stub.commands.size).toBe(0);
      expect(stub.textDocumentContentProviders.has('worktree-agents-head')).toBe(false);
      expect(stub.fileDecorationProviders).toHaveLength(0);
      expect(view.disposed).toBe(true);
      for (const listeners of Object.values(stub.subscriptions)) expect(listeners?.size ?? 0).toBe(0);
    } finally {
      disposeContext(context);
    }
  });

  it('exposes the TestApi, refreshes the model and follows selection changes in test mode', async () => {
    const fixture = createPrimaryWithLinked();
    const context = makeContext(vscode.ExtensionMode.Test);
    try {
      vscodeStub().workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      const api = activate(context);
      expect(api).toBeDefined();
      const testApi = api as TestApi;
      expect(Object.keys(testApi).sort()).toEqual([
        'createWorktree', 'model', 'refreshAgents', 'refreshAll', 'removeWorktree', 'runScript', 'worktreeNode',
      ]);

      await testApi.refreshAll();
      const model = testApi.model();
      expect(model.projects).toHaveLength(1);
      expect(model.projects[0]?.project.path).toBe(fixture.main);
      expect(model.projects[0]?.project.source).toBe('workspace');
      expect(model.projects[0]?.worktrees.map((entry) => entry.worktree.path)).toEqual([fixture.main, fixture.worktree]);
      await expect(testApi.refreshAgents()).resolves.toBeUndefined();

      const node = testApi.worktreeNode(fixture.worktree);
      expect(node?.kind).toBe('worktree');
      expect(testApi.worktreeNode(join(fixture.root, 'missing'))).toBeUndefined();

      const view = firstTreeView();
      const projectNode = view.options.treeDataProvider.getChildren()[0];
      view.fireDidChangeSelection([node]);
      view.fireDidChangeSelection([projectNode]);
      view.fireDidChangeSelection([]);
      expect(() => { deactivate(); }).not.toThrow();
    } finally {
      disposeContext(context);
      fixture.dispose();
    }
  });

  it('runs a script through the real task runner', async () => {
    const fixture = createPrimaryWithLinked();
    const context = makeContext(vscode.ExtensionMode.Test);
    try {
      const stub = vscodeStub();
      stub.executeTaskHook = (_task, execution) => {
        fireTaskEndProcess(execution, 7);
      };
      const api = activate(context) as TestApi;
      const result = await api.runScript({
        cwd: fixture.worktree,
        env: { WORKTREE_PATH: fixture.worktree },
        commands: ['echo ready'],
      });

      expect(result).toEqual({ exitCode: 7 });
      expect(stub.tasks).toHaveLength(1);
      const task = stub.tasks[0];
      if (task === undefined) throw new Error('expected a task');
      expect(task.name).toBe('E2E script');
      expect(task.source).toBe('Worktree Agents');
      expect(Object.keys(task.definition).sort()).toEqual(['id', 'type']);
      expect(task.definition.type).toBe('worktreeAgents');
      expect(typeof task.definition.id).toBe('string');
      expect(task.execution.process).toBe('/bin/sh');
      expect(stub.listenerCount(VSCODE_EVENTS.endTaskProcess)).toBe(0);
      expect(stub.listenerCount(VSCODE_EVENTS.endTask)).toBe(0);
    } finally {
      disposeContext(context);
      fixture.dispose();
    }
  });

  it('creates worktrees through the Git extension writer and rejects when it is disabled', async () => {
    const fixture = createPrimaryWithLinked();
    const context = makeContext(vscode.ExtensionMode.Test);
    try {
      const stub = vscodeStub();
      const api = activate(context) as TestApi;

      await expect(api.createWorktree(fixture.main, { kind: 'newBranch', branch: 'no-git', base: 'main' }))
        .rejects.toThrow('built-in Git extension is disabled');

      const repo = new FakeRepo(fixture.main);
      useGitExtension(new FakeApi(repo));

      const created = await api.createWorktree(fixture.main, { kind: 'newBranch', branch: 'new-branch', base: 'main' });
      expect(created).toBe(join(`${fixture.main}.worktrees`, 'new-branch'));
      expect(repo.created).toContainEqual({ branch: 'new-branch', commitish: 'main', noTrack: true });

      const defaultExisting = join(dirname(fixture.main), 'main.worktrees', 'feat-x');
      await expect(api.createWorktree(fixture.main, { kind: 'existingBranch', branch: 'feat/x' })).resolves.toBe(defaultExisting);
      expect(repo.created).toContainEqual({ path: defaultExisting, commitish: 'feat/x' });

      stub.configuration.set('git.branchPrefix', 'feat/');
      const prefixed = join(dirname(fixture.main), 'main.worktrees', 'y');
      await expect(api.createWorktree(fixture.main, { kind: 'existingBranch', branch: 'feat/y' })).resolves.toBe(prefixed);
      expect(repo.created).toContainEqual({ path: prefixed, commitish: 'feat/y' });

      const tracked = await api.createWorktree(fixture.main, {
        kind: 'trackingBranch',
        branch: 'remote-feature',
        remoteRef: 'origin/remote-feature',
      });
      expect(tracked).toBe(join(`${fixture.main}.worktrees`, 'remote-feature'));
      expect(repo.created).toContainEqual({ branch: 'remote-feature', commitish: 'origin/remote-feature' });
      expect(repo.upstreams).toContainEqual({ name: 'remote-feature', upstream: 'origin/remote-feature' });
    } finally {
      disposeContext(context);
      fixture.dispose();
    }
  });

  it('reveals a created worktree from the create command whether or not it appears in the refreshed tree', async () => {
    const fixture = createPrimaryWithLinked();
    const context = makeContext(vscode.ExtensionMode.Test);
    try {
      const stub = vscodeStub();
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      const repo = new FakeRepo(fixture.main);
      useGitExtension(new FakeApi(repo));
      const api = activate(context) as TestApi;
      await api.refreshAll();
      const view = firstTreeView();
      const projectNode = view.options.treeDataProvider.getChildren()[0];

      repo.createHandler = () => join(fixture.root, 'ghost-worktree');
      stub.inputs = { mode: 'New branch', branch: 'ghost', base: 'main' };
      await runCommand('worktreeAgents.createWorktree', projectNode);
      expect(view.revealCalls).toEqual([]);
      expect(stub.messages.some((message) => message.includes('Created worktree ghost.'))).toBe(true);

      repo.createHandler = (options) => {
        const branch = options?.branch ?? 'missing';
        const path = join(fixture.root, `wt-${branch}`);
        mustGit(['worktree', 'add', '-q', '-b', branch, path], fixture.main);
        return path;
      };
      stub.inputs.branch = 'revealed';
      await runCommand('worktreeAgents.createWorktree', projectNode);
      expect(view.revealCalls).toHaveLength(1);
      const revealCall = view.revealCalls[0];
      if (revealCall === undefined) throw new Error('expected a reveal call');
      expect((revealCall.node as TreeNode).kind).toBe('worktree');
      expect(revealCall.options).toEqual({ select: true, focus: true, expand: true });
    } finally {
      disposeContext(context);
      fixture.dispose();
    }
  });

  it('removes linked worktrees with default and explicit options and rejects unknown paths', async () => {
    const fixture = createPrimaryWithLinked();
    const context = makeContext(vscode.ExtensionMode.Test);
    try {
      const stub = vscodeStub();
      stub.workspaceFolders = [{ uri: { scheme: 'file', fsPath: fixture.main } }];
      const repo = new FakeRepo(fixture.main);
      useGitExtension(new FakeApi(repo));
      const api = activate(context) as TestApi;
      await api.refreshAll();

      const missing = join(fixture.root, 'missing');
      await expect(api.removeWorktree(fixture.main, missing)).rejects.toThrow(`No worktree at ${missing}`);

      let disposed = 0;
      const terminal: StubTerminal = {
        name: 'worktree shell',
        creationOptions: { cwd: fixture.worktree },
        exitStatus: undefined,
        dispose: () => { disposed += 1; },
      };
      stub.terminals.push(terminal);

      await expect(api.removeWorktree(fixture.main, fixture.worktree)).resolves.toEqual({});
      expect(repo.deleted[0]).toEqual({ path: fixture.worktree, options: { label: 'feature' } });
      expect(disposed).toBe(1);

      await expect(api.removeWorktree(fixture.main, fixture.worktree, { force: true, closeTerminals: false })).resolves.toEqual({});
      expect(repo.deleted[1]).toEqual({ path: fixture.worktree, options: { label: 'feature', force: true } });
      expect(disposed).toBe(1);

      const withBranch = await api.removeWorktree(fixture.main, fixture.worktree, { deleteBranch: true, force: true, closeTerminals: false });
      expect(repo.deleted[2]).toEqual({ path: fixture.worktree, options: { label: 'feature', force: true } });
      expect(withBranch.branch?.branch).toBe('feature');
    } finally {
      disposeContext(context);
      fixture.dispose();
    }
  });

  it('prints a diagnostics report with git available', async () => {
    const context = makeContext(vscode.ExtensionMode.Production);
    try {
      activate(context);
      await runCommand('worktreeAgents.diagnostics');
      const report = outputLines().find((line) => line.startsWith('Platform: '));
      expect(report).toBeDefined();
      expect(report).toContain(`Platform: ${process.platform}`);
      expect(report).toContain(`Process adapters: ${process.platform === 'darwin' ? 'ps + lsof' : 'ps + /proc'}`);
      expect(report).toMatch(/Git: git version \d/);
      expect(report).toContain('Agent definitions: ');
      expect(report).toContain('"id":"claude"');
      expect(report).toContain('Detection at ');
    } finally {
      disposeContext(context);
    }
  });

  it('prints a diagnostics report when git cannot run', async () => {
    const context = makeContext(vscode.ExtensionMode.Production);
    try {
      const stub = vscodeStub();
      stub.extensions.set('vscode.git', {
        isActive: true,
        exports: {
          getAPI: (): GitExtensionApi => ({
            git: { path: `/nonexistent/worktree-agents-git-${process.pid}` },
            getRepository: () => null,
            openRepository: () => Promise.resolve(null),
          }),
        },
      });
      activate(context);
      await runCommand('worktreeAgents.diagnostics');
      const report = outputLines().find((line) => line.startsWith('Platform: '));
      expect(report).toContain('Git: unavailable (');
    } finally {
      disposeContext(context);
    }
  });
});
