import { realpathSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ProcCwdResolver } from '../../src/infrastructure/process/procCwd';

describe.skipIf(process.platform !== 'linux')('ProcCwdResolver', () => {
  it('resolves this process cwd to its real path', async () => {
    const map = await new ProcCwdResolver().cwdOf([process.pid]);
    expect(map.get(process.pid)).toBe(realpathSync(process.cwd()));
  });

  it('omits pids that do not exist', async () => {
    const map = await new ProcCwdResolver().cwdOf([process.pid, 2 ** 22 + 12345]);
    expect([...map.keys()]).toEqual([process.pid]);
  });
});
