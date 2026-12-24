import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    log: [] as string[],
    created: [] as unknown[],
    // Per-command override: returns a promise to control timing or reject.
    handler: undefined as undefined | ((command: string) => Promise<unknown> | undefined),
    // Resolves when the shell is ready; a never-settling promise models a shell that never starts.
    processId: Promise.resolve(1234) as Promise<number | undefined>,
  };
  return state;
});

vi.mock('vscode', () => ({
  TerminalLocation: { Editor: 1, Panel: 2 },
  window: {
    createTerminal: (options: unknown) => {
      h.created.push(options);
      const name = (options as { name: string }).name;
      return {
        processId: h.processId,
        show: () => { h.log.push(`show:${name}`); },
      };
    },
  },
  commands: {
    executeCommand: async (command: string) => {
      h.log.push(command);
      const override = h.handler?.(command);
      if (override) return override;
      return undefined;
    },
  },
}));

const { VscodeTerminals } = await import('../../src/infrastructure/vscode/vscodeTerminals');

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('VscodeTerminals.open', () => {
  beforeEach(() => {
    h.log.length = 0;
    h.created.length = 0;
    h.handler = undefined;
    h.processId = Promise.resolve(1234);
  });

  it('waits for the shell to be ready before the panel commands', async () => {
    const ready = deferred();
    h.processId = ready.promise.then(() => 1234);
    const open = new VscodeTerminals().open({ name: 'slow', cwd: '/s', location: 'panel', maximizePanel: true });
    await tick();
    expect(h.log).toEqual([]);

    ready.resolve();
    await open;
    expect(h.log).toEqual(['workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:slow']);
  });

  it('does not wait for the shell when the panel is not maximized', async () => {
    h.processId = new Promise(() => undefined);
    await new VscodeTerminals().open({ name: 'plain', cwd: '/p', location: 'panel', maximizePanel: false });
    expect(h.log).toEqual(['show:plain']);
  });

  it('closes the panel, toggles it maximized, then shows the terminal', async () => {
    await new VscodeTerminals().open({ name: 'a', cwd: '/a', location: 'panel', maximizePanel: true });
    expect(h.log).toEqual(['workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:a']);
    expect(h.created).toEqual([expect.objectContaining({ name: 'a', cwd: '/a', location: 2 })]);
  });

  it('runs no panel commands when maximizePanel is false', async () => {
    await new VscodeTerminals().open({ name: 'b', cwd: '/b', location: 'panel', maximizePanel: false });
    expect(h.log).toEqual(['show:b']);
  });

  it('runs no panel commands for the editor', async () => {
    await new VscodeTerminals().open({ name: 'c', cwd: '/c', location: 'editor', maximizePanel: true });
    expect(h.log).toEqual(['show:c']);
    expect(h.created).toEqual([expect.objectContaining({ location: 1 })]);
  });

  it('does not interleave two concurrent opens', async () => {
    const terminals = new VscodeTerminals();
    const gate = deferred();
    h.handler = (command) => (command === 'workbench.action.closePanel' && h.log.length === 1 ? gate.promise : undefined);

    const first = terminals.open({ name: 'first', cwd: '/1', location: 'panel', maximizePanel: true });
    const second = terminals.open({ name: 'second', cwd: '/2', location: 'panel', maximizePanel: true });
    await tick();
    // The first sequence is stuck on closePanel; the second must not have started.
    expect(h.log).toEqual(['workbench.action.closePanel']);

    gate.resolve();
    await Promise.all([first, second]);
    expect(h.log).toEqual([
      'workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:first',
      'workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:second',
    ]);
  });

  it('still shows the terminal when a command rejects, rejects that call, and later opens still work', async () => {
    const terminals = new VscodeTerminals();
    h.handler = (command) => (command === 'workbench.action.toggleMaximizedPanel' ? Promise.reject(new Error('boom')) : undefined);

    await expect(terminals.open({ name: 'bad', cwd: '/bad', location: 'panel', maximizePanel: true })).rejects.toThrow('boom');
    expect(h.log).toEqual(['workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:bad']);

    h.handler = undefined;
    h.log.length = 0;
    await terminals.open({ name: 'good', cwd: '/good', location: 'panel', maximizePanel: true });
    expect(h.log).toEqual(['workbench.action.closePanel', 'workbench.action.toggleMaximizedPanel', 'show:good']);
  });
});
