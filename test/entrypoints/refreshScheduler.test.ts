import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SidebarService } from '../../src/application/sidebarService';
import { RefreshScheduler } from '../../src/entrypoints/vscode/refreshScheduler';
import { fireVscodeEvent, setWindowFocused, VSCODE_EVENTS, vscodeStub } from '../helpers/vscodeState';

class FakeService {
  projects = true;
  refreshWorktrees = vi.fn(async () => {});
  hasProjects = vi.fn(() => this.projects);
}

function makeView(visible = true) {
  const listeners = new Set<(event: { visible: boolean }) => void>();
  const view = {
    visible,
    onDidChangeVisibility(listener: (event: { visible: boolean }) => unknown) {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
    fire(visible: boolean): void {
      view.visible = visible;
      for (const listener of [...listeners]) listener({ visible });
    },
    listenerCount(): number {
      return listeners.size;
    },
  };
  return view;
}

function setup(visible = true) {
  const service = new FakeService();
  const view = makeView(visible);
  const scheduler = new RefreshScheduler(service as unknown as SidebarService, view);
  return { service, view, scheduler };
}

describe('RefreshScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules the initial refresh after a 300 ms debounce', async () => {
    const { service, scheduler } = setup();
    await vi.advanceTimersByTimeAsync(299);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('coalesces repeated requests into one debounced refresh', async () => {
    const { service, view, scheduler } = setup();
    await vi.advanceTimersByTimeAsync(300);
    service.refreshWorktrees.mockClear();

    scheduler.request();
    await vi.advanceTimersByTimeAsync(100);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(100);
    view.fire(true);
    await vi.advanceTimersByTimeAsync(299);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('requests only on visibility changes to visible', async () => {
    const { service, view, scheduler } = setup(false);
    await vi.advanceTimersByTimeAsync(300);
    service.refreshWorktrees.mockClear();

    view.fire(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();

    view.fire(true);
    await vi.advanceTimersByTimeAsync(299);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('requests only when the window gains focus', async () => {
    const { service, scheduler } = setup();
    await vi.advanceTimersByTimeAsync(300);
    service.refreshWorktrees.mockClear();

    setWindowFocused(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();

    setWindowFocused(true);
    await vi.advanceTimersByTimeAsync(299);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('requests when workspace folders change', async () => {
    const { service, scheduler } = setup();
    await vi.advanceTimersByTimeAsync(300);
    service.refreshWorktrees.mockClear();

    fireVscodeEvent(VSCODE_EVENTS.workspaceFolders, { added: [], removed: [] });
    await vi.advanceTimersByTimeAsync(299);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('periodic interval refreshes only when the view is visible and the window focused', async () => {
    const { service, view, scheduler } = setup(true);
    await vi.advanceTimersByTimeAsync(300);
    service.refreshWorktrees.mockClear();

    const combos: { visible: boolean; focused: boolean }[] = [
      { visible: false, focused: false },
      { visible: false, focused: true },
      { visible: true, focused: false },
      { visible: true, focused: true },
    ];
    for (const combo of combos) {
      view.visible = combo.visible;
      vscodeStub().windowState.focused = combo.focused;
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.advanceTimersByTimeAsync(300);
      const expected = combo.visible && combo.focused ? 1 : 0;
      expect(service.refreshWorktrees).toHaveBeenCalledTimes(expected);
      service.refreshWorktrees.mockClear();
    }
    scheduler.dispose();
  });

  it('runNow bypasses the debounce and sets the hasProjects context', async () => {
    const { service, scheduler } = setup();
    service.projects = true;
    await scheduler.runNow();
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    expect(vscodeStub().contexts['worktreeAgents.hasProjects']).toBe(true);
    expect(vscodeStub().executed.at(-1)).toEqual({
      id: 'setContext',
      args: ['worktreeAgents.hasProjects', true],
    });

    service.projects = false;
    await scheduler.runNow();
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(2);
    expect(vscodeStub().contexts['worktreeAgents.hasProjects']).toBe(false);
    expect(vscodeStub().executed.at(-1)).toEqual({
      id: 'setContext',
      args: ['worktreeAgents.hasProjects', false],
    });
    scheduler.dispose();
  });

  it('dispose clears a pending timeout and interval and disposes subscriptions', async () => {
    const { service, view, scheduler } = setup();
    scheduler.dispose();

    view.fire(true);
    fireVscodeEvent(VSCODE_EVENTS.workspaceFolders, { added: [], removed: [] });
    setWindowFocused(false);
    setWindowFocused(true);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(service.refreshWorktrees).not.toHaveBeenCalled();
    expect(view.listenerCount()).toBe(0);
    expect(vscodeStub().listenerCount(VSCODE_EVENTS.windowState)).toBe(0);
    expect(vscodeStub().listenerCount(VSCODE_EVENTS.workspaceFolders)).toBe(0);
  });

  it('dispose clears the interval when no debounce timer is pending', async () => {
    const { service, scheduler } = setup();
    await vi.advanceTimersByTimeAsync(300);
    expect(service.refreshWorktrees).toHaveBeenCalledTimes(1);
    service.refreshWorktrees.mockClear();

    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.refreshWorktrees).not.toHaveBeenCalled();
  });
});
