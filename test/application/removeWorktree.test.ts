import { describe, expect, it } from 'vitest';
import { DeleteBranch } from '../../src/application/useCases/deleteBranch';
import { MissingWorktreeError, RemoveWorktree, WorktreeNotRemovableError } from '../../src/application/useCases/removeWorktree';
import { FakeGit, FakeWriter, wt } from '../helpers/fakes';

function setup() {
  const writer = new FakeWriter();
  const git = new FakeGit();
  git.refs = { localBranches: ['main', 'feat'], remoteBranches: [], defaultRef: 'main' };
  return { writer, git, useCase: new RemoveWorktree({ writer, deleteBranch: new DeleteBranch({ git }) }) };
}

describe('RemoveWorktree', () => {
  it('removes a linked worktree through the writer with the label and keeps the branch by default', async () => {
    const { writer, git, useCase } = setup();
    const result = await useCase.execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat' });
    expect(writer.removed).toEqual([{ repoPath: '/p/app', worktreePath: '/p/wt', label: 'feat' }]);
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
});
