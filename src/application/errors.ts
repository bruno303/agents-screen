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

export class NoLaunchCommandError extends Error {
  constructor() {
    super('No launch command is configured. Set "launchCommand" on an agent in scripts.json ("agents") or in worktreeAgents.agents.');
    this.name = 'NoLaunchCommandError';
  }
}

export class AgentNotLaunchableError extends Error {
  constructor(readonly agentId: string) {
    super(`Agent "${agentId}" is not configured with a launchCommand in scripts.json ("agents") or in worktreeAgents.agents.`);
    this.name = 'AgentNotLaunchableError';
  }
}
