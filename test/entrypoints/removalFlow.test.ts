import { describe, expect, it } from 'vitest';
import type { DeleteBranchPolicy } from '../../src/application/ports';
import { DeleteBranch } from '../../src/application/useCases/deleteBranch';
import { FindWorktreeTerminals } from '../../src/application/useCases/findWorktreeTerminals';
import { RemovalPolicy } from '../../src/application/useCases/removalPolicy';
import { RemoveWorktree } from '../../src/application/useCases/removeWorktree';
import { RunWorktreeScripts } from '../../src/application/useCases/runWorktreeScripts';
import {
  DELETE_BRANCH_ANYWAY, DISCARD_CHANGES, EDIT_SCRIPTS, REMOVE, REMOVE_ANYWAY, REMOVE_WITH_BRANCH,
  removeWorktreeFlow, type RemovalUi,
} from '../../src/entrypoints/vscode/removalFlow';
import { FakeCwdResolver, FakeGit, FakePaths, FakeScriptConfig, FakeScriptRunner, FakeSettings, FakeTerminalGateway, FakeWriter, MemoryLogger, wt } from '../helpers/fakes';

interface Prompt { message: string; detail: string; buttons: readonly string[] }

// Answers the modals in order; an exhausted script means the user dismissed it.
class ScriptedUi implements RemovalUi {
  prompts: Prompt[] = [];
  infos: string[] = [];
  warnings: string[] = [];
  edited = 0;
  constructor(private answers: (string | undefined)[]) {}
  confirm(prompt: Prompt): Promise<string | undefined> {
    this.prompts.push(prompt);
    return Promise.resolve(this.answers.shift());
  }
  info(message: string): void { this.infos.push(message); }
  warn(message: string): void { this.warnings.push(message); }
  editScripts(): Promise<void> { this.edited++; return Promise.resolve(); }
}

function setup(answers: (string | undefined)[], policy: DeleteBranchPolicy = 'ask') {
  const writer = new FakeWriter();
  const git = new FakeGit();
  git.refs = { localBranches: ['main', 'feat'], remoteBranches: [], defaultRef: 'main' };
  const config = new FakeScriptConfig();
  const runner = new FakeScriptRunner();
  const logger = new MemoryLogger();
  const paths = new FakePaths();
  const scripts = new RunWorktreeScripts({ config, runner, paths, home: '/home/me', logger });
  const removalPolicy = new RemovalPolicy({ config, paths, home: '/home/me' });
  const deleteBranch = new DeleteBranch({ git });
  const terminals = new FakeTerminalGateway();
  const cwds = new FakeCwdResolver();
  const findTerminals = new FindWorktreeTerminals({ terminals, cwds, paths });
  const removeWorktree = new RemoveWorktree({ writer, git, deleteBranch, scripts, terminals });
  const settings = new FakeSettings();
  settings.deletePolicy = policy;
  const ui = new ScriptedUi(answers);
  const worktreePaths = ['/p/wt'];
  let refreshed = 0;
  const run = ({ branch = 'feat', agentTerminalIds = [] }: { branch?: string; agentTerminalIds?: readonly string[] } = {}) =>
    removeWorktreeFlow(
      { removeWorktree, deleteBranch, scripts, removalPolicy, findTerminals, worktreePaths: () => worktreePaths, git, settings, ui, logger, refreshWorktrees: () => { refreshed++; return Promise.resolve(); } },
      { repoPath: '/p/app', worktree: wt('/p/wt', { branch }), agentTerminalIds },
    );
  return { writer, git, config, runner, ui, terminals, cwds, paths, worktreePaths, run, refreshed: () => refreshed };
}

const failingTeardown = JSON.stringify({ default: { teardown: ['false'] } });

