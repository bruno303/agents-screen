import * as vscode from 'vscode';
import { NotAGitRepositoryError } from '../../application/errors';
import type { GitGateway, Logger, RepoRefs, ScriptConfigSource, Settings } from '../../application/ports';
import type { AddProject } from '../../application/useCases/addProject';
import type { CreateWorktree } from '../../application/useCases/createWorktree';
import type { FocusAgentTerminal } from '../../application/useCases/focusAgentTerminal';
import type { OpenWorktreeTerminal } from '../../application/useCases/openWorktreeTerminal';
import type { RemoveProject } from '../../application/useCases/removeProject';
import type { BranchOutcome, DeleteBranch } from '../../application/useCases/deleteBranch';
import { TeardownFailedError, type RemoveWorktree, type RemoveWorktreeResult } from '../../application/useCases/removeWorktree';
import type { RunWorktreeScripts, ScriptsOutcome } from '../../application/useCases/runWorktreeScripts';
import { SCRIPT_CONFIG_TEMPLATE } from '../../domain/scriptConfig';
import { worktreeLabel } from '../../domain/worktree';
import type { ProjectNode } from '../../domain/sidebarModel';
import type { TreeNode } from './treeNodes';

export interface CommandDeps {
  addProject: AddProject;
  removeProject: RemoveProject;
  openTerminal: OpenWorktreeTerminal;
  focusAgentTerminal: FocusAgentTerminal;
  createWorktree: CreateWorktree;
  removeWorktree: RemoveWorktree;
  deleteBranch: DeleteBranch;
  scripts: RunWorktreeScripts;
  scriptConfig: ScriptConfigSource;
  settings: Pick<Settings, 'deleteBranchOnRemove'>;
  git: Pick<GitGateway, 'listRefs' | 'validateBranchName'>;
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

  const offerEditScripts = async (message: string): Promise<void> => {
    const action = await vscode.window.showWarningMessage(message, 'Edit Scripts');
    if (action === 'Edit Scripts') await vscode.commands.executeCommand('worktreeAgents.editScripts');
  };

  // The worktree is already gone here, so every branch problem is a notice, never an error.
  const reportBranch = async (outcome: BranchOutcome, repoPath: string): Promise<void> => {
    switch (outcome.status) {
      case 'deleted':
        void vscode.window.showInformationMessage(`Removed the worktree and deleted branch ${outcome.branch}.`);
        return;
      case 'protected':
        void vscode.window.showInformationMessage(`Removed the worktree. Branch ${outcome.branch} was kept because it is the default branch.`);
        return;
      case 'failed':
        logger.warn(`Could not delete branch ${outcome.branch}: ${outcome.message}`);
        void vscode.window.showWarningMessage(`Removed the worktree, but branch ${outcome.branch} could not be deleted: ${outcome.message}`);
        return;
      case 'notMerged': {
        const force = await vscode.window.showWarningMessage(
          `Branch ${outcome.branch} has commits that are not merged.`,
          { modal: true, detail: 'The worktree is already removed. Deleting the branch discards those commits from every branch (a squash-merge also looks unmerged to git).' },
          'Delete Branch Anyway',
        );
        if (force !== 'Delete Branch Anyway') {
          void vscode.window.showInformationMessage(`Removed the worktree. Branch ${outcome.branch} was kept.`);
          return;
        }
        await reportBranch(await deps.deleteBranch.execute({ repoPath, branch: outcome.branch, force: true }), repoPath);
        return;
      }
    }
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

      const created = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Creating worktree ${branch.trim()}…` },
        () => deps.createWorktree.execute({ repoPath, branch: branch.trim(), base: base.label }),
      );
      // Not awaited: the scripts can run for minutes and the worktree is already usable.
      void deps.scripts.execute({ phase: 'setup', repoPath, worktreePath: created, branch: branch.trim() }).then((outcome) => reportScripts('Setup', branch.trim(), outcome));
      await deps.refreshWorktrees();
      const createdNode = await deps.revealWorktree(created);

      const action = await vscode.window.showInformationMessage(`Created worktree ${branch.trim()}.`, 'Open Terminal');
      if (action === 'Open Terminal' && createdNode?.kind === 'worktree') {
        deps.openTerminal.execute({ project: createdNode.project.project, worktree: createdNode.worktree.worktree });
      }
    })),

    vscode.commands.registerCommand('worktreeAgents.removeWorktree', guarded(async (node?: TreeNode) => {
      if (node?.kind !== 'worktree' || node.worktree.worktree.isPrimary) {
        void vscode.window.showInformationMessage('Select a linked worktree in the Worktree Agents view.');
        return;
      }
      const { worktree, agents } = node.worktree;
      const repoPath = node.project.project.path;
      const branch = worktree.detached ? undefined : worktree.branch;
      const policy = deps.settings.deleteBranchOnRemove();

      const teardownCount = await deps.scripts.count('teardown', repoPath);
      const detail = [
        worktree.path,
        teardownCount > 0 ? `${teardownCount} teardown command(s) will run first.` : '',
        agents.length > 0 ? `${agents.length} agent terminal(s) in this worktree will not be closed.` : '',
        branch !== undefined && policy === 'always' ? `Branch ${branch} will be deleted too.` : '',
      ].filter((line) => line !== '').join('\n');
      const withBranch = 'Remove + Delete Branch';
      const choice = await vscode.window.showWarningMessage(
        `Remove worktree ${worktreeLabel(worktree)}?`,
        { modal: true, detail },
        'Remove',
        ...(branch !== undefined && policy === 'ask' ? [withBranch] : []),
      );
      if (choice === undefined) return;
      const deleteBranch = branch !== undefined && (choice === withBranch || policy === 'always');

      const remove = (skipTeardown: boolean): Promise<RemoveWorktreeResult> =>
        deps.removeWorktree.execute({ repoPath, worktree, label: worktreeLabel(worktree), deleteBranch, skipTeardown });
      let result: RemoveWorktreeResult;
      try {
        result = await remove(false);
      } catch (e) {
        if (!(e instanceof TeardownFailedError)) throw e;
        const buttons = e.invalidConfig ? ['Remove Anyway', 'Edit Scripts'] : ['Remove Anyway'];
        const answer = await vscode.window.showWarningMessage(e.message, { modal: true, detail: 'Nothing was removed. Remove the worktree without its teardown?' }, ...buttons);
        if (answer === 'Edit Scripts') await vscode.commands.executeCommand('worktreeAgents.editScripts');
        if (answer !== 'Remove Anyway') return;
        result = await remove(true);
      }
      await deps.refreshWorktrees();
      if (result.branch) await reportBranch(result.branch, repoPath);
      else void vscode.window.showInformationMessage(`Removed worktree ${worktreeLabel(worktree)}.`);
    })),

    vscode.commands.registerCommand('worktreeAgents.editScripts', guarded(async () => {
      const path = await deps.scriptConfig.ensureExists(SCRIPT_CONFIG_TEMPLATE);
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
