import { readFile } from 'node:fs/promises';
import type { CpuTimeReader } from '../../application/ports';

// 100 on every mainstream Linux build; /proc reports ticks, ps only whole seconds.
const CLOCK_TICKS_PER_SECOND = 100;

export function parseProcStatCpu(stat: string): number | undefined {
  // The command name sits in parentheses and may contain spaces or ')'.
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  // After ')' the fields start at field 3 (state); utime and stime are fields 14 and 15.
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return undefined;
  return (utime + stime) / CLOCK_TICKS_PER_SECOND;
}

export class ProcCpuTimeReader implements CpuTimeReader {
  async cpuSecondsOf(pids: number[]): Promise<Map<number, number>> {
    const result = new Map<number, number>();
    await Promise.all(
      pids.map(async (pid) => {
        try {
          const seconds = parseProcStatCpu(await readFile(`/proc/${pid}/stat`, 'utf8'));
          if (seconds !== undefined) result.set(pid, seconds);
        } catch {
          // Exited: omitted by contract.
        }
      }),
    );
    return result;
  }
}
