import type { ProjectStore } from '../ports';

export class RemoveProject {
  constructor(private readonly deps: { store: ProjectStore }) {}

  execute(projectPath: string): Promise<void> {
    return this.deps.store.remove(projectPath);
  }
}
