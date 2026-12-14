import { mergeProjects, type Project, type ProjectSource } from '../domain/project';
import { buildSidebarModel, type SidebarModel } from '../domain/sidebarModel';
import type { Worktree } from '../domain/worktree';
import { NotAGitRepositoryError } from './errors';
import type { ChangeSource, Disposable, GitGateway, Logger, PathResolver, ProjectStore, WorkspaceFolders } from './ports';

const MAX_IN_FLIGHT = 4;

interface Loaded { project: Project; worktrees: Worktree[]; error?: string }

export class SidebarService implements ChangeSource {
  private model: SidebarModel = { projects: [], unassigned: [], agentCount: 0 };
  private serialized = JSON.stringify(this.model);
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | undefined;
  private rerun = false;

  constructor(
    private readonly deps: {
      store: ProjectStore;
      workspace: WorkspaceFolders;
      git: GitGateway;
      paths: PathResolver;
      logger: Logger;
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
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.rerun = false;
          await this.runOnce();
        } while (this.rerun);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  private async runOnce(): Promise<void> {
    try {
      const { store, workspace, logger } = this.deps;
      const candidates: { path: string; source: ProjectSource }[] = [
        ...(await store.list()).map((path) => ({ path, source: 'registry' as const })),
        ...workspace.folders().map((path) => ({ path, source: 'workspace' as const })),
      ];
      const loaded = await mapLimit(candidates, MAX_IN_FLIGHT, (c) => this.load(c.path, c.source));
      const entries = loaded.filter((l): l is Loaded => l !== undefined);

      const bySource = (s: ProjectSource) => entries.filter((e) => e.project.source === s);
      const merged = mergeProjects(bySource('registry').map((e) => e.project), bySource('workspace').map((e) => e.project));
      const projects = merged.map((project) => {
        const entry = entries.find((e) => e.project === project) as Loaded;
        return entry;
      });

      const next = buildSidebarModel({ projects, agentTerminals: [] });
      const serialized = JSON.stringify(next);
      if (serialized === this.serialized) return;
      this.model = next;
      this.serialized = serialized;
      for (const l of [...this.listeners]) {
        try { l(); } catch (e) { logger.error(`Sidebar listener failed: ${errorText(e)}`); }
      }
    } catch (e) {
      this.deps.logger.error(`Refreshing worktrees failed: ${errorText(e)}`);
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

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
