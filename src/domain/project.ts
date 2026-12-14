import { basename } from './paths';

export type ProjectSource = 'registry' | 'workspace';

// path = primary working tree (or bare repo dir)
export interface Project {
  path: string;
  realPath: string;
  source: ProjectSource;
}

export function projectName(p: Project): string {
  return basename(p.path);
}

export function mergeProjects(registry: readonly Project[], workspace: readonly Project[]): Project[] {
  const seen = new Set<string>();
  const merged: Project[] = [];
  // Registry first so an explicitly added project keeps its source when the
  // same folder is also open in the workspace.
  for (const project of [...registry, ...workspace]) {
    if (seen.has(project.realPath)) continue;
    seen.add(project.realPath);
    merged.push(project);
  }
  return merged;
}
