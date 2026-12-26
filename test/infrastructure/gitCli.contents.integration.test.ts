import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitCliGateway } from '../../src/infrastructure/git/gitCli';
import { createPrimaryWithLinked, mustGit } from '../helpers/gitFixture';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

describe('GitCliGateway worktree contents', () => {
  it('lists files, changes and HEAD content of a worktree', async () => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    const gateway = new GitCliGateway(() => 'git');
    const tracked = mustGit(['ls-files'], f.main).split('\n')[0];
    if (tracked === undefined) throw new Error('expected a tracked file');
    const original = await gateway.fileAtHead(f.main, tracked);
    expect(original).toBeDefined();

    writeFileSync(join(f.main, tracked), 'changed\n');
    mkdirSync(join(f.main, 'dir with space'));
    writeFileSync(join(f.main, 'dir with space', 'new.txt'), 'one\ntwo\nthree');
    writeFileSync(join(f.main, 'blob.bin'), Buffer.from([0, 1, 2]));
    writeFileSync(join(f.main, '.gitignore'), 'ignored.log\n');
    writeFileSync(join(f.main, 'ignored.log'), 'x');

    const changes = await gateway.changes(f.main);
    expect(changes.find((c) => c.path === tracked)).toMatchObject({ kind: 'modified', staged: false, stats: { added: 1 } });
    expect(changes.find((c) => c.path === 'dir with space/new.txt')).toMatchObject({ kind: 'untracked', stats: { added: 3, removed: 0 } });
    expect(changes.find((c) => c.path === 'blob.bin')?.stats).toBeUndefined();
    expect(changes.some((c) => c.path === 'ignored.log')).toBe(false);
    expect(await gateway.fileAtHead(f.main, tracked)).toBe(original);
    expect(await gateway.fileAtHead(f.main, 'dir with space/new.txt')).toBeUndefined();

    mustGit(['add', '-A'], f.main);
    expect((await gateway.changes(f.main)).find((c) => c.path === tracked)?.staged).toBe(true);
  });
});

describe('GitCliGateway.hasChanges', () => {
  const gateway = new GitCliGateway(() => 'git');

  it('is false for a clean worktree', async () => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    expect(await gateway.hasChanges(f.worktree)).toBe(false);
  });

  it.each([
    ['an untracked file', (dir: string) => { writeFileSync(join(dir, 'new.txt'), 'x'); }],
    ['a modified file', (dir: string) => { writeFileSync(join(dir, 'README.md'), 'changed\n'); }],
    ['a staged file', (dir: string) => { writeFileSync(join(dir, 'staged.txt'), 'x'); mustGit(['add', 'staged.txt'], dir); }],
  ])('is true with %s', async (_name, change) => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    change(f.worktree);
    expect(await gateway.hasChanges(f.worktree)).toBe(true);
  });

  it('is false when only ignored files exist, which git also lets go', async () => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    writeFileSync(join(f.main, '.gitignore'), 'ignored.log\n');
    mustGit(['add', '.gitignore'], f.main);
    mustGit(['-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '-m', 'ignore'], f.main);
    mustGit(['merge', '-q', 'main'], f.worktree);
    writeFileSync(join(f.worktree, 'ignored.log'), 'x');
    expect(await gateway.hasChanges(f.worktree)).toBe(false);
  });

  it('still sees an untracked file when status.showUntrackedFiles is off', async () => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    mustGit(['config', 'status.showUntrackedFiles', 'no'], f.main);
    writeFileSync(join(f.worktree, 'new.txt'), 'x');
    expect(await gateway.hasChanges(f.worktree)).toBe(true);
  });

  it('fails outside a repository instead of reporting clean', async () => {
    const f = createPrimaryWithLinked();
    disposers.push(f.dispose);
    await expect(gateway.hasChanges(f.root)).rejects.toThrow('git status');
  });
});
