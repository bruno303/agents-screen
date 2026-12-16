import { describe, expect, it } from 'vitest';
import { parseProcStatCpu } from '../../src/infrastructure/process/procCpuTime';
import { parsePsCpuTime, parsePsCpuTimes } from '../../src/infrastructure/process/psCpuTime';

describe('parseProcStatCpu', () => {
  it('sums utime and stime in seconds', () => {
    const stat = '42 (claude) S 1 42 42 0 -1 4194560 100 0 0 0 150 50 0 0 20 0 1 0 100 1000 100 18446744073709551615';
    expect(parseProcStatCpu(stat)).toBe(2);
  });

  it('survives spaces and parentheses in the command name', () => {
    const stat = '42 (a) b (c)) S 1 42 42 0 -1 0 0 0 0 0 300 100 0 0 20 0 1 0 100 1000 100 0';
    expect(parseProcStatCpu(stat)).toBe(4);
  });

  it('returns undefined for garbage', () => {
    expect(parseProcStatCpu('nonsense')).toBeUndefined();
  });
});

describe('ps cputime', () => {
  it('parses Linux and macOS formats', () => {
    expect(parsePsCpuTime('00:00:07')).toBe(7);
    expect(parsePsCpuTime('01:02:03')).toBe(3723);
    expect(parsePsCpuTime('2-00:00:01')).toBe(172801);
    expect(parsePsCpuTime('1:02.50')).toBe(62.5);
    expect(parsePsCpuTime('claude')).toBeUndefined();
  });

  it('maps pids and skips lines that are not pid + time', () => {
    const out = ['  10 0:01.25', ' 11 1:00:00', '12 claude --resume', ''].join('\n');
    expect(parsePsCpuTimes(out)).toEqual(new Map([[10, 1.25], [11, 3600]]));
  });
});
