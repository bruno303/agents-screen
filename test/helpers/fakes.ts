import { NotAGitRepositoryError } from '../../src/application/errors';
import type {
  BranchDeletion, CpuTimeReader, DeleteBranchPolicy, CwdResolver, Disposable, GitGateway, Logger, PathResolver, ProcessSnapshotProvider, ProjectStore, Settings, TerminalGateway,
  TerminalLocation, TerminalOpener, TerminalSnapshot, WorkspaceFolders, RepoRefs, ScriptConfigSource, ScriptRun, ScriptRunner, WorktreeCreation, WorktreeWriter,
} from '../../src/application/ports';
import type { TerminalPolicy } from '../../src/application/useCases/terminalPolicy';
import { DEFAULT_AGENTS, type AgentDefinition } from '../../src/domain/agents';
import type { ProcessInfo } from '../../src/domain/processes';
import type { Worktree } from '../../src/domain/worktree';

export function wt(path: string, opts: Partial<Worktree> = {}): Worktree {
  return { path, realPath: path, detached: false, bare: false, locked: false, prunable: false, isPrimary: false, branch: 'main', ...opts };
}

// A maximize-policy stub that records the repo paths it was asked about.
export function policyReturning(value: boolean): { policy: Pick<TerminalPolicy, 'maximizePanelOnOpen'>; calls: string[] } {
  const calls: string[] = [];
  const policy: Pick<TerminalPolicy, 'maximizePanelOnOpen'> = {
    maximizePanelOnOpen(repoPath: string) { calls.push(repoPath); return Promise.resolve(value); },
  };
  return { policy, calls };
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
  listRefs(_repoPath: string): Promise<RepoRefs> { return Promise.resolve(this.refs); }
  // branch -> result per attempt; absent means `deleted`.
  branchResults = new Map<string, BranchDeletion>();
  deletedBranches: { repoPath: string; branch: string; force: boolean }[] = [];
  deleteBranch(repoPath: string, branch: string, options: { force: boolean }): Promise<BranchDeletion> {
    this.deletedBranches.push({ repoPath, branch, force: options.force });
    const result = this.branchResults.get(branch) ?? { status: 'deleted' as const };
    // A forced attempt succeeds, as in git.
    const outcome: BranchDeletion = options.force && result.status === 'notMerged' ? { status: 'deleted' } : result;
    return Promise.resolve(outcome);
  }
  // Worktree paths with uncommitted changes; `statusFailure` makes the check itself fail.
  dirty = new Set<string>();
  statusFailure: Error | undefined;
  hasChanges(worktreePath: string): Promise<boolean> {
    if (this.statusFailure) return Promise.reject(this.statusFailure);
    return Promise.resolve(this.dirty.has(worktreePath));
  }
  validateBranchName(_repoPath: string, name: string): Promise<string | undefined> {
    this.validated.push(name);
    return Promise.resolve(this.invalidNames.get(name));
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
  create(repoPath: string, request: WorktreeCreation): Promise<string> {
    if (this.error) return Promise.reject(this.error);
    this.created.push({ repoPath, ...request });
    return Promise.resolve(`${repoPath}.worktrees/${request.branch.replaceAll('/', '-')}`);
  }
  remove(repoPath: string, worktreePath: string, label: string, force: boolean): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    this.removed.push({ repoPath, worktreePath, label, force });
    return Promise.resolve();
  }
}

export class FakeStore implements ProjectStore {
  constructor(public paths: string[] = []) {}
  list(): Promise<string[]> { return Promise.resolve([...this.paths]); }
  add(path: string): Promise<void> { this.paths.push(path); return Promise.resolve(); }
  remove(path: string): Promise<void> { this.paths = this.paths.filter((p) => p !== path); return Promise.resolve(); }
}

export class FakeWorkspace extends Emitter implements WorkspaceFolders {
  constructor(public list: string[] = []) { super(); }
  folders(): string[] { return [...this.list]; }
}

