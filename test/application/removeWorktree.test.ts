import { describe, expect, it } from 'vitest';
import { MissingWorktreeError, RemoveWorktree, WorktreeNotRemovableError } from '../../src/application/useCases/removeWorktree';
import { FakeWriter, wt } from '../helpers/fakes';

describe('RemoveWorktree', () => {
  it('removes a linked worktree through the writer with the label', async () => {
    const writer = new FakeWriter();
    await new RemoveWorktree({ writer }).execute({ repoPath: '/p/app', worktree: wt('/p/wt', { branch: 'feat' }), label: 'feat' });
    expect(writer.removed).toEqual([{ repoPath: '/p/app', worktreePath: '/p/wt', label: 'feat' }]);
  });

  it('refuses the primary worktree', async () => {
    const writer = new FakeWriter();
    await expect(new RemoveWorktree({ writer }).execute({ repoPath: '/p/app', worktree: wt('/p/app', { isPrimary: true }), label: 'main' }))
      .rejects.toBeInstanceOf(WorktreeNotRemovableError);
    expect(writer.removed).toEqual([]);
  });

  it('refuses a prunable worktree and points at git worktree prune', async () => {
    const writer = new FakeWriter();
    const failure = await new RemoveWorktree({ writer }).execute({ repoPath: '/p/app', worktree: wt('/p/wt', { prunable: true }), label: 'x' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MissingWorktreeError);
    expect((failure as Error).message).toContain('git worktree prune');
    expect(writer.removed).toEqual([]);
  });

  it('surfaces a writer failure', async () => {
    const writer = new FakeWriter();
    writer.error = new Error('boom');
    await expect(new RemoveWorktree({ writer }).execute({ repoPath: '/p/app', worktree: wt('/p/wt'), label: 'x' })).rejects.toThrow('boom');
  });
});
