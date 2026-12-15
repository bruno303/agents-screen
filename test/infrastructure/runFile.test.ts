import { describe, expect, it } from 'vitest';
import { CommandSpawnError, CommandTimeoutError, runFile } from '../../src/infrastructure/exec/runFile';

const node = process.execPath;

describe('runFile', () => {
  it('returns stdout on success', async () => {
    const r = await runFile(node, ['-e', 'process.stdout.write("hi")'], { timeoutMs: 5000 });
    expect(r).toEqual({ code: 0, stdout: 'hi', stderr: '' });
  });

  it('resolves with the exit code when non-zero', async () => {
    const r = await runFile(node, ['-e', 'process.stderr.write("bad"); process.exit(3)'], { timeoutMs: 5000 });
    expect(r.code).toBe(3);
    expect(r.stderr).toBe('bad');
  });

  it('rejects with CommandTimeoutError on timeout', async () => {
    await expect(runFile(node, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 200 })).rejects.toBeInstanceOf(
      CommandTimeoutError,
    );
  });

  it('rejects with CommandSpawnError when the binary is missing', async () => {
    await expect(runFile('/nonexistent/binary-xyz', [], { timeoutMs: 5000 })).rejects.toBeInstanceOf(CommandSpawnError);
  });

  it('rejects with CommandSpawnError on buffer overflow', async () => {
    await expect(
      runFile(node, ['-e', 'process.stdout.write("x".repeat(100000))'], { timeoutMs: 5000, maxBuffer: 1000 }),
    ).rejects.toBeInstanceOf(CommandSpawnError);
  });
});
