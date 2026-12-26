import { mkdirSync } from 'node:fs';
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

function promiseFromSync<T>(action: () => T): Promise<T> {
  try {
    return Promise.resolve(action());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

class MemoryMemento {
  private readonly values = new Map<string, unknown>();
  set(key: string, value: unknown): void { this.values.set(key, value); }
  get(key: string): unknown { return this.values.get(key); }
}

// Runs the same `git worktree add` arguments and path derivation the built-in
// Git extension uses, without opening a real VS Code window.
class RealGitRepo implements GitRepositoryApi {
  rootUri: vscode.Uri;
  readonly globalState = new MemoryMemento();
  constructor(private readonly repoPath: string, private readonly branchPrefix = '') {
    this.rootUri = toUri(repoPath);
  }

  createWorktree(options?: { path?: string; commitish?: string; branch?: string; noTrack?: boolean }): Promise<string> {
    return promiseFromSync(() => {
      const { path, commitish, branch, noTrack } = options ?? {};
      // The real Git extension only derives a path when `branch` is set and the
      // caller did not pass one; without either it fails before running git.
      let target: string;
      if (path !== undefined) {
        target = path;
      } else if (branch !== undefined) {
        const name = branch.startsWith(this.branchPrefix)
          ? branch.slice(this.branchPrefix.length).replaceAll('/', '-')
          : branch.replaceAll('/', '-');
        const storedRoot = this.globalState.get(`worktreeRoot:${this.repoPath}`);
        target = typeof storedRoot === 'string' && storedRoot !== ''
          ? join(storedRoot, name)
          : join(dirname(this.repoPath), `${basename(this.repoPath)}.worktrees`, name);
      } else {
        throw new TypeError('The "path" argument must be of type string. Received undefined');
      }
      const args = ['worktree', 'add'];
      if (branch) args.push('-b', branch);
      if (noTrack) args.push('--no-track');
      args.push(target, commitish ?? 'HEAD');
      mustGit(args, this.repoPath);
      return target;
    });
  }

  setBranchUpstream(name: string, upstream: string): Promise<void> {
    return promiseFromSync(() => {
      mustGit(['branch', `--set-upstream-to=${upstream}`, name], this.repoPath);
    });
  }

  deleteWorktree(path: string, options?: { force?: boolean; label?: string }): Promise<void> {
    return promiseFromSync(() => {
      mustGit(['worktree', 'remove', ...(options?.force ? ['--force'] : []), path], this.repoPath);
    });
  }
}

class RealGitApi implements GitExtensionApi {
  git = { path: 'git' };
  constructor(private readonly repo: RealGitRepo) {}
  getRepository(uri: vscode.Uri): GitRepositoryApi | null {
    return uri.fsPath === this.repo.rootUri.fsPath ? this.repo : null;
  }
  openRepository(): Promise<GitRepositoryApi | null> { return Promise.resolve(null); }
}

function setup(f: Fixture, branchPrefix = ''): { repo: RealGitRepo; writer: GitExtensionWorktreeWriter } {
  const repo = new RealGitRepo(f.main, branchPrefix);
  const api = new RealGitApi(repo);
  const writer = new GitExtensionWorktreeWriter(() => api, toUri, () => branchPrefix);
  return { repo, writer };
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

    const created = await setup(f).writer.create(f.main, { kind: 'existingBranch', branch: 'topic' });

    expect(created).toBe(join(dirname(f.main), `${basename(f.main)}.worktrees`, 'topic'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('topic');
    expect(branches(f)).toEqual(before);
  });

  it('mirrors git.branchPrefix when deriving the existing-branch path', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', 'feat/x', 'main'], f.main);

    const created = await setup(f, 'feat/').writer.create(f.main, { kind: 'existingBranch', branch: 'feat/x' });

    expect(created).toBe(join(dirname(f.main), `${basename(f.main)}.worktrees`, 'x'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('feat/x');
  });

  it('uses the stored worktree root when deriving the existing-branch path', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', 'topic', 'main'], f.main);
    const customRoot = join(f.root, 'custom-worktrees');
    mkdirSync(customRoot);
    const { repo, writer } = setup(f);
    repo.globalState.set(`worktreeRoot:${f.main}`, customRoot);

    const created = await writer.create(f.main, { kind: 'existingBranch', branch: 'topic' });

    expect(created).toBe(join(customRoot, 'topic'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('topic');
  });

  it('creates a local tracking branch from a remote branch and sets its upstream', async () => {
    const f = track(createPrimaryWithLinked());
    addOriginRef(f, 'origin/remote-only');

    const created = await setup(f).writer.create(f.main, { kind: 'trackingBranch', branch: 'remote-only', remoteRef: 'origin/remote-only' });

    expect(created).toBe(join(dirname(f.main), `${basename(f.main)}.worktrees`, 'remote-only'));
    expect(mustGit(['branch', '--show-current'], created).trim()).toBe('remote-only');
    expect(mustGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], created).trim()).toBe('origin/remote-only');
    expect(branches(f)).toContain('remote-only');
  });

  it('sets the upstream even when branch.autoSetupMerge is false', async () => {
    const f = track(createPrimaryWithLinked());
    addOriginRef(f, 'origin/remote-only');
    mustGit(['config', 'branch.autoSetupMerge', 'false'], f.main);

    const created = await setup(f).writer.create(f.main, { kind: 'trackingBranch', branch: 'remote-only', remoteRef: 'origin/remote-only' });

    expect(mustGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], created).trim()).toBe('origin/remote-only');
  });
});
