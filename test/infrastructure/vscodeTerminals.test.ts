import { describe, expect, it } from 'vitest';
import { VscodeTerminals } from '../../src/infrastructure/vscode/vscodeTerminals';
import { vscodeStub } from '../helpers/vscodeState';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('VscodeTerminals.open', () => {
  it('waits for the shell to be ready before the panel commands', async () => {
    const stub = vscodeStub();
    const ready = deferred();
    stub.terminalProcessId = ready.promise.then(() => 1234);
    const open = new VscodeTerminals().open({ name: 'slow', cwd: '/s', location: 'panel', maximizePanel: true });
    await tick();
    expect(stub.actions).toEqual([]);

    ready.resolve();
    await open;
    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:slow',
    ]);
  });

  it('does not wait for the shell when the panel is not maximized', async () => {
    const stub = vscodeStub();
    stub.terminalProcessId = new Promise(() => undefined);
    await new VscodeTerminals().open({ name: 'plain', cwd: '/p', location: 'panel', maximizePanel: false });
    expect(stub.actions).toEqual(['show:plain']);
  });

  it('closes the panel, toggles it maximized, then shows the terminal', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'a', cwd: '/a', location: 'panel', maximizePanel: true });
    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:a',
    ]);
    expect(stub.createdTerminals).toHaveLength(1);
    expect(stub.createdTerminals[0]?.creationOptions).toEqual(expect.objectContaining({ name: 'a', cwd: '/a', location: 1 }));
  });

  it('runs no panel commands when maximizePanel is false', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'b', cwd: '/b', location: 'panel', maximizePanel: false });
    expect(stub.actions).toEqual(['show:b']);
  });

  it('runs no panel commands for the editor', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'c', cwd: '/c', location: 'editor', maximizePanel: true });
    expect(stub.actions).toEqual(['show:c']);
    expect(stub.createdTerminals).toHaveLength(1);
    expect(stub.createdTerminals[0]?.creationOptions).toEqual(expect.objectContaining({ location: 2 }));
  });

  it('does not interleave two concurrent opens', async () => {
    const stub = vscodeStub();
    const terminals = new VscodeTerminals();
    const gate = deferred();
    stub.commandHook = (command) =>
      command === 'workbench.action.closePanel' && stub.actions.length === 1 ? gate.promise : undefined;

    const first = terminals.open({ name: 'first', cwd: '/1', location: 'panel', maximizePanel: true });
    const second = terminals.open({ name: 'second', cwd: '/2', location: 'panel', maximizePanel: true });
    await tick();
    // The first sequence is stuck on closePanel; the second must not have started.
    expect(stub.actions).toEqual(['command:workbench.action.closePanel']);

    gate.resolve();
    await Promise.all([first, second]);
    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel', 'command:workbench.action.toggleMaximizedPanel', 'show:first',
      'command:workbench.action.closePanel', 'command:workbench.action.toggleMaximizedPanel', 'show:second',
    ]);
  });

  it('still shows the terminal when a command rejects, rejects that call, and later opens still work', async () => {
    const stub = vscodeStub();
    const terminals = new VscodeTerminals();
    stub.commandHook = (command) =>
      command === 'workbench.action.toggleMaximizedPanel' ? Promise.reject(new Error('boom')) : undefined;

    await expect(terminals.open({ name: 'bad', cwd: '/bad', location: 'panel', maximizePanel: true })).rejects.toThrow('boom');
    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:bad',
    ]);

    stub.commandHook = undefined;
    stub.actions.length = 0;
    await terminals.open({ name: 'good', cwd: '/good', location: 'panel', maximizePanel: true });
    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:good',
    ]);
  });
});

describe('VscodeTerminals.open with a command', () => {
  it('sends the command for execution after showing the terminal', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'agent', cwd: '/a', location: 'panel', maximizePanel: false, command: 'claude' });

    expect(stub.actions).toEqual(['show:agent', 'sendText:claude']);
    expect(stub.createdTerminals[0]?.sendTextCalls).toEqual([{ text: 'claude', execute: true }]);
  });

  it('sends the command after the full maximize sequence', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'max', cwd: '/m', location: 'panel', maximizePanel: true, command: 'opencode' });

    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:max',
      'sendText:opencode',
    ]);
  });

  it('does not send anything when no command is given', async () => {
    const stub = vscodeStub();
    await new VscodeTerminals().open({ name: 'plain', cwd: '/p', location: 'panel', maximizePanel: false });

    expect(stub.actions).toEqual(['show:plain']);
    expect(stub.createdTerminals[0]?.sendTextCalls).toEqual([]);
  });

  it('does not send the command when a panel command rejects the open', async () => {
    const stub = vscodeStub();
    const terminals = new VscodeTerminals();
    stub.commandHook = (command) =>
      command === 'workbench.action.toggleMaximizedPanel' ? Promise.reject(new Error('boom')) : undefined;

    await expect(terminals.open({ name: 'bad', cwd: '/bad', location: 'panel', maximizePanel: true, command: 'claude' }))
      .rejects.toThrow('boom');

    expect(stub.actions).toEqual([
      'command:workbench.action.closePanel',
      'command:workbench.action.toggleMaximizedPanel',
      'show:bad',
    ]);
    expect(stub.createdTerminals[0]?.sendTextCalls).toEqual([]);
  });
});
