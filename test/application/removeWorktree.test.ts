import { describe, expect, it } from 'vitest';
import { DeleteBranch } from '../../src/application/useCases/deleteBranch';
import { RunWorktreeScripts } from '../../src/application/useCases/runWorktreeScripts';
import { DirtyWorktreeError, MissingWorktreeError, RemoveWorktree, TeardownFailedError, WorktreeNotRemovableError } from '../../src/application/useCases/removeWorktree';
import { FakeTerminalGateway, FakePaths, FakeScriptConfig, FakeScriptRunner, FakeGit, FakeWriter, MemoryLogger, wt } from '../helpers/fakes';

function setup() {
  const writer = new FakeWriter();
  const git = new FakeGit();
  git.refs = { localBranches: ['main', 'feat'], remoteBranches: [], defaultRef: 'main' };
  const config = new FakeScriptConfig();
  const runner = new FakeScriptRunner();
  const scripts = new RunWorktreeScripts({ config, runner, paths: new FakePaths(), home: '/home/me', logger: new MemoryLogger() });
  const terminals = new FakeTerminalGateway();
  return { writer, git, config, runner, terminals, useCase: new RemoveWorktree({ writer, git, deleteBranch: new DeleteBranch({ git }), scripts, terminals }) };
}

describe('RemoveWorktree', () => {
  it('removes a linked worktree through the writer with the label and keeps the branch by default', async () => {
    const { writer, git, useCase } = setup();
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat' });
    expect(writer.removed).toEqual([{ repoPath: '/p/app', worktreePath: '/p/wt', label: 'feat', force: false }]);
    expect(result).toEqual({});
    expect(git.deletedBranches).toEqual([]);
  });

  it('deletes the branch after the worktree when asked, without forcing', async () => {
    const { writer, git, useCase } = setup();
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat', deleteBranch: true });
    expect(writer.removed).toHaveLength(1);
    expect(git.deletedBranches).toEqual([{ repoPath: '/p/app', branch: 'feat', force: false }]);
    expect(result).toEqual({ branch: { branch: 'feat', status: 'deleted' } });
  });

  it('reports an unmerged branch so the caller can ask before forcing', async () => {
    const { git, useCase } = setup();
    git.branchResults.set('feat', { status: 'notMerged' });
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat', deleteBranch: true });
    expect(result.branch).toEqual({ branch: 'feat', status: 'notMerged' });
  });

  it('does not touch the branch of a detached worktree', async () => {
    const { git, useCase } = setup();
    const worktree = wt('/p/wt', { detached: true });
    delete worktree.branch;
    const result = await useCase.execute({ repoPath: '/p/app', worktree, label: 'x', deleteBranch: true });
    expect(result).toEqual({});
    expect(git.deletedBranches).toEqual([]);
  });

  it('keeps the default branch', async () => {
    const { git, useCase } = setup();
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'main' }), label: 'main', deleteBranch: true });
    expect(result.branch).toEqual({ branch: 'main', status: 'protected' });
    expect(git.deletedBranches).toEqual([]);
  });

  it('turns a git failure while deleting the branch into an outcome, not an error', async () => {
    const { git, useCase } = setup();
    git.branchResults.set('feat', { status: 'failed', message: 'checked out elsewhere' });
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat', deleteBranch: true });
    expect(result.branch).toEqual({ branch: 'feat', status: 'failed', message: 'checked out elsewhere' });
  });

  it('does not delete the branch when removing the worktree fails', async () => {
    const { writer, git, useCase } = setup();
    writer.error = new Error('boom');
    await expect(useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat', deleteBranch: true })).rejects.toThrow('boom');
    expect(git.deletedBranches).toEqual([]);
  });

  it('refuses the primary worktree', async () => {
    const { writer, useCase } = setup();
    await expect(useCase.execute({ repoPath: '/p/app', worktree: wt('/p/app', { isPrimary: true }), label: 'main' }))
      .rejects.toBeInstanceOf(WorktreeNotRemovableError);
    expect(writer.removed).toEqual([]);
  });

  it('refuses a prunable worktree and points at git worktree prune', async () => {
    const { writer, useCase } = setup();
    const failure = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { prunable: true }), label: 'x' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MissingWorktreeError);
    expect((failure as Error).message).toContain('git worktree prune');
    expect(writer.removed).toEqual([]);
  });
});

