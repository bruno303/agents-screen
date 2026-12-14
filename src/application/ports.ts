import type { AgentDefinition } from '../domain/agents';
import type { ProcessInfo } from '../domain/processes';
import type { Worktree } from '../domain/worktree';

export interface Disposable { dispose(): void }
export interface ChangeSource { onDidChange(listener: () => void): Disposable }
export interface Logger { info(m: string): void; warn(m: string): void; error(m: string): void }

export interface GitGateway {
  // Primary first; throws NotAGitRepositoryError | GitCommandError.
  listWorktrees(path: string): Promise<Worktree[]>;
  listRefs(repoPath: string): Promise<RepoRefs>;
  // A message when the name cannot be used for a new branch, else undefined.
  validateBranchName(repoPath: string, name: string): Promise<string | undefined>;
}
export interface RepoRefs { localBranches: string[]; remoteBranches: string[]; defaultRef?: string }
export interface WorktreeWriter {
  // Resolves to the path of the created worktree.
  create(repoPath: string, request: { branch: string; base: string }): Promise<string>;
  remove(repoPath: string, worktreePath: string, label: string): Promise<void>;
}
export interface ProjectStore { list(): Promise<string[]>; add(path: string): Promise<void>; remove(path: string): Promise<void> }
export interface WorkspaceFolders extends ChangeSource { folders(): string[] }
// Falls back to the input when the path cannot be resolved.
export interface PathResolver { realpath(path: string): Promise<string> }
export type TerminalLocation = 'panel' | 'editor';
export interface Settings extends ChangeSource {
  terminalLocation(): TerminalLocation;
  agents(): AgentDefinition[];
  pollIntervalMs(): number;
}
export interface TerminalOpener { open(request: { name: string; cwd: string; location: TerminalLocation }): void }
export interface TerminalSnapshot { id: string; name: string; shellPid?: number; shellIntegrationCwd?: string; creationCwd?: string }
export interface TerminalGateway extends ChangeSource { list(): Promise<TerminalSnapshot[]>; focus(terminalId: string): boolean; count(): number }
export interface ProcessSnapshotProvider { snapshot(): Promise<ProcessInfo[]> }
// Canonical paths; pids that cannot be resolved are omitted.
export interface CwdResolver { cwdOf(pids: number[]): Promise<Map<number, string>> }
