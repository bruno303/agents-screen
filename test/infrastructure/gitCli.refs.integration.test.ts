import { afterEach, describe, expect, it } from 'vitest';
import { GitCliGateway } from '../../src/infrastructure/git/gitCli';
import { createPrimaryWithLinked, createTempDir, mustGit, type Fixture } from '../helpers/gitFixture';
import { join } from 'node:path';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});
function track<T extends { dispose: () => void }>(f: T): T {
  disposers.push(f.dispose);
  return f;
}

const gateway = () => new GitCliGateway(() => 'git');

// Adds a fake "origin" whose refs exist locally, without any network.
function addOrigin(f: Fixture, withHead: boolean): void {
  const sha = mustGit(['rev-parse', 'main'], f.main).trim();
  mustGit(['remote', 'add', 'origin', 'https://example.invalid/x.git'], f.main);
  mustGit(['update-ref', 'refs/remotes/origin/main', sha], f.main);
  mustGit(['update-ref', 'refs/remotes/origin/dev', sha], f.main);
  if (withHead) mustGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/dev'], f.main);
}

describe('GitCliGateway.listRefs', () => {
  it('lists local branches and falls back to local main without a remote', async () => {
    const f = track(createPrimaryWithLinked());
    const refs = await gateway().listRefs(f.main);
    expect(refs.localBranches.sort()).toEqual(['feature', 'main']);
    expect(refs.remoteBranches).toEqual([]);
    expect(refs.defaultRef).toBe('main');
  });

  it('has no defaultRef when no conventional or configured name exists', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', '-m', 'main', 'release'], f.main);
    const refs = await gateway().listRefs(f.main);
    expect(refs.defaultRef).toBeUndefined();
  });

  it('knows a trunk branch, so the default is not left unprotected', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', '-m', 'main', 'trunk'], f.main);
    expect((await gateway().listRefs(f.main)).defaultRef).toBe('trunk');
  });

  it('follows init.defaultBranch for a name nobody could guess', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', '-m', 'main', 'release'], f.main);
    mustGit(['config', 'init.defaultBranch', 'release'], f.main);
    expect((await gateway().listRefs(f.main)).defaultRef).toBe('release');
  });

  it('ignores an init.defaultBranch that matches no branch', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['config', 'init.defaultBranch', 'nothing-here'], f.main);
    expect((await gateway().listRefs(f.main)).defaultRef).toBe('main');
  });

  it('uses origin/HEAD when it resolves and skips the HEAD ref itself', async () => {
    const f = track(createPrimaryWithLinked());
    addOrigin(f, true);
    const refs = await gateway().listRefs(f.main);
    expect(refs.remoteBranches.sort()).toEqual(['origin/dev', 'origin/main']);
    expect(refs.defaultRef).toBe('origin/dev');
  });

  it('falls back to origin/main without origin/HEAD', async () => {
    const f = track(createPrimaryWithLinked());
    addOrigin(f, false);
    expect((await gateway().listRefs(f.main)).defaultRef).toBe('origin/main');
  });

  it('rejects a relative path', async () => {
    await expect(gateway().listRefs('relative')).rejects.toThrow('absolute');
  });

  it('fails outside a repository', async () => {
    const dir = track(createTempDir());
    await expect(gateway().listRefs(join(dir.path))).rejects.toThrow();
  });
});

describe('GitCliGateway.validateBranchName', () => {
  it('accepts a fresh name, including slashes', async () => {
    const f = track(createPrimaryWithLinked());
    expect(await gateway().validateBranchName(f.main, 'feat/123-my-change')).toBeUndefined();
  });

  it.each(['', '   ', '-x', '--force', 'a..b', 'has space', 'end.lock', 'a~b'])('rejects %j', async (name) => {
    const f = track(createPrimaryWithLinked());
    expect(await gateway().validateBranchName(f.main, name)).toEqual(expect.any(String));
  });

  it('rejects an existing local branch', async () => {
    const f = track(createPrimaryWithLinked());
    expect(await gateway().validateBranchName(f.main, 'feature')).toBe('Branch already exists');
  });
});

describe('GitCliGateway.deleteBranch', () => {
  const branches = (f: Fixture): string[] => mustGit(['branch', '--format=%(refname:short)'], f.main).split('\n').filter(Boolean).sort();

  it('deletes a merged branch once its worktree is gone', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['worktree', 'remove', f.worktree], f.main);
    expect(await gateway().deleteBranch(f.main, 'feature', { force: false })).toEqual({ status: 'deleted' });
    expect(branches(f)).toEqual(['main']);
  });

  it('refuses an unmerged branch and deletes it only when forced', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['-c', 'user.email=t@e.x', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'work'], f.worktree);
    mustGit(['worktree', 'remove', f.worktree], f.main);
    expect(await gateway().deleteBranch(f.main, 'feature', { force: false })).toEqual({ status: 'notMerged' });
    expect(branches(f)).toEqual(['feature', 'main']);
    expect(await gateway().deleteBranch(f.main, 'feature', { force: true })).toEqual({ status: 'deleted' });
    expect(branches(f)).toEqual(['main']);
  });

  it('reports a branch that is still checked out in a worktree as a failure', async () => {
    const f = track(createPrimaryWithLinked());
    const result = await gateway().deleteBranch(f.main, 'feature', { force: true });
    expect(result.status).toBe('failed');
    expect(branches(f)).toEqual(['feature', 'main']);
  });

  it('reports a missing branch as a failure', async () => {
    const f = track(createPrimaryWithLinked());
    expect((await gateway().deleteBranch(f.main, 'nope', { force: false })).status).toBe('failed');
  });

  it('does not read a dashed name as an option', async () => {
    const f = track(createPrimaryWithLinked());
    expect((await gateway().deleteBranch(f.main, '-D', { force: false })).status).toBe('failed');
    expect(branches(f)).toEqual(['feature', 'main']);
  });
});
