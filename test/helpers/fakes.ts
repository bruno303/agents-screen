import { NotAGitRepositoryError } from '../../src/application/errors';
import type {
  BranchDeletion, CpuTimeReader, DeleteBranchPolicy, CwdResolver, Disposable, GitGateway, Logger, PathResolver, ProcessSnapshotProvider, ProjectStore, Settings, TerminalGateway,
  TerminalLocation, TerminalOpener, TerminalSnapshot, WorkspaceFolders, RepoRefs, ScriptConfigSource, ScriptRun, ScriptRunner, WorktreeCreation, WorktreeWriter,
} from '../../src/application/ports';
import { DEFAULT_AGENTS, type AgentDefinition } from '../../src/domain/agents';
import type { ProcessInfo } from '../../src/domain/processes';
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
  refs: RepoRefs = { localBranches: ['main'], remoteBranches: [] };
  // name -> message; any other name is valid.
  invalidNames = new Map<string, string>();
  validated: string[] = [];
  async listRefs(_repoPath: string): Promise<RepoRefs> { return this.refs; }
  // branch -> result per attempt; absent means `deleted`.
  branchResults = new Map<string, BranchDeletion>();
  deletedBranches: { repoPath: string; branch: string; force: boolean }[] = [];
  async deleteBranch(repoPath: string, branch: string, options: { force: boolean }): Promise<BranchDeletion> {
    this.deletedBranches.push({ repoPath, branch, force: options.force });
    const result = this.branchResults.get(branch) ?? { status: 'deleted' as const };
    // A forced attempt succeeds, as in git.
    return options.force && result.status === 'notMerged' ? { status: 'deleted' } : result;
  }
  // Worktree paths with uncommitted changes; `statusFailure` makes the check itself fail.
  dirty = new Set<string>();
  statusFailure: Error | undefined;
  async hasChanges(worktreePath: string): Promise<boolean> {
    if (this.statusFailure) throw this.statusFailure;
    return this.dirty.has(worktreePath);
  }
  async validateBranchName(_repoPath: string, name: string): Promise<string | undefined> {
    this.validated.push(name);
    return this.invalidNames.get(name);
  }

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

export class FakeWriter implements WorktreeWriter {
  created: ({ repoPath: string } & WorktreeCreation)[] = [];
  removed: { repoPath: string; worktreePath: string; label: string; force: boolean }[] = [];
  error: Error | undefined;
  async create(repoPath: string, request: WorktreeCreation): Promise<string> {
    if (this.error) throw this.error;
    this.created.push({ repoPath, ...request });
    return `${repoPath}.worktrees/${request.branch.replaceAll('/', '-')}`;
  }
  async remove(repoPath: string, worktreePath: string, label: string, force: boolean): Promise<void> {
    if (this.error) throw this.error;
    this.removed.push({ repoPath, worktreePath, label, force });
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
  opened: { name: string; cwd: string; location: TerminalLocation; maximizePanel: boolean }[] = [];
  async open(request: { name: string; cwd: string; location: TerminalLocation; maximizePanel: boolean }): Promise<void> { this.opened.push(request); }
}

export class FakeSettings extends Emitter implements Settings {
  location: TerminalLocation = 'panel';
  agentDefs: AgentDefinition[] = DEFAULT_AGENTS.map((a) => ({ ...a }));
  pollMs = 3000;
  deletePolicy: DeleteBranchPolicy = 'ask';
  terminalLocation(): TerminalLocation { return this.location; }
  agents(): AgentDefinition[] { return this.agentDefs; }
  pollIntervalMs(): number { return this.pollMs; }
  deleteBranchOnRemove(): DeleteBranchPolicy { return this.deletePolicy; }
}

export class FakeProcessSnapshot implements ProcessSnapshotProvider {
  calls = 0;
  error: Error | undefined;
  constructor(public processes: ProcessInfo[] = []) {}
  async snapshot(): Promise<ProcessInfo[]> {
    this.calls++;
    if (this.error) throw this.error;
    return this.processes;
  }
}

export class FakeCpuTimeReader implements CpuTimeReader {
  constructor(public seconds = new Map<number, number>()) {}
  async cpuSecondsOf(pids: number[]): Promise<Map<number, number>> {
    return new Map(pids.flatMap((pid) => (this.seconds.has(pid) ? [[pid, this.seconds.get(pid) as number] as [number, number]] : [])));
  }
}

export class FakeCwdResolver implements CwdResolver {
  calls: number[][] = [];
  constructor(public cwds = new Map<number, string>()) {}
  async cwdOf(pids: number[]): Promise<Map<number, string>> {
    this.calls.push([...pids]);
    return new Map(pids.flatMap((pid) => (this.cwds.has(pid) ? [[pid, this.cwds.get(pid) as string] as [number, string]] : [])));
  }
}

export class FakeTerminalGateway extends Emitter implements TerminalGateway {
  focused: string[] = [];
  disposed: string[] = [];
  constructor(public terminals: TerminalSnapshot[] = []) { super(); }
  async list(): Promise<TerminalSnapshot[]> { return this.terminals; }
  focus(terminalId: string): boolean {
    this.focused.push(terminalId);
    return this.terminals.some((t) => t.id === terminalId);
  }
  count(): number { return this.terminals.length; }
  dispose(terminalId: string): void { this.disposed.push(terminalId); }
}

export class MemoryLogger implements Logger {
  infos: string[] = [];
  warns: string[] = [];
  errors: string[] = [];
  info(m: string): void { this.infos.push(m); }
  warn(m: string): void { this.warns.push(m); }
  error(m: string): void { this.errors.push(m); }
}

export class FakeScriptConfig implements ScriptConfigSource {
  constructor(public text: string | undefined = undefined, public readError: Error | undefined = undefined) {}
  created: string[] = [];
  location(): string { return '/cfg/scripts.json'; }
  async readText(): Promise<string | undefined> {
    if (this.readError) throw this.readError;
    return this.text;
  }
  async ensureExists(template: string): Promise<string> {
    this.created.push(template);
    return this.location();
  }
}

export class FakeScriptRunner implements ScriptRunner {
  runs: Parameters<ScriptRunner['run']>[0][] = [];
  result: ScriptRun = { exitCode: 0 };
  error: Error | undefined;
  async run(request: Parameters<ScriptRunner['run']>[0]): Promise<ScriptRun> {
    this.runs.push(request);
    if (this.error) throw this.error;
    return this.result;
  }
}
