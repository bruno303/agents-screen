import { realpath as fsRealpath } from 'node:fs/promises';
import type * as vscode from 'vscode';
import type { WorktreeWriter } from '../../application/ports';
import type { GitExtensionApi, GitRepositoryApi } from '../vscode/gitExtension';

const DISABLED_MESSAGE = 'The built-in Git extension is disabled; enable it to create or remove worktrees';

// Creating through the Git extension (not `git worktree add`) is what applies
// git.worktreeIncludeFiles / worktreeSymlinkFolders and the worktreeCreated tasks.
export class GitExtensionWorktreeWriter implements WorktreeWriter {
  // The Uri factory and API getter are injected so this file never imports the
  // `vscode` module at runtime and stays unit-testable.
  constructor(
    private readonly getApi: () => GitExtensionApi | undefined,
    private readonly toUri: (path: string) => vscode.Uri,
    private readonly realpath: (path: string) => Promise<string> = fsRealpath,
  ) {}

  async create(repoPath: string, request: { branch: string; base: string }): Promise<string> {
    const repository = await this.repositoryFor(repoPath);
    try {
      return await repository.createWorktree({ branch: request.branch, commitish: request.base, noTrack: true });
    } catch (e) {
      throw translate(e);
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

function translate(e: unknown): Error {
  const code = typeof e === 'object' && e !== null ? (e as { gitErrorCode?: unknown }).gitErrorCode : undefined;
  if (code === 'WorktreeAlreadyExists') return new Error('A worktree already exists at that location');
  if (code === 'WorktreeBranchAlreadyUsed') return new Error('That branch is already checked out in another worktree');
  return e instanceof Error ? e : new Error(String(e));
}
