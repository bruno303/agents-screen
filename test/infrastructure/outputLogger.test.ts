import type * as vscode from 'vscode';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutputLogger } from '../../src/infrastructure/vscode/outputLogger';

function fakeChannel(): { channel: vscode.OutputChannel; lines: string[] } {
  const lines: string[] = [];
  const channel = {
    appendLine: (line: string) => { lines.push(line); },
  } as unknown as vscode.OutputChannel;
  return { channel, lines };
}

describe('OutputLogger', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes info, warn and error lines with ISO timestamp and level', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-02T03:04:05.678Z'));
    const { channel, lines } = fakeChannel();
    const logger = new OutputLogger(channel);

    logger.info('started');
    logger.warn('careful');
    logger.error('broke');

    expect(lines).toEqual([
      '2026-01-02T03:04:05.678Z [INFO] started',
      '2026-01-02T03:04:05.678Z [WARN] careful',
      '2026-01-02T03:04:05.678Z [ERROR] broke',
    ]);
  });
});
