import { readlink, realpath } from 'node:fs/promises';
import type { CwdResolver } from '../../application/ports';

export class ProcCwdResolver implements CwdResolver {
  async cwdOf(pids: number[]): Promise<Map<number, string>> {
    const result = new Map<number, string>();
    await Promise.all(
      pids.map(async (pid) => {
        try {
          // The kernel appends this marker when the directory was removed.
          const target = (await readlink(`/proc/${pid}/cwd`)).replace(/ \(deleted\)$/, '');
          result.set(pid, await realpath(target).catch(() => target));
        } catch {
          // Exited or not ours to read: omitted by contract.
        }
      }),
    );
    return result;
  }
}
