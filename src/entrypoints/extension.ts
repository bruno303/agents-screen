import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { ConfigFileSettings } from '../application/configFileSettings';
import { SidebarService } from '../application/sidebarService';
import { AddProject } from '../application/useCases/addProject';
import { OpenWorktreeTerminal } from '../application/useCases/openWorktreeTerminal';
import { StartAgent } from '../application/useCases/startAgent';
import { InspectWorktree } from '../application/useCases/inspectWorktree';
import { DetectAgentTerminals } from '../application/useCases/detectAgentTerminals';
import { FindWorktreeTerminals } from '../application/useCases/findWorktreeTerminals';
import { FocusAgentTerminal } from '../application/useCases/focusAgentTerminal';
import { DeleteBranch } from '../application/useCases/deleteBranch';
import { CreateWorktree } from '../application/useCases/createWorktree';
import { RunWorktreeScripts } from '../application/useCases/runWorktreeScripts';
import { RemovalPolicy } from '../application/useCases/removalPolicy';
import { TerminalPolicy } from '../application/useCases/terminalPolicy';
import { RemoveProject } from '../application/useCases/removeProject';
import { RemoveWorktree, type RemoveWorktreeResult } from '../application/useCases/removeWorktree';
import type { ScriptRun, WorktreeCreation } from '../application/ports';
import type { SidebarModel } from '../domain/sidebarModel';
import { worktreeLabel } from '../domain/worktree';
import { FileScriptConfigSource, scriptConfigPath } from '../infrastructure/fs/fileScriptConfigSource';
import { NodePathResolver } from '../infrastructure/fs/nodePathResolver';
import { runFile } from '../infrastructure/exec/runFile';
import { GitCliGateway } from '../infrastructure/git/gitCli';
import { GitExtensionWorktreeWriter } from '../infrastructure/vscode/gitExtensionWriter';
import { tryGetGitApi, vscodeGitPath } from '../infrastructure/vscode/gitExtension';
import { GlobalStateProjectStore } from '../infrastructure/vscode/globalStateProjectStore';
import { OutputLogger } from '../infrastructure/vscode/outputLogger';
import { TaskScriptRunner } from '../infrastructure/vscode/taskScriptRunner';
import { VscodeSettings } from '../infrastructure/vscode/vscodeSettings';
import { VscodeTerminals } from '../infrastructure/vscode/vscodeTerminals';
import { WorkspaceFolders } from '../infrastructure/vscode/workspaceFolders';
import { createProcessAdapters } from '../infrastructure/process/createProcessAdapters';
import { AgentPoller } from './vscode/agentPoller';
import { registerCommands } from './vscode/commands';
import { formatDetectionTrace } from './vscode/diagnostics';
import { AgentActivityDecorations } from './vscode/agentDecorations';
import { HEAD_SCHEME, HeadContentProvider, InspectorPanel } from './vscode/inspectorPanel';
import { ProjectsTreeProvider } from './vscode/projectsTreeProvider';
import { RefreshScheduler } from './vscode/refreshScheduler';
import type { TreeNode } from './vscode/treeNodes';

const VIEW_ID = 'worktreeAgents.projects';

// Exposed only in Test mode so E2E tests can drive the extension without
// widening its public surface for real users.
export interface TestApi {
  refreshAll(): Promise<void>;
  refreshAgents(): Promise<void>;
  model(): SidebarModel;
  worktreeNode(path: string): TreeNode | undefined;
  createWorktree(repoPath: string, request: WorktreeCreation): Promise<string>;
  removeWorktree(repoPath: string, worktreePath: string, options?: { deleteBranch?: boolean; force?: boolean; closeTerminals?: boolean }): Promise<RemoveWorktreeResult>;
  runScript(request: { cwd: string; env: Record<string, string>; commands: string[] }): Promise<ScriptRun>;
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
  const home = homedir();
  const scriptConfig = new FileScriptConfigSource(scriptConfigPath(process.env, home));
  const settings = new ConfigFileSettings({
    file: scriptConfig,
    paths,
    home,
    fallback: new VscodeSettings(logger),
    logger,
  });

  const terminals = new VscodeTerminals();
  const adapters = createProcessAdapters(process.platform);
  const detect = new DetectAgentTerminals({ terminals, processes: adapters.snapshot, cwds: adapters.cwds, cpu: adapters.cpu, paths, settings, logger });

