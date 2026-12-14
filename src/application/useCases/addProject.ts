import type { GitGateway, PathResolver, ProjectStore } from '../ports';

export class AddProject {
  constructor(private readonly deps: { git: GitGateway; store: ProjectStore; paths: PathResolver }) {}

  async execute(folder: string): Promise<{ projectPath: string; added: boolean }> {
    const { git, store, paths } = this.deps;
    const worktrees = await git.listWorktrees(folder);
    const primary = worktrees[0];
    if (!primary) throw new Error(`git reported no worktrees for ${folder}`);

    // Compare real paths so a symlinked entry does not register the repo twice.
    const existing = await Promise.all((await store.list()).map((p) => paths.realpath(p)));
    if (existing.includes(primary.realPath)) return { projectPath: primary.path, added: false };

    await store.add(primary.path);
    return { projectPath: primary.path, added: true };
  }
}
