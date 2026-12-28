import * as vscode from 'vscode';
import { NoLaunchCommandError, NotAGitRepositoryError } from '../../application/errors';
import type { GitGateway, Logger, RepoRefs, ScriptConfigSource, Settings } from '../../application/ports';
import type { AddProject } from '../../application/useCases/addProject';
import { existingBranchOptions, type CreateWorktree, type CreateWorktreeRequest, type ExistingBranchOption } from '../../application/useCases/createWorktree';
import type { FindWorktreeTerminals } from '../../application/useCases/findWorktreeTerminals';
import type { FocusAgentTerminal } from '../../application/useCases/focusAgentTerminal';
import type { OpenWorktreeTerminal } from '../../application/useCases/openWorktreeTerminal';
import type { RemovalPolicy } from '../../application/useCases/removalPolicy';
import type { RemoveProject } from '../../application/useCases/removeProject';
import type { DeleteBranch } from '../../application/useCases/deleteBranch';
import type { RemoveWorktree } from '../../application/useCases/removeWorktree';
import type { RunWorktreeScripts, ScriptsOutcome } from '../../application/useCases/runWorktreeScripts';
import type { StartAgent } from '../../application/useCases/startAgent';
import type { LaunchableAgent } from '../../domain/agents';
import type { Project } from '../../domain/project';
import { WORKTREE_CONFIG_TEMPLATE } from '../../domain/scriptConfig';
import { worktreeLabel, type Worktree } from '../../domain/worktree';
import type { ProjectNode } from '../../domain/sidebarModel';
import { removeWorktreeFlow, type RemovalUi } from './removalFlow';
import type { TreeNode } from './treeNodes';

export interface CommandDeps {
  addProject: AddProject;
  removeProject: RemoveProject;
  openTerminal: OpenWorktreeTerminal;
  startAgent: StartAgent;
  focusAgentTerminal: FocusAgentTerminal;
  createWorktree: CreateWorktree;
  removeWorktree: RemoveWorktree;
  deleteBranch: DeleteBranch;
  scripts: RunWorktreeScripts;
  removalPolicy: RemovalPolicy;
  findTerminals: Pick<FindWorktreeTerminals, 'execute'>;
  worktreePaths: () => readonly string[];
  scriptConfig: ScriptConfigSource;
  settings: Pick<Settings, 'deleteBranchOnRemove'>;
  git: Pick<GitGateway, 'listWorktrees' | 'listRefs' | 'validateBranchName'>;
  refreshWorktrees: () => Promise<void>;
  // Finds a worktree row in the refreshed tree and selects it.
  revealWorktree: (path: string) => Promise<TreeNode | undefined>;
  openInspector: (path: string, label: string) => void;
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

function projectOf(node: TreeNode | undefined): ProjectNode | undefined {
  return node?.kind === 'project' || node?.kind === 'worktree' ? node.project : undefined;
}

type WorktreeTarget =
  | { status: 'worktree'; project: Project; worktree: Worktree }
  | { status: 'no-worktree' }
  | { status: 'other' };

// Both terminal actions resolve a project row to its primary worktree; keep the rule in one place.
function worktreeTargetOf(node: TreeNode | undefined): WorktreeTarget {
  if (node?.kind === 'worktree') return { status: 'worktree', project: node.project.project, worktree: node.worktree.worktree };
  if (node?.kind === 'project') {
    const primary = node.project.worktrees[0]?.worktree;
    return primary === undefined
      ? { status: 'no-worktree' }
      : { status: 'worktree', project: node.project.project, worktree: primary };
  }
  return { status: 'other' };
}

// Default first, then local, then remote; a ref listed twice shows once.
function baseRefItems(refs: RepoRefs): vscode.QuickPickItem[] {
  const items: vscode.QuickPickItem[] = [];
  const seen = new Set<string>();
  const add = (label: string, description?: string): void => {
    if (seen.has(label)) return;
    seen.add(label);
    items.push(description ? { label, description } : { label });
  };
  if (refs.defaultRef) add(refs.defaultRef, 'default');
  for (const ref of refs.localBranches) add(ref, 'local');
  for (const ref of refs.remoteBranches) add(ref, 'remote');
  return items;
}

interface ExistingBranchItem extends vscode.QuickPickItem {
  option: ExistingBranchOption;
}

interface CreateModeItem extends vscode.QuickPickItem {
  createKind: 'new' | 'existing';
}

function pathOf(node: TreeNode | undefined): string | undefined {
  if (node?.kind === 'project') return node.project.project.path;
  if (node?.kind === 'worktree') return node.worktree.worktree.path;
  return undefined;
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const { logger } = deps;

  const reportScripts = (title: string, branch: string, outcome: ScriptsOutcome): void => {
    switch (outcome.status) {
      case 'none':
        return;
      case 'ok':
        vscode.window.setStatusBarMessage(`${title} finished for ${branch}.`, 5000);
        return;
      case 'failed':
        void offerEditScripts(`${title} for ${branch} failed: ${outcome.reason}.`);
        return;
      case 'invalidConfig':
        void offerEditScripts(`${title} for ${branch} did not run. ${outcome.message}`);
        return;
    }
  };

  const removalUi: RemovalUi = {
    confirm: ({ message, detail, buttons }) => Promise.resolve(vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons)),
    info: (message) => { void vscode.window.showInformationMessage(message); },
    warn: (message) => { void vscode.window.showWarningMessage(message); },
    editScripts: async () => { await vscode.commands.executeCommand('worktreeAgents.editScripts'); },
  };

