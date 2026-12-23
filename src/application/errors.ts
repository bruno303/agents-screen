export class NotAGitRepositoryError extends Error {
  constructor(readonly path: string) {
    super(`Not a git repository: ${path}`);
    this.name = 'NotAGitRepositoryError';
  }
}

export class GitCommandError extends Error {
  constructor(message: string, readonly stderr: string, readonly exitCode: number | undefined) {
    super(message);
    this.name = 'GitCommandError';
  }
}

export class PrunableWorktreeError extends Error {
  constructor(readonly path: string) {
    super(`Worktree directory is missing: ${path}`);
    this.name = 'PrunableWorktreeError';
  }
}

export class WorktreeBranchAlreadyUsedError extends Error {
  constructor(readonly branch?: string) {
    super(branch === undefined
      ? 'That branch is already checked out in another worktree'
      : `Branch "${branch}" is already checked out in another worktree`);
    this.name = 'WorktreeBranchAlreadyUsedError';
  }
}
