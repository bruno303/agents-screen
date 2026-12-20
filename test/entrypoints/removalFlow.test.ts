import { describe, expect, it } from 'vitest';
import type { DeleteBranchPolicy } from '../../src/application/ports';
import { DeleteBranch } from '../../src/application/useCases/deleteBranch';
import { RemoveWorktree } from '../../src/application/useCases/removeWorktree';
import { RunWorktreeScripts } from '../../src/application/useCases/runWorktreeScripts';
import {
  DELETE_BRANCH_ANYWAY, DISCARD_CHANGES, EDIT_SCRIPTS, REMOVE, REMOVE_ANYWAY, REMOVE_WITH_BRANCH,
  removeWorktreeFlow, type RemovalUi,
} from '../../src/entrypoints/vscode/removalFlow';
import { FakeGit, FakePaths, FakeScriptConfig, FakeScriptRunner, FakeSettings, FakeWriter, MemoryLogger, wt } from '../helpers/fakes';

interface Prompt { message: string; detail: string; buttons: readonly string[] }

// Answers the modals in order; an exhausted script means the user dismissed it.
class ScriptedUi implements RemovalUi {
  prompts: Prompt[] = [];
  infos: string[] = [];
  warnings: string[] = [];
  edited = 0;
  constructor(private answers: (string | undefined)[]) {}
  async confirm(prompt: Prompt): Promise<string | undefined> {
    this.prompts.push(prompt);
    return this.answers.shift();
  }
  info(message: string): void { this.infos.push(message); }
  warn(message: string): void { this.warnings.push(message); }
  async editScripts(): Promise<void> { this.edited++; }
}

function setup(answers: (string | undefined)[], policy: DeleteBranchPolicy = 'ask') {
  const writer = new FakeWriter();
  const git = new FakeGit();
  git.refs = { localBranches: ['main', 'feat'], remoteBranches: [], defaultRef: 'main' };
  const config = new FakeScriptConfig();
  const runner = new FakeScriptRunner();
  const logger = new MemoryLogger();
  const scripts = new RunWorktreeScripts({ config, runner, paths: new FakePaths(), home: '/home/me', logger });
  const deleteBranch = new DeleteBranch({ git });
  const removeWorktree = new RemoveWorktree({ writer, git, deleteBranch, scripts });
  const settings = new FakeSettings();
  settings.deletePolicy = policy;
  const ui = new ScriptedUi(answers);
  let refreshed = 0;
  const run = (branch = 'feat') =>
    removeWorktreeFlow(
      { removeWorktree, deleteBranch, scripts, git, settings, ui, logger, refreshWorktrees: async () => { refreshed++; } },
      { repoPath: '/p/app', worktree: wt('/p/wt', { branch }), agentCount: 0 },
    );
  return { writer, git, config, runner, ui, run, refreshed: () => refreshed };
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
      await run('main');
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
      await run('main');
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
      git.listRefs = async () => { throw new Error('boom'); };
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
