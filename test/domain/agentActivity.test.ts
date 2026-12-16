import { describe, expect, it } from 'vitest';
import { ActivityTracker } from '../../src/domain/agentActivity';

describe('ActivityTracker', () => {
  it('has no verdict on the first observation', () => {
    expect(new ActivityTracker().observe(1, 10, 0)).toBeUndefined();
  });

  it('is working when CPU time grows and idle when it does not', () => {
    const t = new ActivityTracker();
    t.observe(1, 10, 0);
    expect(t.observe(1, 10.5, 2000)).toBe('working');
    expect(t.observe(1, 10.5, 4000)).toBe('idle');
  });

  it('treats a drop in CPU time (a child exited) as work', () => {
    const t = new ActivityTracker();
    t.observe(1, 10, 0);
    expect(t.observe(1, 4, 2000)).toBe('working');
  });

  it('keeps the previous verdict and baseline inside the minimum window', () => {
    const t = new ActivityTracker();
    t.observe(1, 10, 0);
    expect(t.observe(1, 11, 2000)).toBe('working');
    expect(t.observe(1, 11, 2300)).toBe('working');
    // Measured from 2000, not 2300, so the quiet 2 s since then counts in full.
    expect(t.observe(1, 11, 4000)).toBe('idle');
  });

  it('forgets pids that are gone', () => {
    const t = new ActivityTracker();
    t.observe(1, 10, 0);
    t.retain([]);
    expect(t.observe(1, 99, 2000)).toBeUndefined();
  });
});
