import { isDefaultBranch } from '../../domain/branch';
import type { GitGateway } from '../ports';

export type BranchOutcome =
  | { branch: string; status: 'deleted' }
  // Git refuses `-d` for commits that no other branch or upstream has; the caller decides whether to force.
  | { branch: string; status: 'notMerged' }
  | { branch: string; status: 'protected' }
  | { branch: string; status: 'failed'; message: string };

export class DeleteBranch {
  constructor(private readonly deps: { git: Pick<GitGateway, 'deleteBranch' | 'listRefs'> }) {}

  async execute({ repoPath, branch, force }: { repoPath: string; branch: string; force: boolean }): Promise<BranchOutcome> {
    try {
      const refs = await this.deps.git.listRefs(repoPath);
      if (isDefaultBranch(branch, refs.defaultRef, refs.remoteBranches)) return { branch, status: 'protected' };

      const result = await this.deps.git.deleteBranch(repoPath, branch, { force });
      return result.status === 'failed' ? { branch, status: 'failed', message: result.message } : { branch, status: result.status };
    } catch (e) {
      // The worktree is usually already gone by now; a branch problem must not read as a failed removal.
      return { branch, status: 'failed', message: e instanceof Error ? e.message : String(e) };
    }
  }
}
