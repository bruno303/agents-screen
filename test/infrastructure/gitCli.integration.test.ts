import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitCommandError, NotAGitRepositoryError } from '../../src/application/errors';
import { CommandSpawnError } from '../../src/infrastructure/exec/runFile';
import { GitCliGateway } from '../../src/infrastructure/git/gitCli';
import {
  createBareWithWorktree,
  createDetachedHead,
  createLockedWorktree,
  createPathWithSpaces,
  createPrimaryWithLinked,
  createPrunableWorktree,
  createSymlinkedRepo,
  createTempDir,
} from '../helpers/gitFixture';

const disposers: Array<() => void> = [];
function track<T extends { dispose: () => void }>(f: T): T {
  disposers.push(f.dispose);
  return f;
}
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

const gateway = () => new GitCliGateway(() => 'git');

describe('GitCliGateway.listWorktrees', () => {
  it('lists the primary first and then linked worktrees', async () => {
    const f = track(createPrimaryWithLinked());
    const list = await gateway().listWorktrees(f.main);
    expect(list.map((w) => w.path)).toEqual([f.main, f.worktree]);
    expect(list.map((w) => w.isPrimary)).toEqual([true, false]);
    const primary = list[0];
    const linked = list[1];
    if (primary === undefined || linked === undefined) throw new Error('expected a primary and a linked worktree');
    expect(primary.branch).toBe('main');
    expect(linked.branch).toBe('feature');
    expect(linked.head).toMatch(/^[0-9a-f]{40}$/);
    expect(linked.detached).toBe(false);
    expect(linked.realPath).toBe(f.worktree);
  });

  it('works when called from a linked worktree and from a subfolder', async () => {
    const f = track(createPrimaryWithLinked());
    const sub = join(f.main, 'sub');
    mkdirSync(sub);
    const fromLinked = await gateway().listWorktrees(f.worktree);
    expect(fromLinked[0]?.path).toBe(f.main);
    const fromSub = await gateway().listWorktrees(sub);
    expect(fromSub[0]?.path).toBe(f.main);
  });

  it('reports detached HEAD', async () => {
    const f = track(createDetachedHead());
    const [primary] = await gateway().listWorktrees(f.main);
    if (primary === undefined) throw new Error('expected a primary worktree');
    expect(primary.detached).toBe(true);
    expect(primary.branch).toBeUndefined();
  });

  it('reports locked worktrees', async () => {
    const f = track(createLockedWorktree());
    const list = await gateway().listWorktrees(f.main);
    expect(list[1]?.locked).toBe(true);
    expect(list[0]?.locked).toBe(false);
  });

  it('reports prunable worktrees and keeps their path as realPath', async () => {
    const f = track(createPrunableWorktree());
    const list = await gateway().listWorktrees(f.main);
    expect(list[1]?.prunable).toBe(true);
    expect(list[1]?.realPath).toBe(f.worktree);
  });

  it('returns a bare primary as is', async () => {
    const f = track(createBareWithWorktree());
    const list = await gateway().listWorktrees(f.main);
    expect(list[0]?.bare).toBe(true);
    expect(list[0]?.isPrimary).toBe(true);
    expect(list[1]?.path).toBe(f.worktree);
    expect(list[1]?.branch).toBe('main');
  });

  it('handles paths with spaces', async () => {
    const f = track(createPathWithSpaces());
    const list = await gateway().listWorktrees(f.main);
    expect(list.map((w) => w.path)).toEqual([f.main, f.worktree]);
  });

  it('resolves realPath of a symlinked repository path to the target', async () => {
    const f = track(createSymlinkedRepo());
    const list = await gateway().listWorktrees(f.link);
    expect(list).toHaveLength(1);
    expect(list[0]?.realPath).toBe(realpathSync(f.main));
  });

  it('throws NotAGitRepositoryError outside a repository', async () => {
    const dir = track(createTempDir());
    await expect(gateway().listWorktrees(dir.path)).rejects.toBeInstanceOf(NotAGitRepositoryError);
  });

  it('rejects a non-absolute path', async () => {
    await expect(gateway().listWorktrees('relative/path')).rejects.toBeInstanceOf(GitCommandError);
  });

  it('surfaces a missing git binary as a typed spawn error', async () => {
    const f = track(createPrimaryWithLinked());
    const missing = new GitCliGateway(() => '/nonexistent/git-binary');
    await expect(missing.listWorktrees(f.main)).rejects.toBeInstanceOf(CommandSpawnError);
  });

  it('falls back to the path when realpath fails', async () => {
    const f = track(createPrimaryWithLinked());
    const g = new GitCliGateway(() => 'git', undefined, () => Promise.reject(new Error('nope')));
    const list = await g.listWorktrees(f.main);
    expect(list[0]?.realPath).toBe(f.main);
  });
});
