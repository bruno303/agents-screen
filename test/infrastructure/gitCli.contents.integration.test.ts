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
