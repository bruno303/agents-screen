import { describe, expect, it } from 'vitest';
import { mergeProjects, projectName, type Project } from '../../src/domain/project';

const p = (path: string, source: Project['source'], realPath = path): Project => ({ path, realPath, source });

describe('project', () => {
  it('projectName is the basename', () => {
    expect(projectName(p('/a/repo', 'registry'))).toBe('repo');
  });
  it('merges deduping by realPath, registry wins, order registry then workspace', () => {
    const merged = mergeProjects(
      [p('/a', 'registry'), p('/link/b', 'registry', '/b')],
      [p('/b', 'workspace'), p('/c', 'workspace'), p('/a', 'workspace')],
    );
    expect(merged.map((x) => [x.path, x.source])).toEqual([
      ['/a', 'registry'],
      ['/link/b', 'registry'],
      ['/c', 'workspace'],
    ]);
  });
});
