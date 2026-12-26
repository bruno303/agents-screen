import { realpath as fsRealpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type * as vscode from 'vscode';
import { WorktreeBranchAlreadyUsedError } from '../../application/errors';
import type { WorktreeCreation, WorktreeWriter } from '../../application/ports';
import type { GitExtensionApi, GitRepositoryApi } from './gitExtension';

const DISABLED_MESSAGE = 'The built-in Git extension is disabled; enable it to create or remove worktrees';
const WORKTREE_ROOT_STORAGE_KEY = 'worktreeRoot';

// Creating through the Git extension (not `git worktree add`) is what applies
// git.worktreeIncludeFiles / worktreeSymlinkFolders and the worktreeCreated tasks.
export class GitExtensionWorktreeWriter implements WorktreeWriter {
  // The Uri factory and API getter are injected so this file never imports the
  // `vscode` module at runtime and stays unit-testable.
  constructor(
    private readonly getApi: () => GitExtensionApi | undefined,
    private readonly toUri: (path: string) => vscode.Uri,
    private readonly branchPrefix: (repoPath: string) => string = () => '',
    private readonly realpath: (path: string) => Promise<string> = fsRealpath,
  ) {}

  async create(repoPath: string, request: WorktreeCreation): Promise<string> {
    const repository = await this.repositoryFor(repoPath);
    try {
      switch (request.kind) {
        case 'newBranch':
          // noTrack keeps a new branch from being tied to the base remote ref.
          return await repository.createWorktree({ branch: request.branch, commitish: request.base, noTrack: true });
        case 'existingBranch': {
          // No branch option: git checks out the existing local branch itself.
          // The Git extension only derives a default path when `branch` is set,
          // so mirror its derivation, including branchPrefix and custom root.
          const path = worktreePathFor(
            repository,
            request.branch,
            this.branchPrefix(repository.rootUri.fsPath),
          );
          return await repository.createWorktree({ path, commitish: request.branch });
        }
        case 'trackingBranch': {
          // No noTrack: git creates the local branch tracking the remote ref.
          const created = await repository.createWorktree({ branch: request.branch, commitish: request.remoteRef });
          // Git only sets the upstream when branch.autoSetupMerge permits it.
          await repository.setBranchUpstream(request.branch, request.remoteRef);
          return created;
        }
      }
    } catch (e) {
      throw translate(e, request.branch);
    }
  }

  async remove(repoPath: string, worktreePath: string, label: string, force: boolean): Promise<void> {
    const repository = await this.repositoryFor(repoPath);
    try {
      // Unforced, the built-in "Force Delete" prompt stays as the net for a change made after our own check.
      await repository.deleteWorktree(worktreePath, force ? { label, force } : { label });
    } catch (e) {
      throw translate(e);
    }
  }

  private async repositoryFor(repoPath: string): Promise<GitRepositoryApi> {
    const api = this.getApi();
    if (!api) throw new Error(DISABLED_MESSAGE);

    const uri = this.toUri(repoPath);
    const wanted = await this.resolve(repoPath);
    const existing = api.getRepository(uri);
    // getRepository returns the closest enclosing repository; a parent or
    // nested one would create the worktree in the wrong project.
    if (existing && (await this.resolve(existing.rootUri.fsPath)) === wanted) return existing;

    const opened = await api.openRepository(uri);
    if (!opened || (await this.resolve(opened.rootUri.fsPath)) !== wanted) {
      throw new Error(`The Git extension could not open the repository at ${repoPath}`);
    }
    return opened;
  }

  private resolve(path: string): Promise<string> {
    return this.realpath(path).catch(() => path);
  }
}

function worktreePathFor(repository: GitRepositoryApi, branch: string, branchPrefix: string): string {
  const root = repository.rootUri.fsPath;
  const name = branch.startsWith(branchPrefix)
    ? branch.slice(branchPrefix.length).replaceAll('/', '-')
    : branch.replaceAll('/', '-');
  const storedRoot = repository.globalState?.get(`${WORKTREE_ROOT_STORAGE_KEY}:${root}`);
  return typeof storedRoot === 'string' && storedRoot !== ''
    ? join(storedRoot, name)
    : join(dirname(root), `${basename(root)}.worktrees`, name);
}

function translate(e: unknown, branch?: string): Error {
  const code = typeof e === 'object' && e !== null ? (e as { gitErrorCode?: unknown }).gitErrorCode : undefined;
  if (code === 'WorktreeAlreadyExists') return new Error('A worktree already exists at that location');
  if (code === 'WorktreeBranchAlreadyUsed') {
    return branch === undefined
      ? new Error('That branch is already checked out in another worktree')
      : new WorktreeBranchAlreadyUsedError(branch);
  }
  return e instanceof Error ? e : new Error(String(e));
}
