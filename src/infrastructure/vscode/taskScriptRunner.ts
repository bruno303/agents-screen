import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { ScriptRun, ScriptRunner } from '../../application/ports';
import { scriptFile } from '../../domain/scriptConfig';

// A Task is built in memory and run directly: there is no tasks.json, in the project or anywhere else.
// It gives a visible terminal and, unlike Terminal.sendText, an exit code to wait for.
export class TaskScriptRunner implements ScriptRunner {
  private counter = 0;

  async run(request: Parameters<ScriptRunner['run']>[0]): Promise<ScriptRun> {
    // The commands go through a file because task arguments are quoted and have ${...} substituted by VS Code.
    const dir = await mkdtemp(join(tmpdir(), 'worktree-agents-'));
    try {
      const file = join(dir, 'script.sh');
      await writeFile(file, scriptFile(request), { mode: 0o600 });
      return await this.runTask(request.title, file, request.cwd);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async runTask(title: string, file: string, cwd: string): Promise<ScriptRun> {
    // Matching on our own id (not on the TaskExecution) means no event can slip by before executeTask resolves.
    const id = `${Date.now()}-${++this.counter}`;
    const ours = (execution: vscode.TaskExecution): boolean => (execution.task.definition as { id?: unknown }).id === id;

    // Without an explicit cwd VS Code fills ${workspaceFolder}, which fails to resolve when no folder is open.
    // In an empty window VS Code also refuses a terminal cwd outside the user home; the script cd's to the real cwd itself.
    const processCwd = vscode.workspace.workspaceFolders?.length ? cwd : homedir();
    const task = new vscode.Task({ type: 'worktreeAgents', id }, vscode.TaskScope.Global, title, 'Worktree Agents', new vscode.ProcessExecution('/bin/sh', [file], { cwd: processCwd }));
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