  const offerEditScripts = async (message: string): Promise<void> => {
    const action = await vscode.window.showWarningMessage(message, 'Edit Scripts');
    if (action === 'Edit Scripts') await vscode.commands.executeCommand('worktreeAgents.editScripts');
  };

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

  // Shared target rule for openTerminal/startAgent; only the no-worktree wording differs per action.
  const resolveWorktreeTarget = (node: TreeNode | undefined, noWorktreeMessage: string): { project: Project; worktree: Worktree } | undefined => {
    const target = worktreeTargetOf(node);
    if (target.status === 'worktree') return { project: target.project, worktree: target.worktree };
    void vscode.window.showInformationMessage(
      target.status === 'no-worktree' ? noWorktreeMessage : 'Select a project or worktree in the Worktree Agents view.',
    );
    return undefined;
  };

  // Shared by the command and the post-create notification so both start agents the same way.
  const startAgentFlow = async (project: Project, worktree: Worktree): Promise<void> => {
    // A broken entry must not be silently ignored, even when nothing ends up launchable.
    const configErrors = await deps.startAgent.agentErrors(project.path);
    if (configErrors.length > 0) {
      void vscode.window.showWarningMessage(`Worktree Agents: ${configErrors.join(' ')}`);
    }
    const launchable = await deps.startAgent.launchable(project.path);
    if (launchable.length === 0) throw new NoLaunchCommandError();

    // One agent starts directly; several ask, and the picked item carries its agent.
    let agent: LaunchableAgent | undefined = launchable[0];
    if (launchable.length > 1) {
      const items = launchable.map((candidate) => ({
        label: candidate.label,
        description: candidate.launchCommand,
        agent: candidate,
      }));
      agent = (await vscode.window.showQuickPick(items, {
        title: 'Start Agent',
        placeHolder: 'Choose an agent to start in this worktree',
      }))?.agent;
    }
    // undefined means the user cancelled; cancel silently instead of guessing.
    if (agent === undefined) return;
    await deps.startAgent.execute({ project, worktree, agentId: agent.id });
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

    vscode.commands.registerCommand('worktreeAgents.createWorktree', guarded(async (node?: TreeNode) => {
      const project = projectOf(node);
      if (!project) {
        void vscode.window.showInformationMessage('Select a project in the Worktree Agents view.');
        return;
      }
      const repoPath = project.project.path;

      const modes: CreateModeItem[] = [
        { label: 'New branch', description: 'Create a new local branch from a base ref', createKind: 'new' },
        { label: 'Existing branch', description: 'Check out an existing local or remote branch', createKind: 'existing' },
      ];
      const mode = await vscode.window.showQuickPick(modes, {
        title: 'New worktree',
        placeHolder: 'How do you want to create the worktree?',
      });
      if (!mode) return;

      let request: CreateWorktreeRequest;
      if (mode.createKind === 'new') {
        const branch = await vscode.window.showInputBox({
          title: 'New worktree',
          prompt: 'Name of the new branch',
          placeHolder: 'feat/123-my-change',
          validateInput: (value) => deps.git.validateBranchName(repoPath, value.trim()),
        });
        if (branch === undefined) return;

        const refs = await deps.git.listRefs(repoPath);
        const base = await vscode.window.showQuickPick(baseRefItems(refs), { title: `Create ${branch.trim()} from`, placeHolder: 'Base reference' });
        if (!base) return;
        request = { repoPath, kind: 'newBranch', branch: branch.trim(), base: base.label };
      } else {
        const [refs, worktrees] = await Promise.all([deps.git.listRefs(repoPath), deps.git.listWorktrees(repoPath)]);
        const options = existingBranchOptions(refs, worktrees);
        if (options.length === 0) {
          void vscode.window.showInformationMessage('There are no branches available to check out.');
          return;
        }
        const items: ExistingBranchItem[] = options.map((option) => ({
          label: option.remoteRef ?? option.branch,
          description: option.remoteRef === undefined ? 'local' : 'remote',
          option,
        }));
        const picked = await vscode.window.showQuickPick(items, { title: 'Check out an existing branch', placeHolder: 'Branch' });
        if (!picked) return;
        const { option } = picked;
        request = option.remoteRef === undefined
          ? { repoPath, kind: 'existingBranch', branch: option.branch }
          : { repoPath, kind: 'trackingBranch', branch: option.branch, remoteRef: option.remoteRef };
      }

      const { branch } = request;
      const created = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Creating worktree ${branch}…` },
        () => deps.createWorktree.execute(request),
      );
      // Not awaited: the scripts can run for minutes and the worktree is already usable.
      void deps.scripts.execute({ phase: 'setup', repoPath, worktreePath: created, branch }).then((outcome) => { reportScripts('Setup', branch, outcome); });
      await deps.refreshWorktrees();
      const createdNode = await deps.revealWorktree(created);

      const action = await vscode.window.showInformationMessage(`Created worktree ${branch}.`, 'Open Terminal', 'Start Agent');
      if (createdNode?.kind !== 'worktree') return;
      if (action === 'Open Terminal') {
        await deps.openTerminal.execute({ project: createdNode.project.project, worktree: createdNode.worktree.worktree });
      } else if (action === 'Start Agent') {
        await startAgentFlow(createdNode.project.project, createdNode.worktree.worktree);
      }
    })),

    vscode.commands.registerCommand('worktreeAgents.removeWorktree', guarded(async (node?: TreeNode) => {
      if (node?.kind !== 'worktree' || node.worktree.worktree.isPrimary) {
        void vscode.window.showInformationMessage('Select a linked worktree in the Worktree Agents view.');
        return;
      }
      await removeWorktreeFlow(
        { ...deps, ui: removalUi, logger },
        {
          repoPath: node.project.project.path,
          worktree: node.worktree.worktree,
          agentTerminalIds: node.worktree.agents.map((a) => a.terminalId),
        },
      );
    })),

    vscode.commands.registerCommand('worktreeAgents.editScripts', guarded(async () => {
      const path = await deps.scriptConfig.ensureExists(WORKTREE_CONFIG_TEMPLATE);
      await vscode.window.showTextDocument(vscode.Uri.file(path));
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

    vscode.commands.registerCommand('worktreeAgents.openInspector', guarded((node?: TreeNode) => {
      if (node?.kind === 'worktree') deps.openInspector(node.worktree.worktree.path, worktreeLabel(node.worktree.worktree));
      else void vscode.window.showInformationMessage('Select a worktree in the Worktree Agents view.');
    })),

    vscode.commands.registerCommand('worktreeAgents.openTerminal', guarded(async (node?: TreeNode) => {
      const target = resolveWorktreeTarget(node, 'This project has no worktree to open a terminal in.');
      if (target) await deps.openTerminal.execute(target);
    })),

    vscode.commands.registerCommand('worktreeAgents.startAgent', guarded(async (node?: TreeNode) => {
      const target = resolveWorktreeTarget(node, 'This project has no worktree to start an agent in.');
      if (target) await startAgentFlow(target.project, target.worktree);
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
