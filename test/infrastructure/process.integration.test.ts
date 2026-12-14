import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectAgentsUnderShell } from '../../src/domain/agentDetection';
import { DEFAULT_AGENTS } from '../../src/domain/agents';
import { buildProcessIndex } from '../../src/domain/processes';
import { LsofCwdResolver } from '../../src/infrastructure/process/lsofCwd';
import { ProcCwdResolver } from '../../src/infrastructure/process/procCwd';
import { PsProcessSnapshotProvider } from '../../src/infrastructure/process/psSnapshot';

const hasLsof = spawnSync('lsof', ['-v']).error === undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(process.platform === 'win32')('real process detection', () => {
  let dir: string;
  let shell: ChildProcess | undefined;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'wa-int-')));
    // Fakes are symlinks to node: this host's `sleep` is a multicall binary that rejects other names.
    writeFileSync(join(dir, 'hold.js'), 'setTimeout(() => {}, 120000);\n');
    writeFileSync(join(dir, 'serve'), 'setTimeout(() => {}, 120000);\n');
    symlinkSync(process.execPath, join(dir, 'claude'));
    symlinkSync(process.execPath, join(dir, 'opencode'));
  });

  afterEach(() => {
    if (shell?.pid) {
      try { process.kill(-shell.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    shell = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  async function detect() {
    const script = `cd '${dir}'; ./claude hold.js & ./opencode serve & ./opencode hold.js & wait`;
    shell = spawn('sh', ['-c', script], { cwd: dir, detached: true, stdio: 'ignore' });
    const shellPid = shell.pid as number;
    const provider = new PsProcessSnapshotProvider();
    for (let attempt = 0; attempt < 50; attempt++) {
      const list = await provider.snapshot();
      const found = detectAgentsUnderShell(buildProcessIndex(list), shellPid, DEFAULT_AGENTS);
      if (found.length === 2) return { found, list };
      await sleep(100);
    }
    throw new Error('agents were not detected in time');
  }

  it('detects claude and opencode but not opencode serve, and resolves cwds', async () => {
    const { found, list } = await detect();
    expect(found.map((f) => f.agent.id).sort()).toEqual(['claude', 'opencode']);
    const opencode = found.find((f) => f.agent.id === 'opencode');
    expect(list.find((p) => p.pid === opencode?.pid)?.args).toContain('hold.js');

    const pids = found.map((f) => f.pid);
    if (hasLsof) {
      const map = await new LsofCwdResolver().cwdOf(pids);
      for (const pid of pids) expect(map.get(pid)).toBe(dir);
    }
    if (process.platform === 'linux') {
      const map = await new ProcCwdResolver().cwdOf(pids);
      for (const pid of pids) expect(map.get(pid)).toBe(dir);
    }
  }, 20000);
});
