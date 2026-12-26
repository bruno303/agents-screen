import type { CpuTimeReader } from '../../application/ports';
import { runFile, type RunFile } from '../exec/runFile';

// ps prints [[dd-]hh:]mm:ss, with centiseconds on macOS.
export function parsePsCpuTime(text: string): number | undefined {
  const m = /^(?:(\d+)-)?([\d:]+(?:\.\d+)?)$/.exec(text);
  if (!m) return undefined;
  const parts = (m[2] ?? '').split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  const seconds = parts.reduce((total, n) => total * 60 + n, 0);
  return seconds + Number(m[1] ?? 0) * 86400;
}

export function parsePsCpuTimes(stdout: string): Map<number, number> {
  const result = new Map<number, number>();
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line);
    const seconds = m ? parsePsCpuTime(m[2] ?? '') : undefined;
    if (m && seconds !== undefined) result.set(Number(m[1]), seconds);
  }
  return result;
}

// macOS has no /proc, and its ps reports centisecond CPU time.
export class PsCpuTimeReader implements CpuTimeReader {
  constructor(private readonly run: RunFile = runFile) {}

  async cpuSecondsOf(pids: number[]): Promise<Map<number, number>> {
    if (pids.length === 0) return new Map();
    const r = await this.run('ps', ['-o', 'pid=,cputime=', '-p', pids.join(',')], {
      timeoutMs: 5000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' },
    });
    // ps exits 1 when a listed pid is gone, even though the rest is valid.
    return parsePsCpuTimes(r.stdout);
  }
}
