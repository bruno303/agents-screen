import { describe, expect, it } from 'vitest';
import type { Project } from '../../src/domain/project';
import { buildSidebarModel, type AgentTerminal } from '../../src/domain/sidebarModel';
import type { Worktree } from '../../src/domain/worktree';

const wt = (path: string, branch: string | undefined, isPrimary = false): Worktree => ({
  path, realPath: path, branch, detached: false, bare: false, locked: false, prunable: false, isPrimary,
});
const proj = (path: string): Project => ({ path, realPath: path, source: 'registry' });
const term = (id: string, cwd?: string): AgentTerminal => ({
  terminalId: id, terminalName: id, agentId: 'claude', agentLabel: 'Claude Code', pid: 1, cwd, cwdSource: cwd ? 'process' : 'none',
});

describe('buildSidebarModel', () => {
  it('sorts primary first, then label case-insensitively, then path', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r-b', 'Beta'), wt('/r-z2', 'zed'), wt('/r-z1', 'zed'), wt('/r', 'main', true), wt('/r-a', 'alpha')] }],
      agentTerminals: [],
    });
    expect(m.projects[0].worktrees.map((n) => n.worktree.path)).toEqual(['/r', '/r-a', '/r-b', '/r-z1', '/r-z2']);
  });
  it('assigns by longest prefix across projects and keeps input order', () => {
    const m = buildSidebarModel({
      projects: [
        { project: proj('/r'), worktrees: [wt('/r', 'main', true)] },
        { project: proj('/r/nested'), worktrees: [wt('/r/nested', 'n', true)] },
      ],
      agentTerminals: [term('a', '/r/x'), term('b', '/r/nested/y'), term('c', '/r/z')],
    });
    expect(m.projects[0].worktrees[0].agents.map((t) => t.terminalId)).toEqual(['a', 'c']);
    expect(m.projects[1].worktrees[0].agents.map((t) => t.terminalId)).toEqual(['b']);
    expect(m.unassigned).toEqual([]);
    expect(m.agentCount).toBe(3);
  });
  it('puts terminals without cwd or match in unassigned', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)] }],
      agentTerminals: [term('a'), term('b', '/elsewhere'), term('c', '/r')],
    });
    expect(m.unassigned.map((t) => t.terminalId)).toEqual(['a', 'b']);
    expect(m.agentCount).toBe(3);
  });
  it('a project with an error has no worktrees', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)], error: 'boom' }],
      agentTerminals: [term('a', '/r')],
    });
    expect(m.projects[0].worktrees).toEqual([]);
    expect(m.projects[0].error).toBe('boom');
    expect(m.unassigned).toHaveLength(1);
  });
});
