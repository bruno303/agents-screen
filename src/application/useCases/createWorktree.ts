import type { GitGateway, WorktreeWriter } from '../ports';

export class InvalidBranchNameError extends Error {
  constructor(readonly branch: string, message: string) {
    super(message);
    this.name = 'InvalidBranchNameError';
  }
}

export class CreateWorktree {
  constructor(private readonly deps: { git: GitGateway; writer: WorktreeWriter }) {}

  async execute({ repoPath, branch, base }: { repoPath: string; branch: string; base: string }): Promise<string> {
    const problem = await this.deps.git.validateBranchName(repoPath, branch);
    if (problem !== undefined) throw new InvalidBranchNameError(branch, problem);
    return this.deps.writer.create(repoPath, { branch, base });
  }
}
