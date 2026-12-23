import { isRemovable, type Worktree } from '../../domain/worktree';
import type { GitGateway, TerminalGateway, WorktreeWriter } from '../ports';
import type { BranchOutcome, DeleteBranch } from './deleteBranch';
import type { RunWorktreeScripts } from './runWorktreeScripts';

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

// Raised before the teardown runs: a script that stopped services or dropped a database must not
// run for a removal the user can still cancel.
export class DirtyWorktreeError extends Error {
  constructor(readonly path: string) {
    super(`The worktree has uncommitted changes: ${path}`);
    this.name = 'DirtyWorktreeError';
  }
}

export interface RemoveWorktreeResult { branch?: BranchOutcome }

// Raised before anything is removed, so the caller can offer to go on without the teardown.
export class TeardownFailedError extends Error {
  constructor(message: string, readonly invalidConfig: boolean) {
    super(message);
    this.name = 'TeardownFailedError';
  }
}

export class RemoveWorktree {
  constructor(private readonly deps: {
    writer: WorktreeWriter;
    git: Pick<GitGateway, 'hasChanges'>;
    deleteBranch: DeleteBranch;
    scripts: RunWorktreeScripts;
    terminals: Pick<TerminalGateway, 'dispose'>;
  }) {}

  // The branch is only touched once the worktree is gone: git refuses to delete a branch that is checked out.
  async execute({ repoPath, worktree, label, deleteBranch = false, skipTeardown = false, force = false, terminalIds = [] }: {
    repoPath: string; worktree: Worktree; label: string; deleteBranch?: boolean; skipTeardown?: boolean;
    // The caller already asked the user about uncommitted changes.
    force?: boolean;
    // Terminals to close before deleting the folder; omit or pass an empty list to leave them open.
    terminalIds?: readonly string[];
  }): Promise<RemoveWorktreeResult> {
    if (!isRemovable(worktree)) throw new WorktreeNotRemovableError(worktree.path);
    // The Git extension cannot delete a folder that is already gone; pruning is the right fix.
    if (worktree.prunable) throw new MissingWorktreeError(worktree.path);
    if (!force && (await this.isDirty(worktree))) throw new DirtyWorktreeError(worktree.path);
    if (!skipTeardown) await this.teardown(repoPath, worktree);
    // Terminals are closed first so none stays pointed at the folder git is about to delete.
    for (const id of new Set(terminalIds)) this.deps.terminals.dispose(id);
    await this.deps.writer.remove(repoPath, worktree.path, label, force);
    if (!deleteBranch || worktree.detached || worktree.branch === undefined) return {};
    return { branch: await this.deps.deleteBranch.execute({ repoPath, branch: worktree.branch, force: false }) };
  }

  private async isDirty(worktree: Worktree): Promise<boolean> {
    try {
      return await this.deps.git.hasChanges(worktree.path);
    } catch {
      // Not knowing must not block a removal; the Git extension still asks before it discards anything.
      return false;
    }
  }

  private async teardown(repoPath: string, worktree: Worktree): Promise<void> {
    const outcome = await this.deps.scripts.execute({
      phase: 'teardown', repoPath, worktreePath: worktree.path, ...(worktree.branch === undefined ? {} : { branch: worktree.branch }),
    });
    if (outcome.status === 'failed') throw new TeardownFailedError(`The teardown script failed: ${outcome.reason}.`, false);
    if (outcome.status === 'invalidConfig') throw new TeardownFailedError(outcome.message, true);
  }
}
