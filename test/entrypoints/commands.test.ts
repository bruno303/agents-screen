import { afterEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import type { Project } from '../../src/domain/project';
import type { AgentTerminal, ProjectNode, WorktreeNode } from '../../src/domain/sidebarModel';
import type { ScriptsOutcome } from '../../src/application/useCases/runWorktreeScripts';
import { AddProject } from '../../src/application/useCases/addProject';
import { CreateWorktree } from '../../src/application/useCases/createWorktree';
import { DeleteBranch } from '../../src/application/useCases/deleteBranch';
import { FindWorktreeTerminals } from '../../src/application/useCases/findWorktreeTerminals';
import { FocusAgentTerminal } from '../../src/application/useCases/focusAgentTerminal';
import { OpenWorktreeTerminal } from '../../src/application/useCases/openWorktreeTerminal';
import { RemovalPolicy } from '../../src/application/useCases/removalPolicy';
import { RemoveProject } from '../../src/application/useCases/removeProject';
import { RemoveWorktree } from '../../src/application/useCases/removeWorktree';
import { RunWorktreeScripts } from '../../src/application/useCases/runWorktreeScripts';
import { StartAgent } from '../../src/application/useCases/startAgent';
import { TerminalPolicy } from '../../src/application/useCases/terminalPolicy';
import { WORKTREE_CONFIG_TEMPLATE } from '../../src/domain/scriptConfig';
import type { Worktree } from '../../src/domain/worktree';
import { registerCommands, type CommandDeps } from '../../src/entrypoints/vscode/commands';
import { EDIT_SCRIPTS, REMOVE, REMOVE_WITH_BRANCH } from '../../src/entrypoints/vscode/removalFlow';
import type { TreeNode } from '../../src/entrypoints/vscode/treeNodes';
import {
  FakeCwdResolver, FakeGit, FakePaths, FakeScriptConfig, FakeScriptRunner, FakeSettings, FakeTerminalGateway, FakeTerminals,
  FakeStore, FakeWriter, MemoryLogger, wt,
} from '../helpers/fakes';
import { vscodeStub } from '../helpers/vscodeState';

const repo: Project = { path: '/p/app', realPath: '/p/app', source: 'registry' };
const primaryWorktree = wt('/p/app', { isPrimary: true, branch: 'main' });
const linkedWorktree = wt('/p/app.wt/feat', { branch: 'feat' });

function agentTerminal(terminalId: string): AgentTerminal {
  return {
    terminalId,
    terminalName: `term ${terminalId}`,
    agentId: 'claude',
    agentLabel: 'Claude Code',
    pid: 100,
    cwd: linkedWorktree.path,
    cwdSource: 'process',
  };
}

function worktreeTreeNode(worktree: Worktree, opts: { project?: Project; agents?: AgentTerminal[] } = {}): TreeNode {
  const project = opts.project ?? repo;
  const wtNode: WorktreeNode = { worktree, agents: opts.agents ?? [], terminals: [] };
  return { kind: 'worktree', project: { project, worktrees: [wtNode] }, worktree: wtNode };
}

function projectTreeNode(opts: { project?: Project; worktrees?: WorktreeNode[] } = {}): TreeNode {
  const project = opts.project ?? repo;
  const worktrees = opts.worktrees ?? [
    { worktree: primaryWorktree, agents: [], terminals: [] },
    { worktree: linkedWorktree, agents: [agentTerminal('agent-1'), agentTerminal('agent-2')], terminals: [] },
  ];
  const projectNode: ProjectNode = { project, worktrees };
  return { kind: 'project', project: projectNode };
}

const linkedNode = worktreeTreeNode(linkedWorktree, { agents: [agentTerminal('agent-1'), agentTerminal('agent-2')] });
const agentNode: TreeNode = {
  kind: 'agent',
  terminal: agentTerminal('agent-1'),
  parent: { projectRealPath: repo.realPath, worktreeRealPath: linkedWorktree.realPath },
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function deferredVoid(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function setup() {
  const git = new FakeGit();
  const writer = new FakeWriter();
  const store = new FakeStore();
  const paths = new FakePaths();
  const config = new FakeScriptConfig();
  const runner = new FakeScriptRunner();
  const logger = new MemoryLogger();
  const settings = new FakeSettings();
  const terminals = new FakeTerminals();
  const gateway = new FakeTerminalGateway();
  const cwds = new FakeCwdResolver();
  const home = '/home/me';

  const scripts = new RunWorktreeScripts({ config, runner, paths, home, logger });
  const deleteBranch = new DeleteBranch({ git });
  const removeWorktree = new RemoveWorktree({ writer, git, deleteBranch, scripts, terminals: gateway });
  const removalPolicy = new RemovalPolicy({ config, paths, home });
  const findTerminals = new FindWorktreeTerminals({ terminals: gateway, cwds, paths });
  const focusAgentTerminal = new FocusAgentTerminal({ terminals: gateway });
  const openTerminal = new OpenWorktreeTerminal({
    terminals,
    settings,
    policy: new TerminalPolicy({ config, paths, home }),
  });

  const calls = {
    refreshWorktrees: 0,
    refresh: 0,
    refreshAgents: 0,
    revealed: [] as string[],
    inspector: [] as { path: string; label: string }[],
    outputLines: [] as string[],
    outputShows: [] as (boolean | undefined)[],
  };
  const reveal: { node?: TreeNode } = {};

  const deps: CommandDeps = {
    addProject: new AddProject({ git, store, paths }),
    removeProject: new RemoveProject({ store }),
    openTerminal,
    startAgent: new StartAgent({ settings, openTerminal }),
    focusAgentTerminal,
    createWorktree: new CreateWorktree({ git, writer }),
    removeWorktree,
    deleteBranch,
    scripts,
    removalPolicy,
    findTerminals,
    worktreePaths: () => [repo.path, primaryWorktree.path, linkedWorktree.path],
    scriptConfig: config,
    settings,
    git,
    refreshWorktrees: () => {
      calls.refreshWorktrees++;
      return Promise.resolve();
    },
    revealWorktree: (path) => {
      calls.revealed.push(path);
      return Promise.resolve(reveal.node);
    },
    openInspector: (path, label) => { calls.inspector.push({ path, label }); },
    refresh: () => {
      calls.refresh++;
      return Promise.resolve();
    },
    refreshAgents: () => {
      calls.refreshAgents++;
      return Promise.resolve();
    },
    diagnostics: () => Promise.resolve('diagnostics report'),
    output: {
      appendLine: (line) => { calls.outputLines.push(line); },
      show: (preserveFocus) => { calls.outputShows.push(preserveFocus); },
    },
    logger,
  };

  return {
    deps, git, writer, store, paths, config, runner, logger, settings, terminals, gateway, cwds, scripts, calls, reveal,
  };
}

let disposables: { dispose(): void }[] = [];

afterEach(() => {
  for (const disposable of disposables) disposable.dispose();
  disposables = [];
  vi.restoreAllMocks();
});

function register(deps: CommandDeps): void {
  disposables.push(...registerCommands(deps));
}

async function runCommand(id: string, ...args: unknown[]): Promise<void> {
  const handler = vscodeStub().commands.get(id);
  if (typeof handler !== 'function') throw new Error(`Command not registered: ${id}`);
  await (handler as (...handlerArgs: unknown[]) => unknown)(...args);
}

function prepareNewBranch(s: ReturnType<typeof setup>, opts: { infoAction?: string; warningAction?: string } = {}): void {
  s.git.refs = { localBranches: ['main'], remoteBranches: [] };
  const stub = vscodeStub();
  stub.inputs.mode = 'New branch';
  stub.inputs.branch = 'feat';
  stub.inputs.base = 'main';
  if (opts.infoAction !== undefined) stub.inputs.infoAction = opts.infoAction;
  if (opts.warningAction !== undefined) stub.inputs.warningAction = opts.warningAction;
  register(s.deps);
}

describe('registerCommands', () => {
  describe('worktreeAgents.addProject', () => {
    it('does nothing when the open dialog is cancelled or empty', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.addProject');
      vscodeStub().openDialog = [];
      await runCommand('worktreeAgents.addProject');

      expect(s.store.paths).toEqual([]);
      expect(s.calls.refresh).toBe(0);
      expect(vscodeStub().messages).toEqual([]);
    });

    it('reports added and already projects as info and awaits refresh', async () => {
      const s = setup();
      s.git.repos.set('/p/a', [wt('/p/a', { isPrimary: true })]);
      s.git.repos.set('/p/b', [wt('/p/b', { isPrimary: true })]);
      s.store.paths.push('/p/b');
      vscodeStub().openDialog = [vscode.Uri.file('/p/a'), vscode.Uri.file('/p/b')];
      const gate = deferredVoid();
      s.deps.refresh = async () => {
        s.calls.refresh++;
        await gate.promise;
      };
      register(s.deps);

      let done = false;
      const pending = runCommand('worktreeAgents.addProject').then(() => { done = true; });
      await flush();
      expect(s.calls.refresh).toBe(1);
      expect(done).toBe(false);
      expect(vscodeStub().messages).toEqual([]);

      gate.resolve();
      await pending;
      expect(vscodeStub().messages).toEqual(['Added 1 project(s). 1 already in the list.']);
    });

    it('rejects non-repositories and logs other failures in a warning summary', async () => {
      const s = setup();
      s.git.repos.set('/p/a', [wt('/p/a', { isPrimary: true })]);
      s.git.repos.set('/p/b', [wt('/p/b', { isPrimary: true })]);
      s.store.paths.push('/p/b');
      s.git.failures.set('/p/fail', new Error('disk full'));
      vscodeStub().openDialog = [
        vscode.Uri.file('/p/a'),
        vscode.Uri.file('/p/b'),
        vscode.Uri.file('/p/notrepo'),
        vscode.Uri.file('/p/fail'),
      ];
      register(s.deps);

      await runCommand('worktreeAgents.addProject');

      expect(s.store.paths).toEqual(['/p/b', '/p/a']);
      expect(s.calls.refresh).toBe(1);
      expect(s.logger.errors).toEqual(['Adding /p/fail failed: disk full']);
      expect(vscodeStub().messages).toEqual([
        'Added 1 project(s). 1 already in the list. /p/notrepo is not a git repository /p/fail: disk full',
      ]);
    });
  });

  describe('worktreeAgents.removeProject', () => {
    it('asks for a project when the node is not a project', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.removeProject');
      await runCommand('worktreeAgents.removeProject', linkedNode);

      expect(vscodeStub().messages).toEqual([
        'Select a project in the Worktree Agents view.',
        'Select a project in the Worktree Agents view.',
      ]);
      expect(s.calls.refresh).toBe(0);
    });

    it('explains workspace projects cannot be removed', async () => {
      const s = setup();
      s.store.paths.push('/p/ws');
      register(s.deps);

      await runCommand('worktreeAgents.removeProject', projectTreeNode({ project: { ...repo, path: '/p/ws', realPath: '/p/ws', source: 'workspace' } }));

      expect(s.store.paths).toEqual(['/p/ws']);
      expect(s.calls.refresh).toBe(0);
      expect(vscodeStub().messages).toEqual([
        'This project comes from the workspace folders; close the folder to remove it.',
      ]);
    });

    it('removes registry projects and refreshes', async () => {
      const s = setup();
      s.store.paths.push('/p/app', '/p/other');
      register(s.deps);

      await runCommand('worktreeAgents.removeProject', projectTreeNode());

      expect(s.store.paths).toEqual(['/p/other']);
      expect(s.calls.refresh).toBe(1);
    });
  });

  describe('worktreeAgents.createWorktree', () => {
    it('asks for a project when no project node is passed', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree');
      await runCommand('worktreeAgents.createWorktree', agentNode);

      expect(vscodeStub().messages).toEqual([
        'Select a project in the Worktree Agents view.',
        'Select a project in the Worktree Agents view.',
      ]);
    });

    it('stops when the mode quick pick is cancelled', async () => {
      const s = setup();
      delete vscodeStub().inputs.mode;
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(s.writer.created).toEqual([]);
      expect(vscodeStub().messages).toEqual([]);
    });

    it('stops a new branch before reading refs when the branch input is cancelled', async () => {
      const s = setup();
      const listRefs = vi.spyOn(s.git, 'listRefs');
      vscodeStub().inputs.mode = 'New branch';
      delete vscodeStub().inputs.branch;
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(listRefs).not.toHaveBeenCalled();
      expect(s.writer.created).toEqual([]);
      expect(vscodeStub().messages).toEqual([]);
    });

    it('validates branch names through git, shows deduped base refs, and stops when base is cancelled', async () => {
      const s = setup();
      s.git.refs = {
        defaultRef: 'main',
        localBranches: ['main', 'feat', 'feat', 'develop'],
        remoteBranches: ['origin/feat', 'origin/main', 'origin/main', 'origin/dev'],
      };
      s.git.invalidNames.set('taken', 'already exists');
      let validateInput: ((value: string) => unknown) | undefined;
      vi.spyOn(vscode.window, 'showInputBox').mockImplementation((options) => {
        validateInput = options?.validateInput === undefined
          ? undefined
          : (value) => options.validateInput?.(value);
        return Promise.resolve(' feat/new ');
      });
      let baseItems: { label: string; description?: string }[] = [];
      const originalQuickPick = vscode.window.showQuickPick;
      vi.spyOn(vscode.window, 'showQuickPick').mockImplementation((async (
        items: readonly vscode.QuickPickItem[],
        options?: vscode.QuickPickOptions,
      ) => {
        if (options?.title?.startsWith('Create ')) {
          baseItems = items.map((item) => (
            item.description === undefined
              ? { label: item.label }
              : { label: item.label, description: item.description }
          ));
          return undefined;
        }
        return originalQuickPick(items as never, options as never);
      }) as unknown as typeof vscode.window.showQuickPick);
      vscodeStub().inputs.mode = 'New branch';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(await validateInput?.('  taken  ')).toBe('already exists');
      expect(s.git.validated).toEqual(['taken']);
      expect(baseItems).toEqual([
        { label: 'main', description: 'default' },
        { label: 'feat', description: 'local' },
        { label: 'develop', description: 'local' },
        { label: 'origin/feat', description: 'remote' },
        { label: 'origin/main', description: 'remote' },
        { label: 'origin/dev', description: 'remote' },
      ]);
      expect(s.writer.created).toEqual([]);
      expect(vscodeStub().messages).toEqual([]);
    });

    it('creates a new branch with a trimmed branch and base', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      const scriptSpy = vi.spyOn(s.scripts, 'execute');
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = ' feat/new ';
      stub.inputs.base = 'main';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(s.writer.created).toEqual([{ repoPath: '/p/app', kind: 'newBranch', branch: 'feat/new', base: 'main' }]);
      expect(s.git.validated).toEqual(['feat/new']);
      expect(scriptSpy).toHaveBeenCalledWith({
        phase: 'setup',
        repoPath: '/p/app',
        worktreePath: '/p/app.worktrees/feat-new',
        branch: 'feat/new',
      });
      expect(s.calls.refreshWorktrees).toBe(1);
      expect(s.calls.revealed).toEqual(['/p/app.worktrees/feat-new']);
      expect(vscodeStub().messages).toEqual(['Created worktree feat/new.']);
    });

    it('tells the user when there are no existing branches available', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      s.git.repos.set('/p/app', [primaryWorktree]);
      vscodeStub().inputs.mode = 'Existing branch';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(vscodeStub().messages).toEqual(['There are no branches available to check out.']);
      expect(s.writer.created).toEqual([]);
    });

    it('stops when the existing-branch quick pick is cancelled', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main', 'feat'], remoteBranches: [] };
      s.git.repos.set('/p/app', [primaryWorktree]);
      vscodeStub().inputs.mode = 'Existing branch';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(s.writer.created).toEqual([]);
      expect(vscodeStub().messages).toEqual([]);
    });

    it('checks out a local existing branch and labels local and remote items', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main', 'feat'], remoteBranches: ['origin/feat', 'origin/remote'] };
      s.git.repos.set('/p/app', [primaryWorktree]);
      let items: { label: string; description?: string }[] = [];
      const originalQuickPick = vscode.window.showQuickPick;
      vi.spyOn(vscode.window, 'showQuickPick').mockImplementation((async (
        quickItems: readonly vscode.QuickPickItem[],
        options?: vscode.QuickPickOptions,
      ) => {
        if (options?.title === 'Check out an existing branch') {
          items = quickItems.map((item) => (
            item.description === undefined
              ? { label: item.label }
              : { label: item.label, description: item.description }
          ));
          return quickItems.find((item) => item.label === vscodeStub().inputs.existingBranch);
        }
        return originalQuickPick(quickItems as never, options as never);
      }) as unknown as typeof vscode.window.showQuickPick);
      const stub = vscodeStub();
      stub.inputs.mode = 'Existing branch';
      stub.inputs.existingBranch = 'feat';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(items).toEqual([
        { label: 'feat', description: 'local' },
        { label: 'origin/remote', description: 'remote' },
      ]);
      expect(s.writer.created).toEqual([{ repoPath: '/p/app', kind: 'existingBranch', branch: 'feat' }]);
    });

    it('creates a tracking branch for an existing remote branch', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: ['origin/remote'] };
      s.git.repos.set('/p/app', [primaryWorktree]);
      const stub = vscodeStub();
      stub.inputs.mode = 'Existing branch';
      stub.inputs.existingBranch = 'origin/remote';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(s.writer.created).toEqual([
        { repoPath: '/p/app', kind: 'trackingBranch', branch: 'remote', remoteRef: 'origin/remote' },
      ]);
    });

    it('opens a terminal for the created worktree when Open Terminal is chosen', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      s.reveal.node = worktreeTreeNode(wt('/p/app.worktrees/feat', { branch: 'feat' }));
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = 'feat';
      stub.inputs.base = 'main';
      stub.inputs.infoAction = 'Open Terminal';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(s.calls.revealed).toEqual(['/p/app.worktrees/feat']);
      expect(s.terminals.opened).toEqual([
        { name: 'app · feat', cwd: '/p/app.worktrees/feat', location: 'panel', maximizePanel: false },
      ]);
    });

    it('does not open a terminal for other info actions or when nothing is revealed', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      delete s.reveal.node;
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = 'feat';
      stub.inputs.base = 'main';
      stub.inputs.infoAction = 'Something Else';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(s.terminals.opened).toEqual([]);
    });

    it('does not open a terminal when the revealed node is not a worktree', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      s.reveal.node = projectTreeNode();
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = 'feat';
      stub.inputs.base = 'main';
      stub.inputs.infoAction = 'Open Terminal';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(s.terminals.opened).toEqual([]);
    });

    it('starts an agent in the created worktree when Start Agent is chosen', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      s.reveal.node = worktreeTreeNode(wt('/p/app.worktrees/feat', { branch: 'feat' }));
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = 'feat';
      stub.inputs.base = 'main';
      stub.inputs.infoAction = 'Start Agent';
      stub.inputs.agent = 'Claude Code';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: wt('/p/app.worktrees/feat', { branch: 'feat' }), command: 'claude' });
      expect(vscodeStub().messages).toEqual(['Created worktree feat.']);
    });

    it('does not start an agent when nothing is revealed or the node is not a worktree', async () => {
      const s = setup();
      s.git.refs = { localBranches: ['main'], remoteBranches: [] };
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      const stub = vscodeStub();
      stub.inputs.mode = 'New branch';
      stub.inputs.branch = 'feat';
      stub.inputs.base = 'main';
      stub.inputs.infoAction = 'Start Agent';
      register(s.deps);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();
      expect(openSpy).not.toHaveBeenCalled();

      s.reveal.node = projectTreeNode();
      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual(['Created worktree feat.', 'Created worktree feat.']);
    });

    it('does not report anything when setup has no scripts', async () => {
      const s = setup();
      prepareNewBranch(s);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(vscodeStub().statusBarMessages).toEqual([]);
      expect(vscodeStub().messages).toEqual(['Created worktree feat.']);
    });

    it('reports a successful setup script in the status bar', async () => {
      const s = setup();
      s.config.text = JSON.stringify({ default: { setup: ['echo ok'] } });
      s.runner.result = { exitCode: 0 };
      const statusSpy = vi.spyOn(vscode.window, 'setStatusBarMessage');
      prepareNewBranch(s);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(vscodeStub().statusBarMessages).toEqual(['Setup finished for feat.']);
      expect(statusSpy).toHaveBeenCalledWith('Setup finished for feat.', 5000);
    });

    it('offers Edit Scripts when setup fails and runs editScripts when chosen', async () => {
      const s = setup();
      s.config.text = JSON.stringify({ default: { setup: ['bad'] } });
      s.runner.result = { exitCode: 2 };
      const warningSpy = vi.spyOn(vscode.window, 'showWarningMessage');
      prepareNewBranch(s, { warningAction: 'Edit Scripts' });

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(vscodeStub().messages).toContain('Setup for feat failed: it exited with code 2.');
      expect(warningSpy).toHaveBeenCalledWith('Setup for feat failed: it exited with code 2.', 'Edit Scripts');
      expect(vscodeStub().executed).toContainEqual({ id: 'worktreeAgents.editScripts', args: [] });
    });

    it('does not run editScripts when the failed setup warning is dismissed', async () => {
      const s = setup();
      s.config.text = JSON.stringify({ default: { setup: ['bad'] } });
      s.runner.result = { exitCode: 2 };
      prepareNewBranch(s);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      expect(vscodeStub().messages).toContain('Setup for feat failed: it exited with code 2.');
      expect(vscodeStub().executed).toEqual([]);
    });

    it('offers Edit Scripts for an invalid setup config and runs editScripts when chosen', async () => {
      const s = setup();
      s.config.text = '{ not json';
      const warningSpy = vi.spyOn(vscode.window, 'showWarningMessage');
      prepareNewBranch(s, { warningAction: 'Edit Scripts' });

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());
      await flush();

      const warning = vscodeStub().messages.find((message) => message.startsWith('Setup for feat did not run. '));
      expect(warning).toContain('/cfg/scripts.json');
      expect(warningSpy).toHaveBeenCalledWith(warning, 'Edit Scripts');
      expect(vscodeStub().executed).toContainEqual({ id: 'worktreeAgents.editScripts', args: [] });
    });

    it('starts setup scripts without waiting for them', async () => {
      const s = setup();
      let finish!: (outcome: ScriptsOutcome) => void;
      let started = false;
      s.deps.scripts.execute = (request) => {
        started = true;
        expect(request).toEqual({
          phase: 'setup',
          repoPath: '/p/app',
          worktreePath: '/p/app.worktrees/feat',
          branch: 'feat',
        });
        return new Promise<ScriptsOutcome>((resolve) => { finish = resolve; });
      };
      prepareNewBranch(s);

      await runCommand('worktreeAgents.createWorktree', projectTreeNode());

      expect(started).toBe(true);
      expect(s.calls.refreshWorktrees).toBe(1);
      expect(s.calls.revealed).toEqual(['/p/app.worktrees/feat']);
      finish({ status: 'none' });
      await flush();
    });
  });

  describe('worktreeAgents.removeWorktree', () => {
    it('asks for a linked worktree for other nodes and primary worktrees', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.removeWorktree');
      await runCommand('worktreeAgents.removeWorktree', projectTreeNode());
      await runCommand('worktreeAgents.removeWorktree', worktreeTreeNode(primaryWorktree));

      expect(vscodeStub().messages).toEqual([
        'Select a linked worktree in the Worktree Agents view.',
        'Select a linked worktree in the Worktree Agents view.',
        'Select a linked worktree in the Worktree Agents view.',
      ]);
      expect(s.writer.removed).toEqual([]);
      expect(s.calls.refreshWorktrees).toBe(0);
    });

    it('removes a linked worktree after a modal warning confirmation', async () => {
      const s = setup();
      const warningSpy = vi.spyOn(vscode.window, 'showWarningMessage');
      vscodeStub().inputs.confirm = REMOVE;
      register(s.deps);

      await runCommand('worktreeAgents.removeWorktree', linkedNode);

      expect(s.writer.removed).toEqual([
        { repoPath: '/p/app', worktreePath: '/p/app.wt/feat', label: 'feat', force: false },
      ]);
      expect(s.calls.refreshWorktrees).toBe(1);
      expect(vscodeStub().messages).toContain('Removed worktree feat.');
      const [message, options, ...buttons] = warningSpy.mock.calls[0] as unknown as [
        string, { modal?: boolean; detail?: string }, ...string[],
      ];
      expect(message).toBe('Remove worktree feat?');
      expect(options.modal).toBe(true);
      expect(options.detail).toContain('/p/app.wt/feat');
      expect(options.detail).toContain('2 terminal(s) in this worktree will be closed.');
      expect(buttons).toEqual([REMOVE, REMOVE_WITH_BRANCH]);
    });

    it('leaves the worktree alone when the removal modal is dismissed', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.removeWorktree', linkedNode);

      expect(s.writer.removed).toEqual([]);
      expect(s.calls.refreshWorktrees).toBe(0);
      expect(vscodeStub().messages).toEqual(['Remove worktree feat?']);
    });

    it('reports a branch deletion failure as a warning through the removal UI', async () => {
      const s = setup();
      s.git.branchResults.set('feat', { status: 'failed', message: 'checked out elsewhere' });
      vscodeStub().inputs.confirm = REMOVE_WITH_BRANCH;
      register(s.deps);

      await runCommand('worktreeAgents.removeWorktree', linkedNode);

      expect(s.writer.removed).toHaveLength(1);
      expect(s.calls.refreshWorktrees).toBe(1);
      expect(s.logger.warns).toEqual(['Could not delete branch feat: checked out elsewhere']);
      expect(vscodeStub().messages).toContain('Removed the worktree, but branch feat could not be deleted: checked out elsewhere');
    });

    it('opens the scripts file from the invalid-config removal prompt', async () => {
      const s = setup();
      s.config.text = '{ not json';
      const answers: (string | undefined)[] = [REMOVE, EDIT_SCRIPTS];
      const original = vscode.window.showWarningMessage;
      vi.spyOn(vscode.window, 'showWarningMessage').mockImplementation((async (message: string, ...rest: unknown[]) => {
        const answer = answers.shift();
        if (answer === undefined) delete vscodeStub().inputs.confirm;
        else vscodeStub().inputs.confirm = answer;
        return (original as (...args: unknown[]) => Promise<string | undefined>)(message, ...rest);
      }) as unknown as typeof vscode.window.showWarningMessage);
      register(s.deps);

      await runCommand('worktreeAgents.removeWorktree', linkedNode);

      expect(vscodeStub().executed).toContainEqual({ id: 'worktreeAgents.editScripts', args: [] });
      expect(s.writer.removed).toEqual([]);
      expect(s.calls.refreshWorktrees).toBe(0);
    });
  });

  describe('worktreeAgents.editScripts', () => {
    it('creates the config from the template and opens it', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.editScripts');

      expect(s.config.created).toEqual([WORKTREE_CONFIG_TEMPLATE]);
      expect(vscodeStub().showTextDocumentCalls).toEqual([
        { uri: { scheme: 'file', fsPath: '/cfg/scripts.json' } },
      ]);
    });

    it('logs and shows errors from ensureExists', async () => {
      const s = setup();
      s.config.ensureExists = () => Promise.reject(new Error('cannot write'));
      register(s.deps);

      await expect(runCommand('worktreeAgents.editScripts')).resolves.toBeUndefined();

      expect(s.logger.errors).toEqual(['Command failed: cannot write']);
      expect(vscodeStub().messages).toEqual(['Worktree Agents: cannot write']);
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
    });
  });

  describe('worktreeAgents.refresh', () => {
    it('awaits the refresh callback', async () => {
      const s = setup();
      const gate = deferredVoid();
      s.deps.refresh = async () => {
        s.calls.refresh++;
        await gate.promise;
      };
      register(s.deps);

      let done = false;
      const pending = runCommand('worktreeAgents.refresh').then(() => { done = true; });
      await flush();
      expect(s.calls.refresh).toBe(1);
      expect(done).toBe(false);
      gate.resolve();
      await pending;
      expect(done).toBe(true);
    });
  });

  describe('worktreeAgents.focusTerminal', () => {
    it('focuses an open terminal without messaging or refreshing', async () => {
      const s = setup();
      s.gateway.terminals = [{ id: 'term-1', name: 'zsh' }];
      register(s.deps);

      await runCommand('worktreeAgents.focusTerminal', 'term-1');

      expect(s.gateway.focused).toEqual(['term-1']);
      expect(vscodeStub().messages).toEqual([]);
      expect(s.calls.refreshAgents).toBe(0);
    });

    it('tells the user and refreshes agents when the terminal is gone or the id is invalid', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.focusTerminal');
      await runCommand('worktreeAgents.focusTerminal', 42);
      await runCommand('worktreeAgents.focusTerminal', 'missing');

      expect(s.gateway.focused).toEqual(['missing']);
      expect(vscodeStub().messages).toEqual([
        'That terminal is no longer open.',
        'That terminal is no longer open.',
        'That terminal is no longer open.',
      ]);
      expect(s.calls.refreshAgents).toBe(3);
    });

    it('awaits refreshAgents when the terminal is missing', async () => {
      const s = setup();
      const gate = deferredVoid();
      s.deps.refreshAgents = async () => {
        s.calls.refreshAgents++;
        await gate.promise;
      };
      register(s.deps);

      let done = false;
      const pending = runCommand('worktreeAgents.focusTerminal', 'gone').then(() => { done = true; });
      await flush();
      expect(s.calls.refreshAgents).toBe(1);
      expect(done).toBe(false);
      expect(vscodeStub().messages).toEqual(['That terminal is no longer open.']);
      gate.resolve();
      await pending;
      expect(done).toBe(true);
    });
  });

  describe('worktreeAgents.diagnostics', () => {
    it('awaits the report then appends and reveals it preserving focus', async () => {
      const s = setup();
      const gate = deferred<string>();
      s.deps.diagnostics = async () => gate.promise;
      register(s.deps);

      const pending = runCommand('worktreeAgents.diagnostics');
      await flush();
      expect(s.calls.outputLines).toEqual([]);
      expect(s.calls.outputShows).toEqual([]);

      gate.resolve('All good');
      await pending;
      expect(s.calls.outputLines).toEqual(['All good']);
      expect(s.calls.outputShows).toEqual([true]);
    });
  });

  describe('worktreeAgents.openInspector', () => {
    it('opens the inspector for a worktree node', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.openInspector', worktreeTreeNode(linkedWorktree));

      expect(s.calls.inspector).toEqual([{ path: '/p/app.wt/feat', label: 'feat' }]);
    });

    it('asks for a worktree when the node is missing or not a worktree', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.openInspector');
      await runCommand('worktreeAgents.openInspector', projectTreeNode());

      expect(s.calls.inspector).toEqual([]);
      expect(vscodeStub().messages).toEqual([
        'Select a worktree in the Worktree Agents view.',
        'Select a worktree in the Worktree Agents view.',
      ]);
    });
  });

  describe('worktreeAgents.openTerminal', () => {
    it('opens a terminal for the project primary worktree', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.openTerminal', projectTreeNode());

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: primaryWorktree });
    });

    it('tells the user when the project has no worktree', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.openTerminal', projectTreeNode({ worktrees: [] }));

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual(['This project has no worktree to open a terminal in.']);
    });

    it('opens a terminal for a worktree node', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.openTerminal', linkedNode);

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: linkedWorktree });
    });

    it('asks for a project or worktree for other nodes', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.openTerminal');
      await runCommand('worktreeAgents.openTerminal', agentNode);

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual([
        'Select a project or worktree in the Worktree Agents view.',
        'Select a project or worktree in the Worktree Agents view.',
      ]);
    });
  });

  describe('worktreeAgents.startAgent', () => {
    it('starts in the primary worktree for a project row', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      vscodeStub().inputs.agent = 'Claude Code';
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: primaryWorktree, command: 'claude' });
      expect(vscodeStub().messages).toEqual([]);
    });

    it('starts in the row worktree for a worktree row', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      vscodeStub().inputs.agent = 'OpenCode';
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', linkedNode);

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: linkedWorktree, command: 'opencode' });
    });

    it('tells the user when the project has no worktree', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode({ worktrees: [] }));

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual(['This project has no worktree to start an agent in.']);
    });

    it('asks for a project or worktree for other nodes', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent');
      await runCommand('worktreeAgents.startAgent', agentNode);

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual([
        'Select a project or worktree in the Worktree Agents view.',
        'Select a project or worktree in the Worktree Agents view.',
      ]);
    });

    it('shows the guarded error and opens nothing when no agent is launchable', async () => {
      const s = setup();
      s.settings.agentDefs = [
        { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: [], argsPatterns: [] },
      ];
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(openSpy).not.toHaveBeenCalled();
      expect(s.logger.errors).toHaveLength(1);
      expect(s.logger.errors[0]).toContain('Command failed: No launch command is configured');
      expect(vscodeStub().messages).toHaveLength(1);
      expect(vscodeStub().messages[0]).toContain('Worktree Agents: No launch command is configured');
    });

    it('shows config errors before the guarded error when nothing is launchable', async () => {
      const s = setup();
      s.settings.agentDefs = [
        { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: [], argsPatterns: [] },
      ];
      s.settings.configErrors = ['agents[0]: "launchCommand" must be a non-empty string.'];
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual([
        'Worktree Agents: agents[0]: "launchCommand" must be a non-empty string.',
        'Worktree Agents: No launch command is configured. Set "launchCommand" on an agent in scripts.json ("agents") or in worktreeAgents.agents.',
      ]);
    });

    it('warns about invalid agent configuration and still starts a launchable agent', async () => {
      const s = setup();
      s.settings.agentDefs = [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
      ];
      s.settings.configErrors = ['agents[1]: "launchCommand" must be a non-empty string.'];
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: primaryWorktree, command: 'claude' });
      expect(vscodeStub().messages).toEqual(['Worktree Agents: agents[1]: "launchCommand" must be a non-empty string.']);
    });

    it('starts a single launchable agent directly without a quick pick', async () => {
      const s = setup();
      s.settings.agentDefs = [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
      ];
      const quickPick = vi.spyOn(vscode.window, 'showQuickPick');
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(quickPick).not.toHaveBeenCalled();
      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: primaryWorktree, command: 'claude' });
      expect(vscodeStub().messages).toEqual([]);
    });

    it('lists the launchable agents in a quick pick and starts the chosen one', async () => {
      const s = setup();
      let picked: { label: string; description?: string }[] = [];
      const originalQuickPick = vscode.window.showQuickPick;
      vi.spyOn(vscode.window, 'showQuickPick').mockImplementation((async (
        quickItems: readonly vscode.QuickPickItem[],
        options?: vscode.QuickPickOptions,
      ) => {
        if (options?.title === 'Start Agent') {
          picked = quickItems.map((item) => (
            item.description === undefined
              ? { label: item.label }
              : { label: item.label, description: item.description }
          ));
        }
        return originalQuickPick(quickItems as never, options as never);
      }) as unknown as typeof vscode.window.showQuickPick);
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      vscodeStub().inputs.agent = 'Claude Code';
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(picked).toEqual([
        { label: 'Claude Code', description: 'claude' },
        { label: 'OpenCode', description: 'opencode' },
      ]);
      expect(openSpy).toHaveBeenCalledWith({ project: repo, worktree: primaryWorktree, command: 'claude' });
    });

    it('opens nothing and shows no error when the quick pick is cancelled', async () => {
      const s = setup();
      const openSpy = vi.spyOn(s.deps.openTerminal, 'execute');
      register(s.deps);

      await runCommand('worktreeAgents.startAgent', projectTreeNode());

      expect(openSpy).not.toHaveBeenCalled();
      expect(vscodeStub().messages).toEqual([]);
    });
  });

  describe('path commands', () => {
    const customProject: Project = { path: '/p/repo', realPath: '/real/repo', source: 'registry' };
    const customWorktree = wt('/p/wt', { realPath: '/real/wt', branch: 'feat' });
    const projectPathNode = projectTreeNode({ project: customProject, worktrees: [] });
    const worktreePathNode = worktreeTreeNode(customWorktree, { project: customProject });

    it('asks for a project or worktree when the node is missing or unsupported', async () => {
      const s = setup();
      register(s.deps);

      for (const id of ['worktreeAgents.openInNewWindow', 'worktreeAgents.copyPath', 'worktreeAgents.revealInOS']) {
        await runCommand(id);
        await runCommand(id, agentNode);
      }

      expect(vscodeStub().messages).toEqual(
        Array(6).fill('Select a project or worktree in the Worktree Agents view.'),
      );
      expect(vscodeStub().executed).toEqual([]);
      expect(vscodeStub().clipboardWrites).toEqual([]);
    });

    it('opens project and worktree paths in a new window', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.openInNewWindow', projectPathNode);
      await runCommand('worktreeAgents.openInNewWindow', worktreePathNode);

      expect(vscodeStub().executed).toEqual([
        { id: 'vscode.openFolder', args: [{ scheme: 'file', fsPath: '/p/repo' }, { forceNewWindow: true }] },
        { id: 'vscode.openFolder', args: [{ scheme: 'file', fsPath: '/p/wt' }, { forceNewWindow: true }] },
      ]);
    });

    it('copies project and worktree paths', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.copyPath', projectPathNode);
      await runCommand('worktreeAgents.copyPath', worktreePathNode);

      expect(vscodeStub().clipboardWrites).toEqual(['/p/repo', '/p/wt']);
      expect(vscodeStub().executed).toEqual([]);
    });

    it('reveals project and worktree paths in the OS', async () => {
      const s = setup();
      register(s.deps);

      await runCommand('worktreeAgents.revealInOS', projectPathNode);
      await runCommand('worktreeAgents.revealInOS', worktreePathNode);

      expect(vscodeStub().executed).toEqual([
        { id: 'revealFileInOS', args: [{ scheme: 'file', fsPath: '/p/repo' }] },
        { id: 'revealFileInOS', args: [{ scheme: 'file', fsPath: '/p/wt' }] },
      ]);
    });
  });

  describe('guarded error handling', () => {
    it('logs and shows Error failures without throwing', async () => {
      const s = setup();
      s.deps.refresh = () => Promise.reject(new Error('boom'));
      register(s.deps);

      await expect(runCommand('worktreeAgents.refresh')).resolves.toBeUndefined();

      expect(s.logger.errors).toEqual(['Command failed: boom']);
      expect(vscodeStub().messages).toEqual(['Worktree Agents: boom']);
    });

    it('logs and shows non-Error failures without throwing', async () => {
      const s = setup();
      s.deps.refresh = vi.fn<() => Promise<void>>().mockRejectedValue('plain failure');
      register(s.deps);

      await expect(runCommand('worktreeAgents.refresh')).resolves.toBeUndefined();

      expect(s.logger.errors).toEqual(['Command failed: plain failure']);
      expect(vscodeStub().messages).toEqual(['Worktree Agents: plain failure']);
    });
  });
});
