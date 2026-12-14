import { NotAGitRepositoryError } from '../../src/application/errors';
import type {
  Disposable, GitGateway, Logger, PathResolver, ProjectStore, Settings, TerminalLocation, TerminalOpener, WorkspaceFolders,
} from '../../src/application/ports';
import type { Worktree } from '../../src/domain/worktree';

export function wt(path: string, opts: Partial<Worktree> = {}): Worktree {
  return { path, realPath: path, detached: false, bare: false, locked: false, prunable: false, isPrimary: false, branch: 'main', ...opts };
}

class Emitter {
  private readonly listeners = new Set<() => void>();
  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }
  fire(): void { for (const l of [...this.listeners]) l(); }
}

export class FakeGit implements GitGateway {
  // path -> worktrees (primary first); missing key => not a repository.
  repos = new Map<string, Worktree[]>();
  failures = new Map<string, Error>();
  calls: string[] = [];
  inFlight = 0;
  maxInFlight = 0;
  delayMs = 0;
  gate: Promise<void> | undefined;

  async listWorktrees(path: string): Promise<Worktree[]> {
    this.calls.push(path);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.gate) await this.gate;
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      const failure = this.failures.get(path);
      if (failure) throw failure;
      const list = this.repos.get(path);
      if (!list) throw new NotAGitRepositoryError(path);
      return list;
    } finally {
      this.inFlight--;
    }
  }
}

export class FakeStore implements ProjectStore {
  constructor(public paths: string[] = []) {}
  async list(): Promise<string[]> { return [...this.paths]; }
  async add(path: string): Promise<void> { this.paths.push(path); }
  async remove(path: string): Promise<void> { this.paths = this.paths.filter((p) => p !== path); }
}

export class FakeWorkspace extends Emitter implements WorkspaceFolders {
  constructor(public list: string[] = []) { super(); }
  folders(): string[] { return [...this.list]; }
}

export class FakePaths implements PathResolver {
  constructor(private readonly map: Record<string, string> = {}) {}
  async realpath(path: string): Promise<string> { return this.map[path] ?? path; }
}

export class FakeTerminals implements TerminalOpener {
  opened: { name: string; cwd: string; location: TerminalLocation }[] = [];
  open(request: { name: string; cwd: string; location: TerminalLocation }): void { this.opened.push(request); }
}

export class FakeSettings extends Emitter implements Settings {
  location: TerminalLocation = 'panel';
  terminalLocation(): TerminalLocation { return this.location; }
}

export class MemoryLogger implements Logger {
  infos: string[] = [];
  warns: string[] = [];
  errors: string[] = [];
  info(m: string): void { this.infos.push(m); }
  warn(m: string): void { this.warns.push(m); }
  error(m: string): void { this.errors.push(m); }
}
