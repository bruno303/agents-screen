import * as vscode from 'vscode';

// Structural subset of extensions/git/src/api/git.d.ts at 1.141.0, so we do
// not depend on the built-in extension's typings.
export interface GitRepositoryApi {
  rootUri: vscode.Uri;
  // Runtime-only memento on the Git extension's Repository; the public API has
  // no getter for the custom worktree destination, so read it defensively.
  readonly globalState?: { get<T>(key: string): T | undefined };
  createWorktree(options?: { path?: string; commitish?: string; branch?: string; noTrack?: boolean }): Promise<string>;
  setBranchUpstream(name: string, upstream: string): Promise<void>;
  deleteWorktree(path: string, options?: { force?: boolean; label?: string }): Promise<void>;
}

export interface GitExtensionApi {
  git: { path: string };
  getRepository(uri: vscode.Uri): GitRepositoryApi | null;
  openRepository(root: vscode.Uri): Promise<GitRepositoryApi | null>;
}

interface GitExtensionExports {
  getAPI(version: 1): GitExtensionApi;
}

const GIT_EXTENSION_ID = 'vscode.git';

export function tryGetGitApi(): GitExtensionApi | undefined {
  const extension = vscode.extensions.getExtension<GitExtensionExports>(GIT_EXTENSION_ID);
  if (!extension || !extension.isActive) return undefined;
  try {
    return extension.exports.getAPI(1);
  } catch {
    // getAPI throws when the user disabled the Git extension.
    return undefined;
  }
}

export function vscodeGitPath(): string {
  return tryGetGitApi()?.git.path || 'git';
}
