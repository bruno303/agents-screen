import * as vscode from 'vscode';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptFile } from '../../src/domain/scriptConfig';
import { TaskScriptRunner } from '../../src/infrastructure/vscode/taskScriptRunner';
import {
  VSCODE_EVENTS,
  fireTaskEnd,
  fireTaskEndProcess,
  vscodeStub,
  type StubTask,
  type StubTaskExecution,
} from '../helpers/vscodeState';

const request = {
  title: 'Setup worktree',
  cwd: "/tmp/my repo/it's here",
  env: { WORKTREE_PATH: "/tmp/my repo/it's here", BRANCH: 'feature/task-3' },
  commands: ['npm ci', 'echo "ready"'],
};

function taskListenerCounts(): { endTaskProcess: number; endTask: number } {
  const stub = vscodeStub();
  return {
    endTaskProcess: stub.listenerCount(VSCODE_EVENTS.endTaskProcess),
    endTask: stub.listenerCount(VSCODE_EVENTS.endTask),
  };
}

function executionStarted(): { promise: Promise<StubTaskExecution>; resolve: (execution: StubTaskExecution) => void } {
  let resolve!: (execution: StubTaskExecution) => void;
  const promise = new Promise<StubTaskExecution>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function scriptPathOf(task: StubTask): string {
  const scriptPath = task.execution.args[0];
  if (scriptPath === undefined) throw new Error('expected the task to have a script path argument');
  return scriptPath;
}

describe('TaskScriptRunner', () => {
  it('writes the script to a private temp file and creates the task', async () => {
    const stub = vscodeStub();
    const started = executionStarted();
    stub.executeTaskHook = (_task, execution) => {
      started.resolve(execution);
    };

    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
    const run = new TaskScriptRunner().run(request);
    const execution = await started.promise;
    const task = stub.tasks[0];
    if (task === undefined) throw new Error('expected a task to be created');
    const scriptPath = scriptPathOf(task);

    expect(basename(scriptPath)).toBe('script.sh');
    expect(basename(dirname(scriptPath)).startsWith('worktree-agents-')).toBe(true);
    expect(dirname(dirname(scriptPath))).toBe(tmpdir());
    expect(await readFile(scriptPath, 'utf8')).toBe(scriptFile(request));
    expect((await stat(scriptPath)).mode & 0o777).toBe(0o600);
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 1, endTask: 1 });

    const anyString: unknown = expect.any(String);
    expect(task.definition).toEqual({ type: 'worktreeAgents', id: anyString });
    expect(task.scope).toBe(vscode.TaskScope.Global);
    expect(task.name).toBe(request.title);
    expect(task.source).toBe('Worktree Agents');
    expect(task.execution).toEqual({
      process: '/bin/sh',
      args: [scriptPath],
      options: { cwd: homedir() },
    });
    expect(task.presentationOptions).toEqual({
      reveal: vscode.TaskRevealKind.Always,
      focus: false,
      panel: vscode.TaskPanelKind.New,
      clear: false,
      showReuseMessage: false,
    });

    fireTaskEndProcess(execution, 0);
    expect(await run).toEqual({ exitCode: 0 });
    expect(existsSync(scriptPath)).toBe(false);
    expect(existsSync(dirname(scriptPath))).toBe(false);
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
  });

  it('gives each run a unique task definition id', async () => {
    const ids: unknown[] = [];
    vscodeStub().executeTaskHook = (task, execution) => {
      ids.push(task.definition.id);
      fireTaskEndProcess(execution, 0);
    };

    const runner = new TaskScriptRunner();
    await runner.run(request);
    await runner.run(request);

    expect(ids).toHaveLength(2);
    expect(typeof ids[0]).toBe('string');
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('resolves from an event emitted inside executeTask before it resolves', async () => {
    let scriptPath = '';
    vscodeStub().executeTaskHook = (task, execution) => {
      scriptPath = scriptPathOf(task);
      expect(taskListenerCounts()).toEqual({ endTaskProcess: 1, endTask: 1 });
      fireTaskEndProcess(execution, 17);
    };

    expect(await new TaskScriptRunner().run(request)).toEqual({ exitCode: 17 });
    expect(existsSync(scriptPath)).toBe(false);
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
  });

  it('ignores task events for other task ids and resolves with the matching exit code', async () => {
    const started = executionStarted();
    vscodeStub().executeTaskHook = (_task, execution) => {
      started.resolve(execution);
    };

    const run = new TaskScriptRunner().run(request);
    const execution = await started.promise;
    const otherTask: StubTask = {
      ...execution.task,
      definition: { type: 'worktreeAgents', id: `${String(execution.task.definition.id)}-other` },
    };
    fireTaskEndProcess({ task: otherTask }, 99);
    fireTaskEnd({ task: otherTask });
    fireTaskEndProcess(execution, 7);

    expect(await run).toEqual({ exitCode: 7 });
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
  });

  it('resolves with an undefined exit code when the task ends without a process end event', async () => {
    const started = executionStarted();
    vscodeStub().executeTaskHook = (_task, execution) => {
      started.resolve(execution);
    };

    const run = new TaskScriptRunner().run(request);
    const execution = await started.promise;
    const scriptPath = scriptPathOf(execution.task);
    fireTaskEnd(execution);

    expect(await run).toEqual({ exitCode: undefined });
    expect(existsSync(scriptPath)).toBe(false);
    expect(existsSync(dirname(scriptPath))).toBe(false);
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
  });

  it('propagates executeTask rejection, removes the script and disposes listeners', async () => {
    const failure = new Error('executeTask failed');
    let scriptPath = '';
    let content = '';
    vscodeStub().executeTaskHook = async (task) => {
      scriptPath = scriptPathOf(task);
      content = await readFile(scriptPath, 'utf8');
      expect(taskListenerCounts()).toEqual({ endTaskProcess: 1, endTask: 1 });
      throw failure;
    };

    await expect(new TaskScriptRunner().run(request)).rejects.toBe(failure);

    expect(content).toBe(scriptFile(request));
    expect(existsSync(scriptPath)).toBe(false);
    expect(existsSync(dirname(scriptPath))).toBe(false);
    expect(taskListenerCounts()).toEqual({ endTaskProcess: 0, endTask: 0 });
  });
});
