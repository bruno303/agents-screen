import { describe, expect, it, vi } from 'vitest';
import { createProcessAdapters } from '../../src/infrastructure/process/createProcessAdapters';
import type { RunFile } from '../../src/infrastructure/exec/runFile';
import { LsofCwdResolver } from '../../src/infrastructure/process/lsofCwd';
import { ProcCpuTimeReader } from '../../src/infrastructure/process/procCpuTime';
import { ProcCwdResolver } from '../../src/infrastructure/process/procCwd';
import { PsCpuTimeReader } from '../../src/infrastructure/process/psCpuTime';
import { PsProcessSnapshotProvider } from '../../src/infrastructure/process/psSnapshot';

function fakeRun(): RunFile {
  return vi.fn(() => Promise.resolve({ code: 0, stdout: '', stderr: '' }));
}

describe('createProcessAdapters', () => {
  it('returns ps/proc adapters on Linux', () => {
    const adapters = createProcessAdapters('linux');

    expect(adapters.supported).toBe(true);
    expect(adapters.snapshot).toBeInstanceOf(PsProcessSnapshotProvider);
    expect(adapters.cwds).toBeInstanceOf(ProcCwdResolver);
    expect(adapters.cpu).toBeInstanceOf(ProcCpuTimeReader);
  });

  it('returns ps/lsof adapters on Darwin', () => {
    const adapters = createProcessAdapters('darwin');

    expect(adapters.supported).toBe(true);
    expect(adapters.snapshot).toBeInstanceOf(PsProcessSnapshotProvider);
    expect(adapters.cwds).toBeInstanceOf(LsofCwdResolver);
    expect(adapters.cpu).toBeInstanceOf(PsCpuTimeReader);
  });

  it('returns no-op adapters on an unsupported platform', async () => {
    const adapters = createProcessAdapters('win32');

    expect(adapters.supported).toBe(false);
    await expect(adapters.snapshot.snapshot()).resolves.toEqual([]);
    await expect(adapters.cwds.cwdOf([1, 2])).resolves.toEqual(new Map());
    await expect(adapters.cpu.cpuSecondsOf([1, 2])).resolves.toEqual(new Map());
  });

  it('passes the injected run function through to the command-backed adapters', async () => {
    const linuxRun = fakeRun();
    const linux = createProcessAdapters('linux', linuxRun);
    await linux.snapshot.snapshot();
    expect(linuxRun).toHaveBeenCalledWith('ps', expect.any(Array), expect.any(Object));

    const darwinRun = fakeRun();
    const darwin = createProcessAdapters('darwin', darwinRun);
    await darwin.cwds.cwdOf([42]);
    await darwin.cpu.cpuSecondsOf([42]);
    expect(darwinRun).toHaveBeenCalledWith('lsof', expect.any(Array), expect.any(Object));
    expect(darwinRun).toHaveBeenCalledWith('ps', expect.any(Array), expect.any(Object));
  });
});