describe('RemoveWorktree teardown', () => {
  const worktree = wt('/p/wt', { branch: 'feat' });
  const remove = { repoPath: '/p/app', worktree, label: 'feat' };

  it('runs the teardown in the worktree before removing it', async () => {
    const { writer, config, runner, useCase } = setup();
    config.text = JSON.stringify({ projects: { '/p/app': { teardown: ['docker compose down'] } } });
    await useCase.execute(remove);
    expect(runner.runs).toEqual([{ title: 'Teardown: feat', cwd: '/p/wt', env: { WORKTREE_PATH: '/p/wt', PRIMARY_PATH: '/p/app', BRANCH: 'feat' }, commands: ['docker compose down'] }]);
    expect(writer.removed).toHaveLength(1);
  });

  it('removes nothing when the teardown fails, and can be retried without it', async () => {
    const { writer, config, runner, useCase } = setup();
    config.text = JSON.stringify({ default: { teardown: ['false'] } });
    runner.result = { exitCode: 3 };
    const failure = await useCase.execute(remove).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(TeardownFailedError);
    expect((failure as TeardownFailedError).message).toContain('code 3');
    expect((failure as TeardownFailedError).invalidConfig).toBe(false);
    expect(writer.removed).toEqual([]);

    await useCase.execute({ ...remove, skipTeardown: true });
    expect(runner.runs).toHaveLength(1);
    expect(writer.removed).toHaveLength(1);
  });

  it('removes nothing when the config file is invalid', async () => {
    const { writer, config, useCase } = setup();
    config.text = '{ nope';
    const failure = await useCase.execute(remove).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(TeardownFailedError);
    expect((failure as TeardownFailedError).invalidConfig).toBe(true);
    expect(writer.removed).toEqual([]);
  });

  it('does not run a teardown for a worktree that cannot be removed', async () => {
    const { runner, useCase } = setup();
    await expect(useCase.execute({ ...remove, worktree: wt('/p/app', { isPrimary: true }) })).rejects.toBeInstanceOf(WorktreeNotRemovableError);
    expect(runner.runs).toEqual([]);
  });
});

describe('RemoveWorktree closing terminals', () => {
  const worktree = wt('/p/wt', { branch: 'feat' });
  const remove = { repoPath: '/p/app', worktree, label: 'feat' };

  it('disposes all given terminal ids before the writer removes the worktree', async () => {
    const { writer, terminals, useCase } = setup();
    let disposedAtRemove: string[] = [];
    const removeFn = writer.remove.bind(writer);
    writer.remove = async (...args) => {
      disposedAtRemove = [...terminals.disposed];
      await removeFn(...args);
    };
    await useCase.execute({ ...remove, closeTerminals: true, terminalIds: ['t1', 't2'] });
    expect(disposedAtRemove).toEqual(['t1', 't2']);
    expect(writer.removed).toHaveLength(1);
  });

  it('disposes a repeated terminal id once', async () => {
    const { terminals, useCase } = setup();
    await useCase.execute({ ...remove, closeTerminals: true, terminalIds: ['t1', 't1', 't2'] });
    expect(terminals.disposed).toEqual(['t1', 't2']);
  });

  it('does not dispose terminals when closing is not requested', async () => {
    const { terminals, useCase } = setup();
    await useCase.execute({ ...remove, terminalIds: ['t1'] });
    await useCase.execute({ ...remove, closeTerminals: false, terminalIds: ['t1'] });
    expect(terminals.disposed).toEqual([]);
  });

  it('does not dispose terminals when the worktree has uncommitted changes', async () => {
    const { writer, git, terminals, useCase } = setup();
    git.dirty.add('/p/wt');
    await expect(useCase.execute({ ...remove, closeTerminals: true, terminalIds: ['t1'] })).rejects.toBeInstanceOf(DirtyWorktreeError);
    expect(terminals.disposed).toEqual([]);
    expect(writer.removed).toEqual([]);
  });

  it('does not dispose terminals when the teardown fails', async () => {
    const { writer, config, runner, terminals, useCase } = setup();
    config.text = JSON.stringify({ default: { teardown: ['false'] } });
    runner.result = { exitCode: 1 };
    await expect(useCase.execute({ ...remove, closeTerminals: true, terminalIds: ['t1'] })).rejects.toBeInstanceOf(TeardownFailedError);
    expect(terminals.disposed).toEqual([]);
    expect(writer.removed).toEqual([]);
  });

  it('disposes terminals on a retry without teardown and still removes the worktree', async () => {
    const { writer, terminals, useCase } = setup();
    await useCase.execute({ ...remove, skipTeardown: true, closeTerminals: true, terminalIds: ['t1'] });
    expect(terminals.disposed).toEqual(['t1']);
    expect(writer.removed).toHaveLength(1);
  });

  it('disposes terminals when the removal is forced', async () => {
    const { writer, git, terminals, useCase } = setup();
    git.dirty.add('/p/wt');
    await useCase.execute({ ...remove, force: true, closeTerminals: true, terminalIds: ['t1'] });
    expect(terminals.disposed).toEqual(['t1']);
    expect(writer.removed).toHaveLength(1);
  });
});

