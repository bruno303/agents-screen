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

  it('has no defaultRef when neither main nor master exists', async () => {
    const f = track(createPrimaryWithLinked());
    mustGit(['branch', '-m', 'main', 'trunk'], f.main);
    const refs = await gateway().listRefs(f.main);
    expect(refs.defaultRef).toBeUndefined();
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
