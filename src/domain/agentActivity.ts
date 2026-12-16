export type AgentActivity = 'working' | 'idle';

// Below this the agent is only repainting its prompt; streaming a reply or
// running tools costs far more.
const WORKING_CPU_RATIO = 0.03;
// Refreshes triggered by terminal events can land close together; a window
// this short would be mostly noise, so the previous verdict stands.
const MIN_WINDOW_MS = 1000;

interface Sample {
  cpuSeconds: number;
  at: number;
  activity?: AgentActivity;
}

// There is no API to ask a coding agent whether it is busy, so activity is
// inferred from how much CPU the agent and its children burned since the last
// observation. The first observation of a pid has no baseline and yields undefined.
export class ActivityTracker {
  private readonly samples = new Map<number, Sample>();

  observe(pid: number, cpuSeconds: number, at: number): AgentActivity | undefined {
    const prev = this.samples.get(pid);
    if (!prev) {
      this.samples.set(pid, { cpuSeconds, at });
      return undefined;
    }
    const elapsedMs = at - prev.at;
    if (elapsedMs < MIN_WINDOW_MS) return prev.activity;
    const delta = cpuSeconds - prev.cpuSeconds;
    // A drop means a child process exited, which only happens after it ran.
    const activity: AgentActivity = delta < 0 || delta / (elapsedMs / 1000) >= WORKING_CPU_RATIO ? 'working' : 'idle';
    this.samples.set(pid, { cpuSeconds, at, activity });
    return activity;
  }

  // Forgets pids that are gone so a reused pid does not inherit a stale baseline.
  retain(pids: Iterable<number>): void {
    const keep = new Set(pids);
    for (const pid of this.samples.keys()) if (!keep.has(pid)) this.samples.delete(pid);
  }
}
