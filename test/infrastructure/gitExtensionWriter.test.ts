import { describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
import { WorktreeBranchAlreadyUsedError } from '../../src/application/errors';
import { GitExtensionWorktreeWriter } from '../../src/infrastructure/vscode/gitExtensionWriter';
import type { GitExtensionApi, GitRepositoryApi } from '../../src/infrastructure/vscode/gitExtension';

const toUri = (path: string): vscode.Uri => ({ fsPath: path }) as unknown as vscode.Uri;

class FakeRepo implements GitRepositoryApi {
  rootUri: vscode.Uri;
  created: unknown[] = [];
  deleted: { path: string; options: unknown }[] = [];
  failure: unknown;
  constructor(root: string) { this.rootUri = toUri(root); }
  async createWorktree(options?: object): Promise<string> {
    if (this.failure) throw this.failure;
    this.created.push(options);
    return '/p/app.worktrees/feat-x';
  }
  async deleteWorktree(path: string, options?: object): Promise<void> {
    if (this.failure) throw this.failure;
    this.deleted.push({ path, options });
  }
}

class FakeApi implements GitExtensionApi {
  git = { path: 'git' };
  opened: string[] = [];
  constructor(public known: GitRepositoryApi | null, public openable: GitRepositoryApi | null = null) {}
  getRepository(): GitRepositoryApi | null { return this.known; }
  async openRepository(root: vscode.Uri): Promise<GitRepositoryApi | null> {
    this.opened.push(root.fsPath);
    return this.openable;
  }
}

// Identity realpath keeps these tests free of the file system.
const writerFor = (api: GitExtensionApi | undefined, realpath: (p: string) => Promise<string> = async (p) => p) =>
  new GitExtensionWorktreeWriter(() => api, toUri, realpath);

describe('GitExtensionWorktreeWriter', () => {
  it('uses the repository the Git extension already has and passes branch, commitish and noTrack for a new branch', async () => {
    const repo = new FakeRepo('/p/app');
    const api = new FakeApi(repo);
    const path = await writerFor(api).create('/p/app', { kind: 'newBranch', branch: 'feat/x', base: 'origin/main' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(repo.created).toEqual([{ branch: 'feat/x', commitish: 'origin/main', noTrack: true }]);
    expect(api.opened).toEqual([]);
  });

  it('checks out an existing local branch with commitish and an explicit path', async () => {
    const repo = new FakeRepo('/p/app');
    const path = await writerFor(new FakeApi(repo)).create('/p/app', { kind: 'existingBranch', branch: 'feat/x' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(repo.created).toEqual([{ path: '/p/app.worktrees/feat-x', commitish: 'feat/x' }]);
  });

  it('creates a tracking branch without noTrack so git sets the upstream', async () => {
    const repo = new FakeRepo('/p/app');
    await writerFor(new FakeApi(repo)).create('/p/app', { kind: 'trackingBranch', branch: 'feat/x', remoteRef: 'origin/feat/x' });
    expect(repo.created).toEqual([{ branch: 'feat/x', commitish: 'origin/feat/x' }]);
  });

  it('compares roots after realpath', async () => {
    const repo = new FakeRepo('/real/app');
    const api = new FakeApi(repo);
    const realpath = async (p: string): Promise<string> => (p === '/link/app' ? '/real/app' : p);
    await writerFor(api, realpath).create('/link/app', { kind: 'newBranch', branch: 'x', base: 'main' });
    expect(api.opened).toEqual([]);
    expect(repo.created).toHaveLength(1);
  });

  it('rejects a repository with another root and opens the right one', async () => {
    const parent = new FakeRepo('/p');
    const right = new FakeRepo('/p/app');
    const api = new FakeApi(parent, right);
    await writerFor(api).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' });
    expect(parent.created).toEqual([]);
    expect(api.opened).toEqual(['/p/app']);
    expect(right.created).toHaveLength(1);
  });

  it('fails when openRepository returns nothing or a wrong root', async () => {
    await expect(writerFor(new FakeApi(null, null)).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('could not open');
    await expect(writerFor(new FakeApi(null, new FakeRepo('/p'))).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('could not open');
  });

  it('removes with the label and leaves force out, so the Git extension keeps asking about a dirty worktree', async () => {
    const repo = new FakeRepo('/p/app');
    await writerFor(new FakeApi(repo)).remove('/p/app', '/p/wt', 'feat', false);
    expect(repo.deleted).toEqual([{ path: '/p/wt', options: { label: 'feat' } }]);
    expect(JSON.stringify(repo.deleted[0].options)).not.toContain('force');
  });

  it('passes force once the caller has confirmed the discard', async () => {
    const repo = new FakeRepo('/p/app');
    await writerFor(new FakeApi(repo)).remove('/p/app', '/p/wt', 'feat', true);
    expect(repo.deleted).toEqual([{ path: '/p/wt', options: { label: 'feat', force: true } }]);
  });

  it('maps WorktreeAlreadyExists to a clear message for create and remove', async () => {
    const repo = new FakeRepo('/p/app');
    repo.failure = Object.assign(new Error('raw'), { gitErrorCode: 'WorktreeAlreadyExists' });
    await expect(writerFor(new FakeApi(repo)).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('already exists');
    await expect(writerFor(new FakeApi(repo)).remove('/p/app', '/p/wt', 'x', false)).rejects.toThrow('already exists');
  });

  it('maps WorktreeBranchAlreadyUsed to a typed error naming the created branch', async () => {
    const repo = new FakeRepo('/p/app');
    repo.failure = Object.assign(new Error('raw'), { gitErrorCode: 'WorktreeBranchAlreadyUsed' });
    const failure = await writerFor(new FakeApi(repo)).create('/p/app', { kind: 'newBranch', branch: 'feature', base: 'main' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(WorktreeBranchAlreadyUsedError);
    expect((failure as Error).message).toBe('Branch "feature" is already checked out in another worktree');
  });

  it('maps WorktreeBranchAlreadyUsed to a generic typed error on remove', async () => {
    const repo = new FakeRepo('/p/app');
    repo.failure = Object.assign(new Error('raw'), { gitErrorCode: 'WorktreeBranchAlreadyUsed' });
    const failure = await writerFor(new FakeApi(repo)).remove('/p/app', '/p/wt', 'x', false).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(WorktreeBranchAlreadyUsedError);
    expect((failure as Error).message).toBe('That branch is already checked out in another worktree');
  });

  it('passes other errors through', async () => {
    const repo = new FakeRepo('/p/app');
    repo.failure = new Error('raw');
    await expect(writerFor(new FakeApi(repo)).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('raw');
  });

  it('explains a disabled Git extension', async () => {
    await expect(writerFor(undefined).create('/p/app', { kind: 'newBranch', branch: 'x', base: 'main' })).rejects.toThrow('built-in Git extension is disabled');
    await expect(writerFor(undefined).remove('/p/app', '/p/wt', 'x', false)).rejects.toThrow('built-in Git extension is disabled');
  });
});
