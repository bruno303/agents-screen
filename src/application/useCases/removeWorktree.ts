import { isRemovable, type Worktree } from '../../domain/worktree';
import type { WorktreeWriter } from '../ports';
import type { BranchOutcome, DeleteBranch } from './deleteBranch';

export class WorktreeNotRemovableError extends Error {
  constructor(readonly path: string) {
    super(`The primary working tree cannot be removed: ${path}`);
    this.name = 'WorktreeNotRemovableError';
  }
}

export class MissingWorktreeError extends Error {
  constructor(readonly path: string) {
    super(`The folder of this worktree is missing (${path}); run "git worktree prune" in the project to clean it up.`);
    this.name = 'MissingWorktreeError';
  }
}

export interface RemoveWorktreeResult { branch?: BranchOutcome }

export class RemoveWorktree {
  constructor(private readonly deps: { writer: WorktreeWriter; deleteBranch: DeleteBranch }) {}

  // The branch is only touched once the worktree is gone: git refuses to delete a branch that is checked out.
  async execute({ repoPath, worktree, label, deleteBranch = false }: { repoPath: string; worktree: Worktree; label: string; deleteBranch?: boolean }): Promise<RemoveWorktreeResult> {
    if (!isRemovable(worktree)) throw new WorktreeNotRemovableError(worktree.path);
    // The Git extension cannot delete a folder that is already gone; pruning is the right fix.
    if (worktree.prunable) throw new MissingWorktreeError(worktree.path);
    await this.deps.writer.remove(repoPath, worktree.path, label);
    if (!deleteBranch || worktree.detached || worktree.branch === undefined) return {};
    return { branch: await this.deps.deleteBranch.execute({ repoPath, branch: worktree.branch, force: false }) };
  }
}