describe('DeleteBranch', () => {
  it('forces when asked', async () => {
    const git = new FakeGit();
    git.branchResults.set('feat', { status: 'notMerged' });
    const outcome = await new DeleteBranch({ git }).execute({ repoPath: '/p/app', branch: 'feat', force: true });
    expect(outcome).toEqual({ branch: 'feat', status: 'deleted' });
    expect(git.deletedBranches).toEqual([{ repoPath: '/p/app', branch: 'feat', force: true }]);
  });

  it('still protects the default branch when forced', async () => {
    const git = new FakeGit();
    git.refs = { localBranches: ['main'], remoteBranches: ['origin/main'], defaultRef: 'origin/main' };
    const outcome = await new DeleteBranch({ git }).execute({ repoPath: '/p/app', branch: 'main', force: true });
    expect(outcome.status).toBe('protected');
    expect(git.deletedBranches).toEqual([]);
  });

  it('reports a thrown error as a failed outcome', async () => {
    const git = new FakeGit();
    git.listRefs = async () => { throw new Error('no repo'); };
    expect(await new DeleteBranch({ git }).execute({ repoPath: '/p/app', branch: 'feat', force: false }))
      .toEqual({ branch: 'feat', status: 'failed', message: 'no repo' });
  });

  describe('uncommitted changes', () => {
    const request = { repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat' };
    const teardown = (config: { text: string | undefined }) => { config.text = JSON.stringify({ default: { teardown: ['echo bye'] } }); };

    it('stops before the teardown and before the writer', async () => {
      const { writer, git, config, runner, useCase } = setup();
      teardown(config);
      git.dirty.add('/p/wt');
      await expect(useCase.execute(request)).rejects.toBeInstanceOf(DirtyWorktreeError);
      expect(runner.runs).toEqual([]);
      expect(writer.removed).toEqual([]);
    });

    it('goes ahead, teardown included, once the caller forces it', async () => {
      const { writer, git, config, runner, useCase } = setup();
      teardown(config);
      git.dirty.add('/p/wt');
      await useCase.execute({ ...request, force: true });
      expect(runner.runs).toHaveLength(1);
      expect(writer.removed).toEqual([{ repoPath: '/p/app', worktreePath: '/p/wt', label: 'feat', force: true }]);
    });

    it('does not force a clean worktree', async () => {
      const { writer, useCase } = setup();
      await useCase.execute(request);
      expect(writer.removed[0]?.force).toBe(false);
    });

    it('carries on when git cannot tell, leaving the question to the Git extension', async () => {
      const { writer, git, useCase } = setup();
      git.statusFailure = new Error('status failed');
      await useCase.execute(request);
      expect(writer.removed).toHaveLength(1);
    });
  });
});