export class FakePaths implements PathResolver {
  constructor(private readonly map: Record<string, string> = {}) {}
  realpath(path: string): Promise<string> { return Promise.resolve(this.map[path] ?? path); }
}

export class FakeTerminals implements TerminalOpener {
  // Requests recorded exactly as passed; an absent `command` stays absent (exactOptionalPropertyTypes).
  opened: { name: string; cwd: string; location: TerminalLocation; maximizePanel: boolean; command?: string }[] = [];
  open(request: { name: string; cwd: string; location: TerminalLocation; maximizePanel: boolean; command?: string }): Promise<void> { this.opened.push(request); return Promise.resolve(); }
}

export class FakeSettings extends Emitter implements Settings {
  location: TerminalLocation = 'panel';
  agentDefs: AgentDefinition[] = DEFAULT_AGENTS.map((a) => ({ ...a }));
  configErrors: string[] = [];
  pollMs = 3000;
  deletePolicy: DeleteBranchPolicy = 'ask';
  agentPaths: (string | undefined)[] = [];
  terminalLocation(): Promise<TerminalLocation> { return Promise.resolve(this.location); }
  agents(repoPath?: string): Promise<AgentDefinition[]> {
    this.agentPaths.push(repoPath);
    return Promise.resolve(this.agentDefs);
  }
  agentErrors(): Promise<string[]> { return Promise.resolve([...this.configErrors]); }
  pollIntervalMs(): Promise<number> { return Promise.resolve(this.pollMs); }
  deleteBranchOnRemove(): Promise<DeleteBranchPolicy> { return Promise.resolve(this.deletePolicy); }
}

export class FakeProcessSnapshot implements ProcessSnapshotProvider {
  calls = 0;
  error: Error | undefined;
  constructor(public processes: ProcessInfo[] = []) {}
  snapshot(): Promise<ProcessInfo[]> {
    this.calls++;
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(this.processes);
  }
}

export class FakeCpuTimeReader implements CpuTimeReader {
  constructor(public seconds = new Map<number, number>()) {}
  cpuSecondsOf(pids: number[]): Promise<Map<number, number>> {
    return Promise.resolve(new Map(pids.flatMap((pid) => (this.seconds.has(pid) ? [[pid, this.seconds.get(pid) as number] as [number, number]] : []))));
  }
}

export class FakeCwdResolver implements CwdResolver {
  calls: number[][] = [];
  constructor(public cwds = new Map<number, string>()) {}
  cwdOf(pids: number[]): Promise<Map<number, string>> {
    this.calls.push([...pids]);
    return Promise.resolve(new Map(pids.flatMap((pid) => (this.cwds.has(pid) ? [[pid, this.cwds.get(pid) as string] as [number, string]] : []))));
  }
}

export class FakeTerminalGateway extends Emitter implements TerminalGateway {
  focused: string[] = [];
  disposed: string[] = [];
  constructor(public terminals: TerminalSnapshot[] = []) { super(); }
  list(): Promise<TerminalSnapshot[]> { return Promise.resolve(this.terminals); }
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
  constructor(public text?: string, public readError?: Error) {}
  created: string[] = [];
  private readonly listeners = new Set<() => void>();
  location(): string { return '/cfg/scripts.json'; }
  readText(): Promise<string | undefined> {
    if (this.readError) return Promise.reject(this.readError);
    return Promise.resolve(this.text);
  }
  ensureExists(template: string): Promise<string> {
    this.created.push(template);
    return Promise.resolve(this.location());
  }
  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }
  fire(): void { for (const listener of [...this.listeners]) listener(); }
  listenerCount(): number { return this.listeners.size; }
}

export class FakeScriptRunner implements ScriptRunner {
  runs: Parameters<ScriptRunner['run']>[0][] = [];
  result: ScriptRun = { exitCode: 0 };
  error: Error | undefined;
  run(request: Parameters<ScriptRunner['run']>[0]): Promise<ScriptRun> {
    this.runs.push(request);
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(this.result);
  }
}
