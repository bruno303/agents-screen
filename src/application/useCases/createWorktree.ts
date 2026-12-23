import { localBranchName } from '../../domain/branch';
import type { Worktree } from '../../domain/worktree';
import type { GitGateway, RepoRefs, WorktreeCreation, WorktreeWriter } from '../ports';

export class InvalidBranchNameError extends Error {
  constructor(readonly branch: string, message: string) {
    super(message);
    this.name = 'InvalidBranchNameError';
  }
}

export type CreateWorktreeRequest = { repoPath: string } & WorktreeCreation;

export interface ExistingBranchOption { branch: string; remoteRef?: string }

// Local branches come first, each once; a remote branch is offered only when
// no local branch of the same name exists or is checked out.
export function existingBranchOptions(
  refs: Pick<RepoRefs, 'localBranches' | 'remoteBranches'>,
  worktrees: readonly Pick<Worktree, 'branch'>[],
): ExistingBranchOption[] {
  const inUse = new Set(worktrees.flatMap((w) => (w.branch === undefined ? [] : [w.branch])));
  const locals = new Set(refs.localBranches);
  const options: ExistingBranchOption[] = [];
  for (const branch of refs.localBranches) {
    if (!inUse.has(branch)) options.push({ branch });
  }
  for (const remoteRef of refs.remoteBranches) {
    const branch = localBranchName(remoteRef);
    if (locals.has(branch) || inUse.has(branch)) continue;
    options.push({ branch, remoteRef });
  }
  return options;
}

export class CreateWorktree {
  constructor(private readonly deps: { git: GitGateway; writer: WorktreeWriter }) {}

  async execute(request: CreateWorktreeRequest): Promise<string> {
    const { repoPath } = request;
    switch (request.kind) {
      case 'newBranch': {
        const problem = await this.deps.git.validateBranchName(repoPath, request.branch);
        if (problem !== undefined) throw new InvalidBranchNameError(request.branch, problem);
        return this.deps.writer.create(repoPath, request);
      }
      case 'existingBranch':
      case 'trackingBranch':
        // These names already exist in git; only a new branch name needs validation.
        return this.deps.writer.create(repoPath, request);
    }
  }
}
