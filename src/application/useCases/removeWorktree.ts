import { isRemovable, type Worktree } from '../../domain/worktree';
import type { WorktreeWriter } from '../ports';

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

export class RemoveWorktree {
  constructor(private readonly deps: { writer: WorktreeWriter }) {}

  async execute({ repoPath, worktree, label }: { repoPath: string; worktree: Worktree; label: string }): Promise<void> {
    if (!isRemovable(worktree)) throw new WorktreeNotRemovableError(worktree.path);
    // The Git extension cannot delete a folder that is already gone; pruning is the right fix.
    if (worktree.prunable) throw new MissingWorktreeError(worktree.path);
    await this.deps.writer.remove(repoPath, worktree.path, label);
  }
}
