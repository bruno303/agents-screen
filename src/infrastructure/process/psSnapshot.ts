import type { ProcessSnapshotProvider } from '../../application/ports';
import type { ProcessInfo } from '../../domain/processes';
import { runFile, type RunFile } from '../exec/runFile';

const TIMEOUT_MS = 5000;
// A busy machine can list thousands of processes with long command lines.
const MAX_BUFFER = 32 * 1024 * 1024;

export function parsePsComm(stdout: string): { pid: number; ppid: number; comm: string }[] {
  const rows: { pid: number; ppid: number; comm: string }[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), comm: m[3] ?? '' });
  }
  return rows;
}

export function parsePsCommand(stdout: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(.*\S)\s*$/.exec(line);
    if (m) map.set(Number(m[1]), m[2] ?? '');
  }
  return map;
}

export class PsProcessSnapshotProvider implements ProcessSnapshotProvider {
  constructor(private readonly run: RunFile = runFile) {}

  async snapshot(): Promise<ProcessInfo[]> {
    // -A, -ww and `command=` mean the same on procps and BSD ps; macOS `-e`
    // would append the environment to each line.
    const options = { timeoutMs: TIMEOUT_MS, maxBuffer: MAX_BUFFER, env: { ...process.env, LC_ALL: 'C' } };
    // Two calls because `comm` and `args` are free text and cannot share a line safely.
    const [comms, commands] = await Promise.all([
      this.run('ps', ['-A', '-ww', '-o', 'pid=,ppid=,comm='], options),
      this.run('ps', ['-A', '-ww', '-o', 'pid=,command='], options),
    ]);
    if (comms.code !== 0) throw new Error(`ps exited with code ${comms.code}: ${comms.stderr.trim()}`);
    const args = commands.code === 0 ? parsePsCommand(commands.stdout) : new Map<number, string>();
    return parsePsComm(comms.stdout).map((row) => ({ ...row, args: args.get(row.pid) ?? row.comm }));
  }
}
