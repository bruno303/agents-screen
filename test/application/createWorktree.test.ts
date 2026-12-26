import { describe, expect, it } from 'vitest';
import { WorktreeBranchAlreadyUsedError } from '../../src/application/errors';
import { CreateWorktree, InvalidBranchNameError, existingBranchOptions } from '../../src/application/useCases/createWorktree';
import { FakeGit, FakeWriter, wt } from '../helpers/fakes';

function setup() {
  const git = new FakeGit();
  const writer = new FakeWriter();
  return { git, writer, useCase: new CreateWorktree({ git, writer }) };
}

describe('CreateWorktree', () => {
  it('creates the worktree and returns its path', async () => {
    const { git, writer, useCase } = setup();
    const path = await useCase.execute({ repoPath: '/p/app', kind: 'newBranch', branch: 'feat/x', base: 'origin/main' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(git.validated).toEqual(['feat/x']);
    expect(writer.created).toEqual([{ repoPath: '/p/app', kind: 'newBranch', branch: 'feat/x', base: 'origin/main' }]);
  });

  it('rejects an invalid branch name with the validator message and never calls the writer', async () => {
    const { git, writer, useCase } = setup();
    git.invalidNames.set('bad name', 'Branch already exists');
    const failure = await useCase.execute({ repoPath: '/p/app', kind: 'newBranch', branch: 'bad name', base: 'main' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(InvalidBranchNameError);
    expect((failure as Error).message).toBe('Branch already exists');
    expect(writer.created).toEqual([]);
  });

  it('checks out an existing local branch without validating it as a new name', async () => {
    const { git, writer, useCase } = setup();
    git.invalidNames.set('feature', 'Branch already exists');
    const path = await useCase.execute({ repoPath: '/p/app', kind: 'existingBranch', branch: 'feature' });
    expect(path).toBe('/p/app.worktrees/feature');
    expect(git.validated).toEqual([]);
    expect(writer.created).toEqual([{ repoPath: '/p/app', kind: 'existingBranch', branch: 'feature' }]);
  });

  it('creates a tracking branch from a remote branch without validating the local name', async () => {
    const { git, writer, useCase } = setup();
    git.invalidNames.set('feat/x', 'Branch already exists');
    const path = await useCase.execute({ repoPath: '/p/app', kind: 'trackingBranch', branch: 'feat/x', remoteRef: 'origin/feat/x' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(git.validated).toEqual([]);
    expect(writer.created).toEqual([{ repoPath: '/p/app', kind: 'trackingBranch', branch: 'feat/x', remoteRef: 'origin/feat/x' }]);
  });

  it('surfaces a writer failure unchanged', async () => {
    const { writer, useCase } = setup();
    writer.error = new Error('A worktree already exists at that location');
    await expect(useCase.execute({ repoPath: '/p/app', kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('A worktree already exists');
  });

  it('surfaces a branch already checked out in another worktree with a clear message', async () => {
    const { writer, useCase } = setup();
    writer.error = new WorktreeBranchAlreadyUsedError('feature');
    const failure = await useCase.execute({ repoPath: '/p/app', kind: 'existingBranch', branch: 'feature' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(WorktreeBranchAlreadyUsedError);
    expect((failure as Error).message).toBe('Branch "feature" is already checked out in another worktree');
  });
});

describe('existingBranchOptions', () => {
  it('lists free local branches then remote branches without a local counterpart', () => {
    const refs = {
      localBranches: ['main', 'feature', 'topic'],
      remoteBranches: ['origin/main', 'origin/dev', 'origin/feat/x', 'origin/topic'],
    };
    const worktrees = [
      wt('/p/main', { branch: 'main' }),
      wt('/p/wt', { branch: 'feature' }),
    ];
    expect(existingBranchOptions(refs, worktrees)).toEqual([
      { branch: 'topic' },
      { branch: 'dev', remoteRef: 'origin/dev' },
      { branch: 'feat/x', remoteRef: 'origin/feat/x' },
    ]);
  });

  it('filters branches used by primary, linked and prunable worktrees but ignores detached ones', () => {
    const refs = { localBranches: ['main', 'linked', 'prunable', 'free'], remoteBranches: [] };
    const detached = wt('/p/detached', { detached: true });
    delete detached.branch;
    const worktrees = [
      wt('/p/main', { branch: 'main', isPrimary: true }),
      wt('/p/linked', { branch: 'linked' }),
      wt('/p/prunable', { branch: 'prunable', prunable: true }),
      detached,
    ];
    expect(existingBranchOptions(refs, worktrees)).toEqual([{ branch: 'free' }]);
  });

  it('omits a remote branch when a local branch of that name exists, even if it is in use', () => {
    const refs = { localBranches: ['main'], remoteBranches: ['origin/main', 'origin/topic'] };
    const worktrees = [wt('/p/main', { branch: 'main' })];
    expect(existingBranchOptions(refs, worktrees)).toEqual([{ branch: 'topic', remoteRef: 'origin/topic' }]);
  });

  it('preserves input order for locals and remotes', () => {
    const refs = { localBranches: ['zeta', 'alpha'], remoteBranches: ['upstream/one', 'origin/two'] };
    expect(existingBranchOptions(refs, [])).toEqual([
      { branch: 'zeta' },
      { branch: 'alpha' },
      { branch: 'one', remoteRef: 'upstream/one' },
      { branch: 'two', remoteRef: 'origin/two' },
    ]);
  });
});
