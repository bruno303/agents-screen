import type { Worktree } from '../domain/worktree';

export interface Disposable { dispose(): void }
export interface ChangeSource { onDidChange(listener: () => void): Disposable }
export interface Logger { info(m: string): void; warn(m: string): void; error(m: string): void }

export interface GitGateway {
  // Primary first; throws NotAGitRepositoryError | GitCommandError.
  listWorktrees(path: string): Promise<Worktree[]>;
}
export interface ProjectStore { list(): Promise<string[]>; add(path: string): Promise<void>; remove(path: string): Promise<void> }
export interface WorkspaceFolders extends ChangeSource { folders(): string[] }
// Falls back to the input when the path cannot be resolved.
export interface PathResolver { realpath(path: string): Promise<string> }
export type TerminalLocation = 'panel' | 'editor';
export interface Settings extends ChangeSource { terminalLocation(): TerminalLocation }
export interface TerminalOpener { open(request: { name: string; cwd: string; location: TerminalLocation }): void }
