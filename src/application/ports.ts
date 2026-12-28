import type { ChangedFile } from '../domain/changes';
import type { AgentDefinition } from '../domain/agents';
import type { ProcessInfo } from '../domain/processes';
import type { Worktree } from '../domain/worktree';

// How a script run ended; exitCode is undefined when the run was stopped before it could report one.
export interface ScriptRun { exitCode: number | undefined }

export interface Disposable { dispose(): void }
export interface ChangeSource { onDidChange(listener: () => void): Disposable }
export interface Logger { info(m: string): void; warn(m: string): void; error(m: string): void }

export interface GitGateway {
  // Primary first; throws NotAGitRepositoryError | GitCommandError.
  listWorktrees(path: string): Promise<Worktree[]>;
  listRefs(repoPath: string): Promise<RepoRefs>;
  // A message when the name cannot be used for a new branch, else undefined.
  validateBranchName(repoPath: string, name: string): Promise<string | undefined>;
  // Never throws for a refusal by git: that is a result so the caller can offer to force.
  deleteBranch(repoPath: string, branch: string, options: { force: boolean }): Promise<BranchDeletion>;
  // True when git would refuse a plain `worktree remove`: modified, staged or untracked files. Throws on a git failure.
  hasChanges(worktreePath: string): Promise<boolean>;
}
export type BranchDeletion = { status: 'deleted' } | { status: 'notMerged' } | { status: 'failed'; message: string };
// Read-only view of what one worktree changed since HEAD.
export interface WorktreeContents {
  // Staged, unstaged and untracked files, with line counts where they can be known.
  changes(worktreePath: string): Promise<ChangedFile[]>;
  // Content of a file at HEAD; undefined when it does not exist there.
  fileAtHead(worktreePath: string, relativePath: string): Promise<string | undefined>;
}
export interface RepoRefs { localBranches: string[]; remoteBranches: string[]; defaultRef?: string }
export type WorktreeCreation =
  | { kind: 'newBranch'; branch: string; base: string }
  | { kind: 'existingBranch'; branch: string }
  | { kind: 'trackingBranch'; branch: string; remoteRef: string };
export interface WorktreeWriter {
  // Resolves to the path of the created worktree.
  create(repoPath: string, request: WorktreeCreation): Promise<string>;
  // Without `force` the Git extension asks about a dirty worktree itself; with it the caller has already asked.
  remove(repoPath: string, worktreePath: string, label: string, force: boolean): Promise<void>;
}
export interface ScriptConfigSource extends ChangeSource {
  location(): string;
  // undefined when the file does not exist yet.
  readText(): Promise<string | undefined>;
  // Creates the file with `template` when missing; never overwrites. Resolves to its path.
  ensureExists(template: string): Promise<string>;
}
export interface ScriptRunner {
  // Runs the commands in order in `cwd`, stopping at the first failure, and resolves when they end.
  run(request: { title: string; cwd: string; env: Record<string, string>; commands: string[] }): Promise<ScriptRun>;
}
export interface ProjectStore { list(): Promise<string[]>; add(path: string): Promise<void>; remove(path: string): Promise<void> }
export interface WorkspaceFolders extends ChangeSource { folders(): string[] }
// Falls back to the input when the path cannot be resolved.
export interface PathResolver { realpath(path: string): Promise<string> }
export type TerminalLocation = 'panel' | 'editor';
export type DeleteBranchPolicy = 'ask' | 'always' | 'never';
export interface Settings extends ChangeSource {
  terminalLocation(): Promise<TerminalLocation>;
  // repoPath lets per-project launchCommands override launchCommand for that project.
  agents(repoPath?: string): Promise<AgentDefinition[]>;
  // Parse errors for agents, reported separately from the valid entries.
  agentErrors(repoPath?: string): Promise<string[]>;
  pollIntervalMs(): Promise<number>;
  deleteBranchOnRemove(): Promise<DeleteBranchPolicy>;
}
// `command` is typed and executed in the new terminal after it opens.
export interface TerminalOpener { open(request: { name: string; cwd: string; location: TerminalLocation; maximizePanel: boolean; command?: string }): Promise<void> }
export interface TerminalSnapshot { id: string; name: string; shellPid?: number; shellIntegrationCwd?: string; creationCwd?: string }
export interface TerminalGateway extends ChangeSource {
  list(): Promise<TerminalSnapshot[]>;
  focus(terminalId: string): boolean;
  count(): number;
  // Closing a terminal that is already gone is a no-op.
  dispose(terminalId: string): void;
}
export interface ProcessSnapshotProvider { snapshot(): Promise<ProcessInfo[]> }
// Canonical paths; pids that cannot be resolved are omitted.
// CPU time (user + system) per pid; pids that cannot be read are omitted.
export interface CpuTimeReader { cpuSecondsOf(pids: number[]): Promise<Map<number, number>> }
export interface CwdResolver { cwdOf(pids: number[]): Promise<Map<number, string>> }