describe('removeWorktreeFlow', () => {
  it('does nothing when the first modal is dismissed', async () => {
    const { writer, ui, run } = setup([undefined]);
    await run();
    expect(writer.removed).toEqual([]);
    expect(ui.infos).toEqual([]);
  });

  describe('branch policy', () => {
    it('ask: offers "Remove + Delete Branch" and deletes the branch when chosen', async () => {
      const { writer, git, ui, run } = setup([REMOVE_WITH_BRANCH]);
      await run();
      expect(ui.prompts[0]?.buttons).toEqual([REMOVE, REMOVE_WITH_BRANCH]);
      expect(writer.removed).toHaveLength(1);
      expect(git.deletedBranches).toEqual([{ repoPath: '/p/app', branch: 'feat', force: false }]);
      expect(ui.infos).toEqual(['Removed the worktree and deleted branch feat.']);
    });

    it('ask: plain "Remove" keeps the branch', async () => {
      const { git, ui, run } = setup([REMOVE]);
      await run();
      expect(git.deletedBranches).toEqual([]);
      expect(ui.infos).toEqual(['Removed worktree feat.']);
    });

    it('ask: does not offer to delete the default branch', async () => {
      const { ui, run } = setup([REMOVE]);
      await run({ branch: 'main' });
      expect(ui.prompts[0]?.buttons).toEqual([REMOVE]);
    });

    it('always: says so in the modal and deletes without a second button', async () => {
      const { git, ui, run } = setup([REMOVE], 'always');
      await run();
      expect(ui.prompts[0]?.buttons).toEqual([REMOVE]);
      expect(ui.prompts[0]?.detail).toContain('Branch feat will be deleted too.');
      expect(git.deletedBranches).toHaveLength(1);
    });

    it('always: tells the truth about the default branch, and keeps it', async () => {
      const { git, ui, run } = setup([REMOVE], 'always');
      await run({ branch: 'main' });
      expect(ui.prompts[0]?.detail).toContain('Branch main is the default branch and will be kept.');
      expect(ui.prompts[0]?.detail).not.toContain('will be deleted');
      expect(git.deletedBranches).toEqual([]);
      expect(ui.infos).toEqual(['Removed the worktree. Branch main was kept because it is the default branch.']);
    });

    it('never: neither mentions nor deletes the branch', async () => {
      const { git, ui, run } = setup([REMOVE], 'never');
      await run();
      expect(ui.prompts[0]?.buttons).toEqual([REMOVE]);
      expect(ui.prompts[0]?.detail).not.toContain('Branch');
      expect(git.deletedBranches).toEqual([]);
    });

    it('still prompts when the refs cannot be read', async () => {
      const { git, ui, run } = setup([REMOVE]);
      git.listRefs = () => Promise.reject(new Error('boom'));
      await run();
      expect(ui.prompts[0]?.buttons).toEqual([REMOVE, REMOVE_WITH_BRANCH]);
    });
  });

  describe('unmerged branch', () => {
    it('keeps the branch when the forced deletion is declined', async () => {
      const { git, ui, run } = setup([REMOVE_WITH_BRANCH, undefined]);
      git.branchResults.set('feat', { status: 'notMerged' });
      await run();
      expect(ui.prompts[1]?.buttons).toEqual([DELETE_BRANCH_ANYWAY]);
      expect(git.deletedBranches).toEqual([{ repoPath: '/p/app', branch: 'feat', force: false }]);
      expect(ui.infos).toEqual(['Removed the worktree. Branch feat was kept.']);
    });

    it('forces the deletion only after "Delete Branch Anyway"', async () => {
      const { git, ui, run } = setup([REMOVE_WITH_BRANCH, DELETE_BRANCH_ANYWAY]);
      git.branchResults.set('feat', { status: 'notMerged' });
      await run();
      expect(git.deletedBranches.map((d) => d.force)).toEqual([false, true]);
      expect(ui.infos).toEqual(['Removed the worktree and deleted branch feat.']);
    });

    it('warns instead of failing when git refuses for another reason', async () => {
      const { git, ui, run } = setup([REMOVE_WITH_BRANCH]);
      git.branchResults.set('feat', { status: 'failed', message: 'checked out elsewhere' });
      await run();
      expect(ui.warnings).toEqual(['Removed the worktree, but branch feat could not be deleted: checked out elsewhere']);
    });
  });

  describe('terminals', () => {
    it('announces the unique terminal count and closes linked and agent terminals by default', async () => {
      const { terminals, cwds, ui, writer, run } = setup([REMOVE]);
      terminals.terminals = [
        { id: 'linked', name: 'a', shellPid: 10 },
        { id: 'shared', name: 'b', shellPid: 11 },
        { id: 'outside', name: 'c', shellPid: 12 },
      ];
      cwds.cwds.set(10, '/p/wt/sub');
      cwds.cwds.set(11, '/p/wt');
      cwds.cwds.set(12, '/p/other');
      await run({ agentTerminalIds: ['shared', 'agent'] });
      expect(ui.prompts[0]?.detail).toContain('3 terminal(s) in this worktree will be closed.');
      expect(ui.prompts[0]?.detail).not.toContain('will not be closed');
      expect(writer.removed).toHaveLength(1);
      expect(terminals.disposed).toEqual(['linked', 'shared', 'agent']);
    });

    it('does not close a terminal that belongs to a nested worktree', async () => {
      const { terminals, cwds, ui, worktreePaths, run } = setup([REMOVE]);
      worktreePaths.push('/p/wt/nested');
      terminals.terminals = [
        { id: 'outer', name: 'a', shellPid: 10 },
        { id: 'inner', name: 'b', shellPid: 11 },
      ];
      cwds.cwds.set(10, '/p/wt/sub');
      cwds.cwds.set(11, '/p/wt/nested');
      await run();
      expect(ui.prompts[0]?.detail).toContain('1 terminal(s) in this worktree will be closed.');
      expect(terminals.disposed).toEqual(['outer']);
    });

    it('keeps terminals open when the default sets closeTerminalsOnRemove to false', async () => {
      const { terminals, cwds, config, ui, writer, run } = setup([REMOVE]);
      config.text = JSON.stringify({ default: { closeTerminalsOnRemove: false } });
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 10 }];
      cwds.cwds.set(10, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(ui.prompts[0]?.detail).toContain('2 terminal(s) in this worktree will not be closed.');
      expect(ui.prompts[0]?.detail).not.toContain('will be closed');
      expect(writer.removed).toHaveLength(1);
      expect(terminals.disposed).toEqual([]);
    });

    it('lets a per-project closeTerminalsOnRemove false override a default true', async () => {
      const { terminals, cwds, config, ui, writer, run } = setup([REMOVE]);
      config.text = JSON.stringify({
        default: { closeTerminalsOnRemove: true },
        projects: { '/p/app': { closeTerminalsOnRemove: false } },
      });
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 10 }];
      cwds.cwds.set(10, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(ui.prompts[0]?.detail).toContain('2 terminal(s) in this worktree will not be closed.');
      expect(writer.removed).toHaveLength(1);
      expect(terminals.disposed).toEqual([]);
    });

    it('omits the terminal line when there are no linked or agent terminals', async () => {
      const { ui, run } = setup([undefined]);
      await run();
      expect(ui.prompts[0]?.detail).not.toContain('terminal(s)');
    });

    it('disposes linked terminals before removing the worktree', async () => {
      const { terminals, cwds, config, writer, run } = setup([REMOVE]);
      config.text = JSON.stringify({ default: { closeTerminalsOnRemove: true } });
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      const events: string[] = [];
      const dispose = terminals.dispose.bind(terminals);
      terminals.dispose = (terminalId) => {
        events.push(`dispose:${terminalId}`);
        dispose(terminalId);
      };
      const remove = writer.remove.bind(writer);
      writer.remove = async (repoPath, worktreePath, label, force) => {
        events.push('remove');
        await remove(repoPath, worktreePath, label, force);
      };
      await run();
      expect(events).toEqual(['dispose:linked', 'remove']);
      expect(writer.removed).toHaveLength(1);
      expect(terminals.disposed).toEqual(['linked']);
    });

    it('keeps terminals open when the first modal is dismissed', async () => {
      const { terminals, cwds, writer, ui, run } = setup([undefined]);
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(writer.removed).toEqual([]);
      expect(terminals.disposed).toEqual([]);
      expect(ui.infos).toEqual([]);
    });

    it('keeps terminals open when discarding uncommitted changes is declined', async () => {
      const { terminals, cwds, git, writer, ui, run } = setup([REMOVE, undefined]);
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      git.dirty.add('/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(ui.prompts[1]?.buttons).toEqual([DISCARD_CHANGES]);
      expect(writer.removed).toEqual([]);
      expect(terminals.disposed).toEqual([]);
    });

    it('keeps terminals open when a teardown failure is declined', async () => {
      const { terminals, cwds, config, runner, writer, ui, run } = setup([REMOVE, undefined]);
      config.text = failingTeardown;
      runner.result = { exitCode: 1 };
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(ui.prompts[1]?.buttons).toEqual([REMOVE_ANYWAY]);
      expect(writer.removed).toEqual([]);
      expect(terminals.disposed).toEqual([]);
    });

    it('closes terminals on the forced retry after uncommitted changes', async () => {
      const { terminals, cwds, git, writer, run } = setup([REMOVE, DISCARD_CHANGES]);
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      git.dirty.add('/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(writer.removed[0]?.force).toBe(true);
      expect(terminals.disposed).toEqual(['linked', 'agent']);
    });

    it('closes terminals on the retry that skips a failed teardown', async () => {
      const { terminals, cwds, config, runner, writer, run } = setup([REMOVE, REMOVE_ANYWAY]);
      config.text = failingTeardown;
      runner.result = { exitCode: 1 };
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(writer.removed).toHaveLength(1);
      expect(terminals.disposed).toEqual(['linked', 'agent']);
    });

    it('falls back to closing on an invalid config, but leaves terminals open when the prompt is dismissed', async () => {
      const { terminals, cwds, config, writer, ui, run } = setup([REMOVE, undefined]);
      config.text = '{ not json';
      terminals.terminals = [{ id: 'linked', name: 'a', shellPid: 7 }];
      cwds.cwds.set(7, '/p/wt');
      await run({ agentTerminalIds: ['agent'] });
      expect(ui.prompts[0]?.detail).toContain('2 terminal(s) in this worktree will be closed.');
      expect(ui.prompts[1]?.buttons).toEqual([REMOVE_ANYWAY, EDIT_SCRIPTS]);
      expect(writer.removed).toEqual([]);
      expect(terminals.disposed).toEqual([]);
    });
  });

  describe('uncommitted changes', () => {
    it('asks before the teardown and removes nothing when declined', async () => {
      const { writer, git, config, runner, ui, run } = setup([REMOVE, undefined]);
      config.text = failingTeardown;
      git.dirty.add('/p/wt');
      await run();
      expect(ui.prompts[1]?.buttons).toEqual([DISCARD_CHANGES]);
      expect(runner.runs).toEqual([]);
      expect(writer.removed).toEqual([]);
    });

    it('runs the teardown and forces the removal once confirmed', async () => {
      const { writer, git, config, runner, ui, run, refreshed } = setup([REMOVE, DISCARD_CHANGES]);
      config.text = JSON.stringify({ default: { teardown: ['echo bye'] } });
      git.dirty.add('/p/wt');
      await run();
      expect(runner.runs).toHaveLength(1);
      expect(writer.removed[0]?.force).toBe(true);
      expect(refreshed()).toBe(1);
      expect(ui.infos).toEqual(['Removed worktree feat.']);
    });
  });

  describe('teardown failure', () => {
    it('removes nothing when declined', async () => {
      const { writer, config, runner, ui, run } = setup([REMOVE, undefined]);
      config.text = failingTeardown;
      runner.result = { exitCode: 1 };
      await run();
      expect(ui.prompts[1]?.buttons).toEqual([REMOVE_ANYWAY]);
      expect(writer.removed).toEqual([]);
    });

    it('"Remove Anyway" removes without running the teardown again', async () => {
      const { writer, config, runner, run } = setup([REMOVE, REMOVE_ANYWAY]);
      config.text = failingTeardown;
      runner.result = { exitCode: 1 };
      await run();
      expect(runner.runs).toHaveLength(1);
      expect(writer.removed).toHaveLength(1);
    });

    it('offers "Edit Scripts" for an invalid config, and opens the file without removing', async () => {
      const { writer, config, ui, run } = setup([REMOVE, EDIT_SCRIPTS]);
      config.text = '{ not json';
      await run();
      expect(ui.prompts[1]?.buttons).toEqual([REMOVE_ANYWAY, EDIT_SCRIPTS]);
      expect(ui.edited).toBe(1);
      expect(writer.removed).toEqual([]);
    });

    it('a dirty worktree with a failing teardown asks twice, then removes forced and without the teardown', async () => {
      const { writer, git, config, runner, run } = setup([REMOVE, DISCARD_CHANGES, REMOVE_ANYWAY]);
      config.text = failingTeardown;
      runner.result = { exitCode: 1 };
      git.dirty.add('/p/wt');
      await run();
      expect(runner.runs).toHaveLength(1);
      expect(writer.removed).toEqual([{ repoPath: '/p/app', worktreePath: '/p/wt', label: 'feat', force: true }]);
    });
  });

  it('lets an unexpected failure through', async () => {
    const { writer, run } = setup([REMOVE]);
    writer.error = new Error('boom');
    await expect(run()).rejects.toThrow('boom');
  });

  it('mentions the teardown commands in the first modal', async () => {
    const { config, ui, run } = setup([undefined]);
    config.text = JSON.stringify({ default: { teardown: ['a', 'b'] } });
    await run();
    expect(ui.prompts[0]?.detail).toContain('2 teardown command(s) will run first.');
  });
});
