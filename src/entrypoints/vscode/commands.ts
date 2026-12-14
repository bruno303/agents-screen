import * as vscode from 'vscode';
import { NotAGitRepositoryError } from '../../application/errors';
import type { Logger } from '../../application/ports';
import type { AddProject } from '../../application/useCases/addProject';
import type { FocusAgentTerminal } from '../../application/useCases/focusAgentTerminal';
import type { OpenWorktreeTerminal } from '../../application/useCases/openWorktreeTerminal';
import type { RemoveProject } from '../../application/useCases/removeProject';
import type { TreeNode } from './treeNodes';

export interface CommandDeps {
  addProject: AddProject;
  removeProject: RemoveProject;
  openTerminal: OpenWorktreeTerminal;
  focusAgentTerminal: FocusAgentTerminal;
  refresh: () => Promise<void>;
  refreshAgents: () => Promise<void>;
  // Builds the whole diagnostics report; the command only prints and reveals it.
  diagnostics: () => Promise<string>;
  output: { appendLine(line: string): void; show(preserveFocus?: boolean): void };
  logger: Logger;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function pathOf(node: TreeNode | undefined): string | undefined {
  if (node?.kind === 'project') return node.project.project.path;
  if (node?.kind === 'worktree') return node.worktree.worktree.path;
  return undefined;
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const { logger } = deps;

  // Wraps every handler so a failure is shown and logged, never thrown into VS Code.
  const guarded = <A extends unknown[]>(fn: (...args: A) => Promise<void> | void) =>
    async (...args: A): Promise<void> => {
      try {
        await fn(...args);
      } catch (e) {
        logger.error(`Command failed: ${errorText(e)}`);
        void vscode.window.showErrorMessage(`Worktree Agents: ${errorText(e)}`);
      }
    };

  // Palette invocations carry no node; say so instead of failing silently.
  const withPath = (action: (path: string, node: TreeNode) => Promise<void> | void) =>
    guarded(async (node?: TreeNode) => {
      const path = pathOf(node);
      if (!node || !path) {
        void vscode.window.showInformationMessage('Select a project or worktree in the Worktree Agents view.');
        return;
      }
      await action(path, node);
    });

  return [
    vscode.commands.registerCommand('worktreeAgents.addProject', guarded(async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: true,
        openLabel: 'Add Project',
      });
      if (!picked || picked.length === 0) return;

      const added: string[] = [];
      const already: string[] = [];
      const rejected: string[] = [];
      for (const uri of picked) {
        try {
          const result = await deps.addProject.execute(uri.fsPath);
          (result.added ? added : already).push(result.projectPath);
        } catch (e) {
          if (e instanceof NotAGitRepositoryError) {
            rejected.push(`${uri.fsPath} is not a git repository`);
          } else {
            logger.error(`Adding ${uri.fsPath} failed: ${errorText(e)}`);
            rejected.push(`${uri.fsPath}: ${errorText(e)}`);
          }
        }
      }
      await deps.refresh();

      const summary = [
        added.length > 0 ? `Added ${added.length} project(s).` : '',
        already.length > 0 ? `${already.length} already in the list.` : '',
        ...rejected,
      ].filter((s) => s !== '').join(' ');
      if (rejected.length > 0) void vscode.window.showWarningMessage(summary);
      else void vscode.window.showInformationMessage(summary);
    })),

    vscode.commands.registerCommand('worktreeAgents.removeProject', guarded(async (node?: TreeNode) => {
      if (node?.kind !== 'project') {
        void vscode.window.showInformationMessage('Select a project in the Worktree Agents view.');
        return;
      }
      if (node.project.project.source === 'workspace') {
        void vscode.window.showInformationMessage('This project comes from the workspace folders; close the folder to remove it.');
        return;
      }
      await deps.removeProject.execute(node.project.project.path);
      await deps.refresh();
    })),

    vscode.commands.registerCommand('worktreeAgents.refresh', guarded(() => deps.refresh())),

    vscode.commands.registerCommand('worktreeAgents.focusTerminal', guarded(async (terminalId?: string) => {
      if (typeof terminalId === 'string' && deps.focusAgentTerminal.execute(terminalId)) return;
      void vscode.window.showInformationMessage('That terminal is no longer open.');
      await deps.refreshAgents();
    })),

    vscode.commands.registerCommand('worktreeAgents.diagnostics', guarded(async () => {
      deps.output.appendLine(await deps.diagnostics());
      deps.output.show(true);
    })),

    vscode.commands.registerCommand('worktreeAgents.openTerminal', guarded((node?: TreeNode) => {
      if (node?.kind === 'project') {
        const primary = node.project.worktrees[0]?.worktree;
        if (!primary) {
          void vscode.window.showInformationMessage('This project has no worktree to open a terminal in.');
          return;
        }
        deps.openTerminal.execute({ project: node.project.project, worktree: primary });
      } else if (node?.kind === 'worktree') {
        deps.openTerminal.execute({ project: node.project.project, worktree: node.worktree.worktree });
      } else {
        void vscode.window.showInformationMessage('Select a project or worktree in the Worktree Agents view.');
      }
    })),

    vscode.commands.registerCommand('worktreeAgents.openInNewWindow', withPath(async (path) => {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path), { forceNewWindow: true });
    })),

    vscode.commands.registerCommand('worktreeAgents.copyPath', withPath(async (path) => {
      await vscode.env.clipboard.writeText(path);
    })),

    vscode.commands.registerCommand('worktreeAgents.revealInOS', withPath(async (path) => {
      await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(path));
    })),
  ];
}
