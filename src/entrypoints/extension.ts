import * as vscode from 'vscode';

const VIEW_ID = 'worktreeAgents.projects';

// Empty until T5 wires the real model; the view must exist so activation is
// observable and the container is not blank.
class EmptyProjectsProvider implements vscode.TreeDataProvider<never> {
  getTreeItem(element: never): vscode.TreeItem {
    return element;
  }

  getChildren(): never[] {
    return [];
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Worktree Agents');
  const view = vscode.window.createTreeView(VIEW_ID, {
    treeDataProvider: new EmptyProjectsProvider(),
  });
  context.subscriptions.push(output, view);

  if (process.platform !== 'linux' && process.platform !== 'darwin') {
    void vscode.commands.executeCommand('setContext', 'worktreeAgents.unsupportedPlatform', true);
  }

  output.appendLine(`Worktree Agents activated on ${process.platform}.`);
}

export function deactivate(): void {}