  const service = new SidebarService({ store, workspace: new WorkspaceFolders(), git, paths, logger, detect });
  const provider = new ProjectsTreeProvider(service, home, vscode.Uri.joinPath(context.extensionUri, 'media'));
  const decorations = new AgentActivityDecorations();
  const decorationsSubscription = service.onDidChange(() => { decorations.refresh(); });
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: provider, showCollapseAll: true });
  provider.bindBadge(view);
  const scheduler = new RefreshScheduler(service, view);
  const poller = new AgentPoller(service, terminals, settings);
  poller.start();

  const refreshAll = async (): Promise<void> => {
    await scheduler.runNow();
    await service.refreshAgents();
  };

  const worktreePaths = (): string[] =>
    service.current().projects.flatMap((p) => p.worktrees.map((w) => w.worktree.realPath));

  const diagnostics = async (): Promise<string> => {
    await service.refreshAgents();
    const gitVersion = await runFile(vscodeGitPath(), ['--version'], { timeoutMs: 10_000 })
      .then((r) => r.stdout.trim() || `exit ${r.code}`, (e: unknown) => `unavailable (${e instanceof Error ? e.message : String(e)})`);
    return [
      `Platform: ${process.platform}`,
      `Process adapters: ${adapters.supported ? (process.platform === 'linux' ? 'ps + /proc' : 'ps + lsof') : 'none (unsupported)'}`,
      `Git: ${gitVersion}`,
      `Agent definitions: ${JSON.stringify(await settings.agents())}`,
      formatDetectionTrace(service.lastTrace()),
    ].join('\n');
  };

  const inspector = new InspectorPanel(new InspectWorktree({ contents: git }), logger);
  const followSelection = view.onDidChangeSelection((e) => {
    const node = e.selection[0];
    if (node?.kind === 'worktree') inspector.follow(node.worktree.worktree.path, worktreeLabel(node.worktree.worktree));
  });
  const headContent = vscode.workspace.registerTextDocumentContentProvider(HEAD_SCHEME, new HeadContentProvider(git));

  const writer = new GitExtensionWorktreeWriter(
    () => tryGetGitApi(),
    (path) => vscode.Uri.file(path),
    (repoPath) => vscode.workspace.getConfiguration('git', vscode.Uri.file(repoPath)).get<string>('branchPrefix') ?? '',
  );
  const createWorktree = new CreateWorktree({ git, writer });
  const deleteBranch = new DeleteBranch({ git });
  const scriptRunner = new TaskScriptRunner();
  const scripts = new RunWorktreeScripts({ config: scriptConfig, runner: scriptRunner, paths, home, logger });
  const removalPolicy = new RemovalPolicy({ config: scriptConfig, paths, home });
  const terminalPolicy = new TerminalPolicy({ config: scriptConfig, paths, home });
  const findTerminals = new FindWorktreeTerminals({ terminals, cwds: adapters.cwds, paths });
  const removeWorktree = new RemoveWorktree({ writer, git, deleteBranch, scripts, terminals });

  const openTerminalUseCase = new OpenWorktreeTerminal({ terminals, settings, policy: terminalPolicy });

  const commands = registerCommands({
    addProject: new AddProject({ git, store, paths }),
    removeProject: new RemoveProject({ store }),
    openTerminal: openTerminalUseCase,
    // Shares the openTerminal use case so start and open honor the same terminal policy.
    startAgent: new StartAgent({ settings, openTerminal: openTerminalUseCase }),
    focusAgentTerminal: new FocusAgentTerminal({ terminals }),
    createWorktree,
    removeWorktree,
    deleteBranch,
    scripts,
    removalPolicy,
    findTerminals,
    worktreePaths,
    scriptConfig,
    settings,
    git,
    refreshWorktrees: () => service.refreshWorktrees(),
    revealWorktree: async (path) => {
      const node = provider.findWorktree(path);
      if (node) await view.reveal(node, { select: true, focus: true, expand: true });
      return node;
    },
    openInspector: (path, label) => { inspector.show(path, label); },
    refresh: refreshAll,
    refreshAgents: () => service.refreshAgents(),
    diagnostics,
    output,
    logger,
  });

  context.subscriptions.push(provider, inspector, followSelection, headContent, decorations, decorationsSubscription, view, scheduler, poller, ...commands);
  logger.info(`Activated on ${process.platform}.`);

  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;

  return {
    refreshAll,
    refreshAgents: () => service.refreshAgents(),
    model: () => service.current(),
    worktreeNode: (path) => provider.findWorktree(path),
    createWorktree: (repoPath, request) => createWorktree.execute({ repoPath, ...request }),
    runScript: (request) => scriptRunner.run({ title: 'E2E script', ...request }),
    removeWorktree: async (repoPath, worktreePath, { deleteBranch = false, force = false, closeTerminals } = {}) => {
      await service.refreshWorktrees();
      const node = provider.findWorktree(worktreePath);
      if (node?.kind !== 'worktree') throw new Error(`No worktree at ${worktreePath}`);
      const shouldClose = closeTerminals ?? await removalPolicy.closeTerminalsOnRemove(repoPath);
      const terminalIds = await findTerminals.execute(node.worktree.worktree.realPath, {
        knownWorktreePaths: worktreePaths(),
        agentTerminalIds: node.worktree.agents.map((a) => a.terminalId),
      });
      const result = await removeWorktree.execute({
        repoPath,
        worktree: node.worktree.worktree,
        label: worktreeLabel(node.worktree.worktree),
        deleteBranch,
        force,
        terminalIds: shouldClose ? terminalIds : [],
      });
      await service.refreshWorktrees();
      return result;
    },
  };
}

export function deactivate(): void {}
