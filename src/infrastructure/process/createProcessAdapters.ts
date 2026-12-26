import type { CpuTimeReader, CwdResolver, ProcessSnapshotProvider } from '../../application/ports';
import { runFile, type RunFile } from '../exec/runFile';
import { LsofCwdResolver } from './lsofCwd';
import { ProcCpuTimeReader } from './procCpuTime';
import { PsCpuTimeReader } from './psCpuTime';
import { ProcCwdResolver } from './procCwd';
import { PsProcessSnapshotProvider } from './psSnapshot';

export interface ProcessAdapters { snapshot: ProcessSnapshotProvider; cwds: CwdResolver; cpu: CpuTimeReader; supported: boolean }

export function createProcessAdapters(platform: NodeJS.Platform, run: RunFile = runFile): ProcessAdapters {
  if (platform === 'linux') {
    return { snapshot: new PsProcessSnapshotProvider(run), cwds: new ProcCwdResolver(), cpu: new ProcCpuTimeReader(), supported: true };
  }
  if (platform === 'darwin') {
    return { snapshot: new PsProcessSnapshotProvider(run), cwds: new LsofCwdResolver(run), cpu: new PsCpuTimeReader(run), supported: true };
  }
  return {
    snapshot: { snapshot: () => Promise.resolve([]) },
    cwds: { cwdOf: () => Promise.resolve(new Map()) },
    cpu: { cpuSecondsOf: () => Promise.resolve(new Map()) },
    supported: false,
  };
}
