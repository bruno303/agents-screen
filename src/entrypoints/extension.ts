import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { SidebarService } from '../application/sidebarService';
import { AddProject } from '../application/useCases/addProject';
import { OpenWorktreeTerminal } from '../application/useCases/openWorktreeTerminal';
import { DetectAgentTerminals } from '../application/useCases/detectAgentTerminals';
import { FocusAgentTerminal } from '../application/useCases/focusAgentTerminal';
import { RemoveProject } from '../application/useCases/removeProject';
import type { SidebarModel } from '../domain/sidebarModel';
import { NodePathResolver } from '../infrastructure/fs/nodePathResolver';
import { runFile } from '../infrastructure/exec/runFile';
import { GitCliGateway } from '../infrastructure/git/gitCli';
import { vscodeGitPath } from '../infrastructure/vscode/gitExtension';
import { GlobalStateProjectStore } from '../infrastructure/vscode/globalStateProjectStore';
import { OutputLogger } from '../infrastructure/vscode/outputLogger';
import { VscodeSettings } from '../infrastructure/vscode/vscodeSettings';
import { VscodeTerminals } from '../infrastructure/vscode/vscodeTerminals';
import { WorkspaceFolders } from '../infrastructure/vscode/workspaceFolders';
import { createProcessAdapters } from '../infrastructure/process/createProcessAdapters';
import { AgentPoller } from './vscode/agentPoller';
import { registerCommands } from './vscode/commands';
import { formatDetectionTrace } from './vscode/diagnostics';
import { ProjectsTreeProvider } from './vscode/projectsTreeProvider';
import { RefreshScheduler } from './vscode/refreshScheduler';
import { buildTree, childrenOf, type TreeNode } from './vscode/treeNodes';

const VIEW_ID = 'worktreeAgents.projects';

// Exposed only in Test mode so E2E tests can drive the extension without
// widening its public surface for real users.
export interface TestApi {
  refreshAll(): Promise<void>;
  refreshAgents(): Promise<void>;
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
  const settings = new VscodeSettings(logger);

  const terminals = new VscodeTerminals();
  const adapters = createProcessAdapters(process.platform);
  const detect = new DetectAgentTerminals({ terminals, processes: adapters.snapshot, cwds: adapters.cwds, paths, settings, logger });

  const service = new SidebarService({ store, workspace: new WorkspaceFolders(), git, paths, logger, detect });
  const provider = new ProjectsTreeProvider(service, homedir());
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: provider, showCollapseAll: true });
  provider.bindBadge(view);
  const scheduler = new RefreshScheduler(service, view);
  const poller = new AgentPoller(service, terminals, settings);

  const refreshAll = async (): Promise<void> => {
    await scheduler.runNow();
    await service.refreshAgents();
  };

  const diagnostics = async (): Promise<string> => {
    await service.refreshAgents();
    const gitVersion = await runFile(vscodeGitPath(), ['--version'], { timeoutMs: 10_000 })
      .then((r) => r.stdout.trim() || `exit ${r.code}`, (e: unknown) => `unavailable (${e instanceof Error ? e.message : String(e)})`);
    return [
      `Platform: ${process.platform}`,
      `Process adapters: ${adapters.supported ? (process.platform === 'linux' ? 'ps + /proc' : 'ps + lsof') : 'none (unsupported)'}`,
      `Git: ${gitVersion}`,
      `Agent definitions: ${JSON.stringify(settings.agents())}`,
      formatDetectionTrace(service.lastTrace()),
    ].join('\n');
  };

  const commands = registerCommands({
    addProject: new AddProject({ git, store, paths }),
    removeProject: new RemoveProject({ store }),
    openTerminal: new OpenWorktreeTerminal({ terminals, settings }),
    focusAgentTerminal: new FocusAgentTerminal({ terminals }),
    refresh: refreshAll,
    refreshAgents: () => service.refreshAgents(),
    diagnostics,
    output,
    logger,
  });

  context.subscriptions.push(provider, view, scheduler, poller, ...commands);
  logger.info(`Activated on ${process.platform}.`);

  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;

  return {
    refreshAll,
    refreshAgents: () => service.refreshAgents(),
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
