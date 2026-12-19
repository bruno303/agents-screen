import * as vscode from 'vscode';
import type { ScriptRun, ScriptRunner } from '../../application/ports';
import { scriptBody } from '../../domain/scriptConfig';

// A Task is built in memory and run directly: there is no tasks.json, in the project or anywhere else.
// It gives a visible terminal and, unlike Terminal.sendText, an exit code to wait for.
export class TaskScriptRunner implements ScriptRunner {
  private counter = 0;

  async run(request: Parameters<ScriptRunner['run']>[0]): Promise<ScriptRun> {
    // Matching on our own id (not on the TaskExecution) means no event can slip by before executeTask resolves.
    const id = `${Date.now()}-${++this.counter}`;
    const ours = (execution: vscode.TaskExecution): boolean => (execution.task.definition as { id?: unknown }).id === id;

    const task = new vscode.Task(
      { type: 'worktreeAgents', id },
      vscode.TaskScope.Global,
      request.title,
      'Worktree Agents',
      new vscode.ShellExecution('/bin/sh', ['-c', { value: scriptBody(request.commands), quoting: vscode.ShellQuoting.Strong }], {
        cwd: request.cwd,
        env: request.env,
      }),
    );
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Always,
      focus: false,
      panel: vscode.TaskPanelKind.New,
      clear: false,
      showReuseMessage: false,
    };

    const subscriptions: vscode.Disposable[] = [];
    try {
      const ended = new Promise<ScriptRun>((resolve) => {
        subscriptions.push(
          vscode.tasks.onDidEndTaskProcess((e) => { if (ours(e.execution)) resolve({ exitCode: e.exitCode }); }),
          // Fires after the process event; only a task that was stopped before it ran reaches this first.
          vscode.tasks.onDidEndTask((e) => { if (ours(e.execution)) resolve({ exitCode: undefined }); }),
        );
      });
      await vscode.tasks.executeTask(task);
      return await ended;
    } finally {
      for (const subscription of subscriptions) subscription.dispose();
    }
  }
}
