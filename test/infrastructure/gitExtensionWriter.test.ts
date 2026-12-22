import { describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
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
  it('uses the repository the Git extension already has and passes branch, commitish and noTrack', async () => {
    const repo = new FakeRepo('/p/app');
    const api = new FakeApi(repo);
    const path = await writerFor(api).create('/p/app', { branch: 'feat/x', base: 'origin/main' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(repo.created).toEqual([{ branch: 'feat/x', commitish: 'origin/main', noTrack: true }]);
    expect(api.opened).toEqual([]);
  });

  it('compares roots after realpath', async () => {
    const repo = new FakeRepo('/real/app');
    const api = new FakeApi(repo);
    const realpath = async (p: string): Promise<string> => (p === '/link/app' ? '/real/app' : p);
    await writerFor(api, realpath).create('/link/app', { branch: 'x', base: 'main' });
    expect(api.opened).toEqual([]);
    expect(repo.created).toHaveLength(1);
  });

  it('rejects a repository with another root and opens the right one', async () => {
    const parent = new FakeRepo('/p');
    const right = new FakeRepo('/p/app');
    const api = new FakeApi(parent, right);
    await writerFor(api).create('/p/app', { branch: 'x', base: 'main' });
    expect(parent.created).toEqual([]);
    expect(api.opened).toEqual(['/p/app']);
    expect(right.created).toHaveLength(1);
  });

  it('fails when openRepository returns nothing or a wrong root', async () => {
    await expect(writerFor(new FakeApi(null, null)).create('/p/app', { branch: 'x', base: 'main' })).rejects.toThrow('could not open');
    await expect(writerFor(new FakeApi(null, new FakeRepo('/p'))).create('/p/app', { branch: 'x', base: 'main' })).rejects.toThrow('could not open');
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

  it.each([
    ['WorktreeAlreadyExists', 'already exists'],
    ['WorktreeBranchAlreadyUsed', 'already checked out'],
  ])('maps %s to a clear message', async (gitErrorCode, text) => {
    const repo = new FakeRepo('/p/app');
    repo.failure = Object.assign(new Error('raw'), { gitErrorCode });
    await expect(writerFor(new FakeApi(repo)).create('/p/app', { branch: 'x', base: 'main' })).rejects.toThrow(text);
    await expect(writerFor(new FakeApi(repo)).remove('/p/app', '/p/wt', 'x', false)).rejects.toThrow(text);
  });

  it('passes other errors through', async () => {
    const repo = new FakeRepo('/p/app');
    repo.failure = new Error('raw');
    await expect(writerFor(new FakeApi(repo)).create('/p/app', { branch: 'x', base: 'main' })).rejects.toThrow('raw');
  });

  it('explains a disabled Git extension', async () => {
    await expect(writerFor(undefined).create('/p/app', { branch: 'x', base: 'main' })).rejects.toThrow('built-in Git extension is disabled');
    await expect(writerFor(undefined).remove('/p/app', '/p/wt', 'x', false)).rejects.toThrow('built-in Git extension is disabled');
  });
});
