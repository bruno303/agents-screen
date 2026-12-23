import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
import { GitExtensionWorktreeWriter } from '../../src/infrastructure/vscode/gitExtensionWriter';
import type { GitExtensionApi, GitRepositoryApi } from '../../src/infrastructure/vscode/gitExtension';
import { createPrimaryWithLinked, mustGit, type Fixture } from '../helpers/gitFixture';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});
function track<T extends { dispose: () => void }>(f: T): T {
  disposers.push(f.dispose);
  return f;
}

const toUri = (path: string): vscode.Uri => ({ fsPath: path }) as unknown as vscode.Uri;

// Runs the same `git worktree add` arguments and default path the built-in Git
// extension uses, without opening a real VS Code window.
class RealGitRepo implements GitRepositoryApi {
  rootUri: vscode.Uri;
  constructor(private readonly repoPath: string) {
    this.rootUri = toUri(repoPath);
  }

  async createWorktree(options?: { path?: string; commitish?: string; branch?: string; noTrack?: boolean }): Promise<string> {
    const { path, commitish, branch, noTrack } = options ?? {};
    // The real Git extension only derives a default path when `branch` is set;
    // without either it fails on normalize(undefined) before running git.
    let target: string;
    if (path !== undefined) {
      target = path;
    } else if (branch !== undefined) {
      target = join(dirname(this.repoPath), `${basename(this.repoPath)}.worktrees`, branch.replaceAll('/', '-'));
    } else {
      throw new TypeError('The "path" argument must be of type string. Received undefined');
    }
    const args = ['worktree', 'add'];
    if (branch) args.push('-b', branch);
    if (noTrack) args.push('--no-track');
    args.push(target, commitish ?? 'HEAD');
    mustGit(args, this.repoPath);
    return target;
  }

  async deleteWorktree(path: string, options?: { force?: boolean; label?: string }): Promise<void> {
    mustGit(['worktree', 'remove', ...(options?.force ? ['--force'] : []), path], this.repoPath);
  }
}

class RealGitApi implements GitExtensionApi {
  git = { path: 'git' };
  constructor(private readonly repo: RealGitRepo) {}
  getRepository(uri: vscode.Uri): GitRepositoryApi | null {
    return uri.fsPath === this.repo.rootUri.fsPath ? this.repo : null;
  }
  async openRepository(): Promise<GitRepositoryApi | null> { return null; }
}

function writerFor(f: Fixture): GitExtensionWorktreeWriter {
  const repo = new RealGitRepo(f.main);
  const api = new RealGitApi(repo);
  return new GitExtensionWorktreeWriter(() => api, toUri);
}

function branches(f: Fixture): string[] {
  return mustGit(['branch', '--format=%(refname:short)'], f.main).split('\n').filter(Boolean).sort();
}

function addOriginRef(f: Fixture, remoteRef: string): void {
  mustGit(['remote', 'add', 'origin', 'https://example.invalid/x.git'], f.main);
  const sha = mustGit(['rev-parse', 'main'], f.main).trim();
  mustGit(['update-ref', `refs/remotes/${remoteRef}`, sha], f.main);
}

describe('GitExtensionWorktreeWriter integration', () => {
  it('checks out an existing local branch without creating a new branch', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', 'topic', 'main'], f.main);
    const before = branches(f);

    const created = await writerFor(f).create(f.main, { kind: 'existingBranch', branch: 'topic' });

    expect(created).toBe(join(dirname(f.main), `${basename(f.main)}.worktrees`, 'topic'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('topic');
    expect(branches(f)).toEqual(before);
  });

  it('creates a local tracking branch from a remote branch and sets its upstream', async () => {
    const f = track(createPrimaryWithLinked());
    addOriginRef(f, 'origin/remote-only');

    const created = await writerFor(f).create(f.main, { kind: 'trackingBranch', branch: 'remote-only', remoteRef: 'origin/remote-only' });

    expect(created).toBe(join(dirname(f.main), `${basename(f.main)}.worktrees`, 'remote-only'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('remote-only');
    expect(mustGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], created).trim()).toBe('origin/remote-only');
    expect(branches(f)).toContain('remote-only');
  });
});
