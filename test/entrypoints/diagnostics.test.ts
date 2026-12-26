import { describe, expect, it } from 'vitest';
import type { DetectionTrace } from '../../src/application/useCases/detectAgentTerminals';
import { formatDetectionTrace } from '../../src/entrypoints/vscode/diagnostics';

const trace: DetectionTrace = {
  at: Date.UTC(2026, 11, 14, 12, 0, 0),
  processCount: 321,
  durationMs: 12,
  terminals: [
    {
      id: 'terminal-1',
      name: 'zsh',
      shellPid: 100,
      descendantCount: 2,
      matches: [{ agentId: 'claude', pid: 101, args: 'claude --resume' }],
      cwd: '/r/app',
      cwdSource: 'process',
    },
    { id: 'terminal-2', name: 'bash', descendantCount: 0, matches: [], cwdSource: 'none' },
  ],
};

function firstTerminal(): DetectionTrace['terminals'][number] {
  const terminal = trace.terminals[0];
  if (terminal === undefined) throw new Error('expected a terminal in the trace fixture');
  return terminal;
}

describe('formatDetectionTrace', () => {
  it('says so when nothing ran yet', () => {
    expect(formatDetectionTrace(undefined)).toBe('No detection has run yet.');
  });

  it('prints one block per terminal', () => {
    const text = formatDetectionTrace(trace);
    expect(text).toContain('321 processes, 12 ms, 2 terminal(s)');
    expect(text).toContain('terminal-1 "zsh" shell pid 100, 2 descendant(s)');
    expect(text).toContain('match claude pid 101: claude --resume');
    expect(text).toContain('cwd: /r/app [process]');
    expect(text).toContain('terminal-2 "bash" shell pid unknown');
    expect(text).toContain('no agent matched');
    expect(text).toContain('cwd: (none) [none]');
  });

  it('masks secrets even in a trace that was not redacted upstream', () => {
    const leaky: DetectionTrace = {
      ...trace,
      terminals: [{ ...firstTerminal(), matches: [{ agentId: 'claude', pid: 1, args: 'claude --token abc123 sk-abcdefghijkl' }] }],
    };
    const text = formatDetectionTrace(leaky);
    expect(text).not.toContain('abc123');
    expect(text).not.toContain('sk-abcdefghijkl');
    expect(text).toContain('--token ***');
  });

  it('truncates very long command lines', () => {
    const long: DetectionTrace = {
      ...trace,
      terminals: [{ ...firstTerminal(), matches: [{ agentId: 'claude', pid: 1, args: 'x'.repeat(500) }] }],
    };
    expect(formatDetectionTrace(long).length).toBeLessThan(500);
  });
});
