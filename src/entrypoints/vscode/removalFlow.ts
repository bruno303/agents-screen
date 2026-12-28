import type { GitGateway, Logger, Settings } from '../../application/ports';
import type { BranchOutcome, DeleteBranch } from '../../application/useCases/deleteBranch';
import type { FindWorktreeTerminals } from '../../application/useCases/findWorktreeTerminals';
import { DirtyWorktreeError, TeardownFailedError, type RemoveWorktree, type RemoveWorktreeResult } from '../../application/useCases/removeWorktree';
import type { RemovalPolicy } from '../../application/useCases/removalPolicy';
import type { RunWorktreeScripts } from '../../application/useCases/runWorktreeScripts';
import { isDefaultBranch } from '../../domain/branch';
import { worktreeLabel, type Worktree } from '../../domain/worktree';

export const REMOVE = 'Remove';
export const REMOVE_WITH_BRANCH = 'Remove + Delete Branch';
export const DISCARD_CHANGES = 'Remove and Discard Changes';
export const REMOVE_ANYWAY = 'Remove Anyway';
export const EDIT_SCRIPTS = 'Edit Scripts';
export const DELETE_BRANCH_ANYWAY = 'Delete Branch Anyway';

// The only surface the flow needs from VS Code, so every decision in it can be tested without a window.
export interface RemovalUi {
  // A modal; resolves to the pressed button, or undefined when it was dismissed.
  confirm(prompt: { message: string; detail: string; buttons: readonly string[] }): Promise<string | undefined>;
  info(message: string): void;
  warn(message: string): void;
  editScripts(): Promise<void>;
}

export interface RemovalDeps {
  removeWorktree: Pick<RemoveWorktree, 'execute'>;
  deleteBranch: Pick<DeleteBranch, 'execute'>;
  scripts: Pick<RunWorktreeScripts, 'count'>;
  removalPolicy: Pick<RemovalPolicy, 'closeTerminalsOnRemove'>;
  findTerminals: Pick<FindWorktreeTerminals, 'execute'>;
  worktreePaths: () => readonly string[];
  git: Pick<GitGateway, 'listRefs'>;
  settings: Pick<Settings, 'deleteBranchOnRemove'>;
  ui: RemovalUi;
  logger: Logger;
  refreshWorktrees: () => Promise<void>;
}

async function isProtected(deps: RemovalDeps, repoPath: string, branch: string): Promise<boolean> {
  try {
    const refs = await deps.git.listRefs(repoPath);
    return isDefaultBranch(branch, refs.defaultRef, refs.remoteBranches);
  } catch {
    // Only the wording of the prompt depends on this; DeleteBranch decides again when it acts.
    return false;
  }
}

function alwaysPolicyLine(branch: string, isDefault: boolean): string {
  return isDefault ? `Branch ${branch} is the default branch and will be kept.` : `Branch ${branch} will be deleted too.`;
}

export async function removeWorktreeFlow(
  deps: RemovalDeps,
  { repoPath, worktree, agentTerminalIds }: { repoPath: string; worktree: Worktree; agentTerminalIds: readonly string[] },
): Promise<void> {
  const { ui } = deps;
  const label = worktreeLabel(worktree);
  const branch = worktree.detached ? undefined : worktree.branch;
  const policy = await deps.settings.deleteBranchOnRemove();
  const keepsBranch = branch !== undefined && (await isProtected(deps, repoPath, branch));
  const teardownCount = await deps.scripts.count('teardown', repoPath);
  const closeTerminals = await deps.removalPolicy.closeTerminalsOnRemove(repoPath);
  const terminalIds = await deps.findTerminals.execute(worktree.realPath, {
    knownWorktreePaths: deps.worktreePaths(),
    agentTerminalIds,
  });

  const offerBranchButton = branch !== undefined && !keepsBranch && policy === 'ask';
  const choice = await ui.confirm({
    message: `Remove worktree ${label}?`,
    detail: [
      worktree.path,
      teardownCount > 0 ? `${teardownCount} teardown command(s) will run first.` : '',
      terminalIds.length > 0
        ? `${terminalIds.length} terminal(s) in this worktree ${closeTerminals ? 'will be closed' : 'will not be closed'}.`
        : '',
      branch !== undefined && policy === 'always' ? alwaysPolicyLine(branch, keepsBranch) : '',
    ].filter((line) => line !== '').join('\n'),
    buttons: offerBranchButton ? [REMOVE, REMOVE_WITH_BRANCH] : [REMOVE],
  });
  if (choice === undefined) return;
  const deleteBranch = branch !== undefined && (choice === REMOVE_WITH_BRANCH || policy === 'always');
  const idsToClose = closeTerminals ? terminalIds : [];

  let skipTeardown = false;
  let force = false;
  let result: RemoveWorktreeResult;
  for (;;) {
    try {
      result = await deps.removeWorktree.execute({ repoPath, worktree, label, deleteBranch, skipTeardown, force, terminalIds: idsToClose });
      break;
    } catch (e) {
      // Both are raised before anything is removed, so a retry only has to add what the user agreed to.
      if (e instanceof DirtyWorktreeError && !force) {
        const answer = await ui.confirm({
          message: `Worktree ${label} has uncommitted changes.`,
          detail: 'Removing it discards them for good, untracked files included. Nothing was removed and no teardown has run.',
          buttons: [DISCARD_CHANGES],
        });
        if (answer !== DISCARD_CHANGES) return;
        force = true;
      } else if (e instanceof TeardownFailedError && !skipTeardown) {
        const answer = await ui.confirm({
          message: e.message,
          detail: 'Nothing was removed. Remove the worktree without its teardown?',
          buttons: e.invalidConfig ? [REMOVE_ANYWAY, EDIT_SCRIPTS] : [REMOVE_ANYWAY],
        });
        if (answer === EDIT_SCRIPTS) await ui.editScripts();
        if (answer !== REMOVE_ANYWAY) return;
        skipTeardown = true;
      } else {
        throw e;
      }
    }
  }

  await deps.refreshWorktrees();
  if (result.branch) await reportBranch(deps, result.branch, repoPath);
  else ui.info(`Removed worktree ${label}.`);
}

// The worktree is already gone here, so every branch problem is a notice, never an error.
async function reportBranch(deps: RemovalDeps, outcome: BranchOutcome, repoPath: string): Promise<void> {
  const { ui } = deps;
  switch (outcome.status) {
    case 'deleted':
      ui.info(`Removed the worktree and deleted branch ${outcome.branch}.`);
      return;
    case 'protected':
      ui.info(`Removed the worktree. Branch ${outcome.branch} was kept because it is the default branch.`);
      return;
    case 'failed':
      deps.logger.warn(`Could not delete branch ${outcome.branch}: ${outcome.message}`);
      ui.warn(`Removed the worktree, but branch ${outcome.branch} could not be deleted: ${outcome.message}`);
      return;
    case 'notMerged': {
      const answer = await ui.confirm({
        message: `Branch ${outcome.branch} has commits that are not merged.`,
        detail: 'The worktree is already removed. Deleting the branch discards those commits from every branch (a squash-merge also looks unmerged to git).',
        buttons: [DELETE_BRANCH_ANYWAY],
      });
      if (answer !== DELETE_BRANCH_ANYWAY) {
        ui.info(`Removed the worktree. Branch ${outcome.branch} was kept.`);
        return;
      }
      await reportBranch(deps, await deps.deleteBranch.execute({ repoPath, branch: outcome.branch, force: true }), repoPath);
      return;
    }
  }
}
