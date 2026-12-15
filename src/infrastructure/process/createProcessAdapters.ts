import type { CwdResolver, ProcessSnapshotProvider } from '../../application/ports';
import { runFile, type RunFile } from '../exec/runFile';
import { LsofCwdResolver } from './lsofCwd';
import { ProcCwdResolver } from './procCwd';
import { PsProcessSnapshotProvider } from './psSnapshot';

export interface ProcessAdapters { snapshot: ProcessSnapshotProvider; cwds: CwdResolver; supported: boolean }

export function createProcessAdapters(platform: NodeJS.Platform, run: RunFile = runFile): ProcessAdapters {
  if (platform === 'linux') {
    return { snapshot: new PsProcessSnapshotProvider(run), cwds: new ProcCwdResolver(), supported: true };
  }
  if (platform === 'darwin') {
    return { snapshot: new PsProcessSnapshotProvider(run), cwds: new LsofCwdResolver(run), supported: true };
  }
  return {
    snapshot: { snapshot: async () => [] },
    cwds: { cwdOf: async () => new Map() },
    supported: false,
  };
}
