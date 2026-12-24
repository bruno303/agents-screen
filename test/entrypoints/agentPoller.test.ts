import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings, TerminalGateway } from '../../src/application/ports';
import type { SidebarService } from '../../src/application/sidebarService';
import { AgentPoller } from '../../src/entrypoints/vscode/agentPoller';
import { FakeSettings, FakeTerminalGateway } from '../helpers/fakes';
import { VSCODE_EVENTS, setWindowFocused, vscodeStub } from '../helpers/vscodeState';

function makeService() {
  const refreshAgents = vi.fn(async () => {});
  return { service: { refreshAgents } as unknown as SidebarService, refreshAgents };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function setup(pollMs = 3000, terminalCount = 1) {
  const { service, refreshAgents } = makeService();
  const terminals = new FakeTerminalGateway(Array.from({ length: terminalCount }, (_, i) => ({ id: `t${i}`, name: `t${i}` })));
  const settings = new FakeSettings();
  settings.pollMs = pollMs;
  const poller = new AgentPoller(service, terminals as unknown as TerminalGateway, settings as unknown as Settings);
  return { poller, refreshAgents, terminals, settings };
}

describe('AgentPoller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces the initial refreshAgents by 250 ms', async () => {
    const { poller, refreshAgents } = setup();
    await vi.advanceTimersByTimeAsync(249);
    expect(refreshAgents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('coalesces terminal change events within the debounce window', async () => {
    const { poller, refreshAgents, terminals } = setup();
    await vi.advanceTimersByTimeAsync(250);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    refreshAgents.mockClear();

    terminals.fire();
    await vi.advanceTimersByTimeAsync(100);
    terminals.fire();
    await vi.advanceTimersByTimeAsync(100);
    terminals.fire();
    await vi.advanceTimersByTimeAsync(249);
    expect(refreshAgents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('requests only when the window gains focus and ignores blur', async () => {
    const { poller, refreshAgents } = setup();
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    setWindowFocused(false);
    await vi.advanceTimersByTimeAsync(250);
    expect(refreshAgents).not.toHaveBeenCalled();

    setWindowFocused(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('reschedules the poll timer with the new interval on settings change', async () => {
    const { poller, refreshAgents, settings } = setup(5000, 1);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    settings.pollMs = 800;
    settings.fire();
    await vi.advanceTimersByTimeAsync(799);
    expect(refreshAgents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('ignores settings changes while a tick is running and schedules the next tick with the new interval', async () => {
    const { poller, refreshAgents, settings } = setup(500, 1);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    const gate = deferred();
    refreshAgents.mockImplementationOnce(async () => {
      await gate.promise;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(refreshAgents).toHaveBeenCalledTimes(1);

    settings.pollMs = 1200;
    settings.fire();
    await vi.advanceTimersByTimeAsync(1200);
    expect(refreshAgents).toHaveBeenCalledTimes(1);

    gate.resolve();
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(1199);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshAgents).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it('skips polling when unfocused or when there are no terminals, and reschedules after each tick', async () => {
    const { poller, refreshAgents, settings, terminals } = setup(1000, 0);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    // No terminals: tick skips refresh but still reschedules.
    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshAgents).not.toHaveBeenCalled();

    // Terminal exists but window is unfocused: still skipped.
    terminals.terminals.push({ id: 't9', name: 't9' });
    setWindowFocused(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshAgents).not.toHaveBeenCalled();
    expect(settings.pollMs).toBe(1000);
    expect(vscodeStub().windowState.focused).toBe(false);

    // Focusing triggers a debounced request; after that the next poll runs.
    setWindowFocused(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    refreshAgents.mockClear();

    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('polls when focused and terminals exist', async () => {
    const { poller, refreshAgents } = setup(1000, 2);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
    poller.dispose();
  });

  it('dispose clears pending timers and subscriptions and blocks future work', async () => {
    const { poller, refreshAgents, terminals, settings } = setup(1000, 1);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    terminals.fire();
    poller.dispose();

    terminals.fire();
    settings.fire();
    setWindowFocused(false);
    setWindowFocused(true);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(refreshAgents).not.toHaveBeenCalled();
    expect(vscodeStub().listenerCount(VSCODE_EVENTS.windowState)).toBe(0);
  });

  it('does not reschedule when disposed during a running tick', async () => {
    const { poller, refreshAgents } = setup(500, 1);
    await vi.advanceTimersByTimeAsync(250);
    refreshAgents.mockClear();

    const gate = deferred();
    refreshAgents.mockImplementationOnce(async () => {
      await gate.promise;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(refreshAgents).toHaveBeenCalledTimes(1);

    poller.dispose();
    gate.resolve();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(5000);
    expect(refreshAgents).toHaveBeenCalledTimes(1);
  });
});
