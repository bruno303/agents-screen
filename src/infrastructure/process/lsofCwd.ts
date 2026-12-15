import { realpath } from 'node:fs/promises';
import type { CwdResolver } from '../../application/ports';
import { runFile, type RunFile } from '../exec/runFile';

export function parseLsofCwd(stdout: string): Map<number, string> {
  const result = new Map<number, string>();
  let pid: number | undefined;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) {
      const n = Number(line.slice(1));
      pid = Number.isInteger(n) ? n : undefined;
    } else if (line.startsWith('n') && pid !== undefined) {
      result.set(pid, line.slice(1));
      pid = undefined;
    }
  }
  return result;
}

export class LsofCwdResolver implements CwdResolver {
  constructor(private readonly run: RunFile = runFile) {}

  async cwdOf(pids: number[]): Promise<Map<number, string>> {
    const result = new Map<number, string>();
    if (pids.length === 0) return result;
    const r = await this.run('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')], {
      timeoutMs: 5000,
      env: { ...process.env, LC_ALL: 'C' },
    });
    // lsof exits 1 when any listed pid is missing, even though the rest is valid.
    if (r.code !== 0 && r.stdout.trim() === '') return result;
    for (const [pid, path] of parseLsofCwd(r.stdout)) {
      result.set(pid, await realpath(path).catch(() => path));
    }
    return result;
  }
}
