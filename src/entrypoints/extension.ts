import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { SidebarService } from '../application/sidebarService';
import { AddProject } from '../application/useCases/addProject';
import { OpenWorktreeTerminal } from '../application/useCases/openWorktreeTerminal';
import { RemoveProject } from '../application/useCases/removeProject';
import type { SidebarModel } from '../domain/sidebarModel';
import { NodePathResolver } from '../infrastructure/fs/nodePathResolver';
import { GitCliGateway } from '../infrastructure/git/gitCli';
import { vscodeGitPath } from '../infrastructure/vscode/gitExtension';
import { GlobalStateProjectStore } from '../infrastructure/vscode/globalStateProjectStore';
import { OutputLogger } from '../infrastructure/vscode/outputLogger';
import { VscodeSettings } from '../infrastructure/vscode/vscodeSettings';
import { VscodeTerminals } from '../infrastructure/vscode/vscodeTerminals';
import { WorkspaceFolders } from '../infrastructure/vscode/workspaceFolders';
import { registerCommands } from './vscode/commands';
import { ProjectsTreeProvider } from './vscode/projectsTreeProvider';
import { RefreshScheduler } from './vscode/refreshScheduler';
import { buildTree, childrenOf, type TreeNode } from './vscode/treeNodes';

const VIEW_ID = 'worktreeAgents.projects';

// Exposed only in Test mode so E2E tests can drive the extension without
// widening its public surface for real users.
export interface TestApi {
  refreshAll(): Promise<void>;
  model(): SidebarModel;
  worktreeNode(path: string): TreeNode | undefined;
}

class EmptyProjectsProvider implements vscode.TreeDataProvider<never> {
  getTreeItem(element: never): vscode.TreeItem {
    return element;
  }

  getChildren(): never[] {
    return [];
  }
}

export function activate(context: vscode.ExtensionContext): TestApi | undefined {
  const output = vscode.window.createOutputChannel('Worktree Agents');
  context.subscriptions.push(output);

  if (process.platform !== 'linux' && process.platform !== 'darwin') {
    context.subscriptions.push(vscode.window.createTreeView(VIEW_ID, { treeDataProvider: new EmptyProjectsProvider() }));
    void vscode.commands.executeCommand('setContext', 'worktreeAgents.unsupportedPlatform', true);
    output.appendLine(`Worktree Agents does not support ${process.platform}.`);
    return undefined;
  }

  const logger = new OutputLogger(output);
  const store = new GlobalStateProjectStore(context.globalState);
  const paths = new NodePathResolver();
  const git = new GitCliGateway(vscodeGitPath);
  const settings = new VscodeSettings();

  const service = new SidebarService({ store, workspace: new WorkspaceFolders(), git, paths, logger });
  const provider = new ProjectsTreeProvider(service, homedir());
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: provider, showCollapseAll: true });
  const scheduler = new RefreshScheduler(service, view);

  const commands = registerCommands({
    addProject: new AddProject({ git, store, paths }),
    removeProject: new RemoveProject({ store }),
    openTerminal: new OpenWorktreeTerminal({ terminals: new VscodeTerminals(), settings }),
    refresh: () => scheduler.runNow(),
    logger,
  });

  context.subscriptions.push(provider, view, scheduler, ...commands);
  logger.info(`Activated on ${process.platform}.`);

  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;

  return {
    refreshAll: () => scheduler.runNow(),
    model: () => service.current(),
    worktreeNode: (path) => {
      const stack = buildTree(service.current());
      while (stack.length > 0) {
        const node = stack.pop() as TreeNode;
        if (node.kind === 'worktree' && node.worktree.worktree.path === path) return node;
        stack.push(...childrenOf(node));
      }
      return undefined;
    },
  };
}

export function deactivate(): void {}
