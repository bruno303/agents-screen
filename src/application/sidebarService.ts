import { mergeProjects, type Project, type ProjectSource } from '../domain/project';
import { buildSidebarModel, type AgentTerminal, type GenericTerminal, type SidebarModel } from '../domain/sidebarModel';
import type { Worktree } from '../domain/worktree';
import { NotAGitRepositoryError } from './errors';
import type { DetectAgentTerminals, DetectionTrace } from './useCases/detectAgentTerminals';
import type { ChangeSource, Disposable, GitGateway, Logger, PathResolver, ProjectStore, WorkspaceFolders } from './ports';

const MAX_IN_FLIGHT = 4;

interface Loaded { project: Project; worktrees: Worktree[]; error?: string }

export class SidebarService implements ChangeSource {
  private model: SidebarModel = { projects: [], agentCount: 0 };
  private serialized = JSON.stringify(this.model);
  private readonly listeners = new Set<() => void>();
  private readonly worktreeRuns = coalesced(() => this.loadWorktrees());
  private readonly agentRuns = coalesced(() => this.loadAgents());
  // Kept apart so a failed refresh of one side never discards the other's last good data.
  private loaded: Loaded[] = [];
  private agents: AgentTerminal[] = [];
  private others: GenericTerminal[] = [];
  private trace: DetectionTrace | undefined;

  constructor(
    private readonly deps: {
      store: ProjectStore;
      workspace: WorkspaceFolders;
      git: GitGateway;
      paths: PathResolver;
      logger: Logger;
      // Optional so worktree-only consumers need no terminal plumbing.
      detect?: DetectAgentTerminals;
    },
  ) {}

  current(): SidebarModel { return this.model; }
  hasProjects(): boolean { return this.model.projects.length > 0; }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }

  // Calls during a run collapse into a single trailing run.
  refreshWorktrees(): Promise<void> {
    return this.worktreeRuns();
  }

  refreshAgents(): Promise<void> {
    return this.agentRuns();
  }

  lastTrace(): DetectionTrace | undefined { return this.trace; }

  private async loadWorktrees(): Promise<void> {
    try {
      const { store, workspace } = this.deps;
      const candidates: { path: string; source: ProjectSource }[] = [
        ...(await store.list()).map((path) => ({ path, source: 'registry' as const })),
        ...workspace.folders().map((path) => ({ path, source: 'workspace' as const })),
      ];
      const loaded = await mapLimit(candidates, MAX_IN_FLIGHT, (c) => this.load(c.path, c.source));
      const entries = loaded.filter((l): l is Loaded => l !== undefined);

      const bySource = (s: ProjectSource) => entries.filter((e) => e.project.source === s);
      const merged = mergeProjects(bySource('registry').map((e) => e.project), bySource('workspace').map((e) => e.project));
      this.loaded = merged.map((project) => entries.find((e) => e.project === project) as Loaded);
      this.publish();
    } catch (e) {
      this.deps.logger.error(`Refreshing worktrees failed: ${errorText(e)}`);
    }
  }

  private async loadAgents(): Promise<void> {
    const { detect, logger } = this.deps;
    if (!detect) return;
    try {
      const result = await detect.execute();
      this.trace = result.trace;
      this.agents = result.detected;
      this.others = result.others;
      this.publish();
    } catch (e) {
      // Keep the previous agents: a transient `ps` failure must not blank the view.
      logger.error(`Detecting agents failed: ${errorText(e)}`);
    }
  }

  private publish(): void {
    const next = buildSidebarModel({ projects: this.loaded, agentTerminals: this.agents, genericTerminals: this.others });
    const serialized = JSON.stringify(next);
    if (serialized === this.serialized) return;
    this.model = next;
    this.serialized = serialized;
    for (const l of [...this.listeners]) {
      try { l(); } catch (e) { this.deps.logger.error(`Sidebar listener failed: ${errorText(e)}`); }
    }
  }

  private async load(path: string, source: ProjectSource): Promise<Loaded | undefined> {
    const { git, paths, logger } = this.deps;
    try {
      const worktrees = await git.listWorktrees(path);
      const primary = worktrees[0];
      if (!primary) throw new Error('git reported no worktrees');
      return { project: { path: primary.path, realPath: primary.realPath, source }, worktrees };
    } catch (e) {
      const notRepo = e instanceof NotAGitRepositoryError;
      // A workspace folder that is not a repository is just a folder.
      if (source === 'workspace' && notRepo) return undefined;
      if (!notRepo) logger.warn(`Listing worktrees for ${path} failed: ${errorText(e)}`);
      const realPath = await paths.realpath(path).catch(() => path);
      return {
        project: { path, realPath, source },
        worktrees: [],
        error: notRepo ? 'Not a git repository' : errorText(e),
      };
    }
  }
}

function coalesced(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let rerun = false;
  const shouldRerun = (): boolean => rerun;
  return () => {
    if (running) {
      rerun = true;
      return running;
    }
    const current = (async () => {
      try {
        do {
          rerun = false;
          await run();
        } while (shouldRerun());
      } finally {
        running = undefined;
      }
    })();
    running = current;
    return current;
  };
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  const entries = items.entries();
  const worker = async (): Promise<void> => {
    for (;;) {
      const entry = entries.next();
      if (entry.done) return;
      const [i, item] = entry.value;
      results[i] = await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
