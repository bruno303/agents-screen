import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodePathResolver } from '../../src/infrastructure/fs/nodePathResolver';

describe('NodePathResolver', () => {
  const tempDirs: string[] = [];

  async function tempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'node-path-resolver-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('resolves an existing symlink to its canonical real path', async () => {
    const dir = await tempDir();
    const target = join(dir, 'target');
    const link = join(dir, 'link');
    await writeFile(target, '');
    await symlink(target, link);

    const resolved = await new NodePathResolver().realpath(link);

    expect(resolved).toBe(await realpath(target));
    expect(resolved).not.toBe(link);
  });

  it('returns a missing path unchanged', async () => {
    const dir = await tempDir();
    const missing = join(dir, 'does-not-exist');

    await expect(new NodePathResolver().realpath(missing)).resolves.toBe(missing);
  });
});
