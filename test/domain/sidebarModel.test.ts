import { describe, expect, it } from 'vitest';
import type { Project } from '../../src/domain/project';
import { buildSidebarModel, type AgentTerminal, type GenericTerminal } from '../../src/domain/sidebarModel';
import type { Worktree } from '../../src/domain/worktree';

const wt = (path: string, branch: string | undefined, isPrimary = false): Worktree => ({
  path, realPath: path, detached: false, bare: false, locked: false, prunable: false, isPrimary,
  ...(branch === undefined ? {} : { branch }),
});
const proj = (path: string): Project => ({ path, realPath: path, source: 'registry' });
const term = (id: string, cwd?: string): AgentTerminal => ({
  terminalId: id, terminalName: id, agentId: 'claude', agentLabel: 'Claude Code', pid: 1, cwdSource: cwd ? 'process' : 'none',
  ...(cwd === undefined ? {} : { cwd }),
});
const generic = (id: string, cwd?: string): GenericTerminal => ({
  terminalId: id, terminalName: id, cwdSource: cwd ? 'process' : 'none',
  ...(cwd === undefined ? {} : { cwd }),
});

describe('buildSidebarModel', () => {
  it('sorts primary first, then label case-insensitively, then path', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r-b', 'Beta'), wt('/r-z2', 'zed'), wt('/r-z1', 'zed'), wt('/r', 'main', true), wt('/r-a', 'alpha')] }],
      agentTerminals: [],
      genericTerminals: [],
    });
    expect(m.projects[0]?.worktrees.map((n) => n.worktree.path)).toEqual(['/r', '/r-a', '/r-b', '/r-z1', '/r-z2']);
  });
  it('assigns by longest prefix across projects and keeps input order', () => {
    const m = buildSidebarModel({
      projects: [
        { project: proj('/r'), worktrees: [wt('/r', 'main', true)] },
        { project: proj('/r/nested'), worktrees: [wt('/r/nested', 'n', true)] },
      ],
      agentTerminals: [term('a', '/r/x'), term('b', '/r/nested/y'), term('c', '/r/z')],
      genericTerminals: [],
    });
    expect(m.projects[0]?.worktrees[0]?.agents.map((t) => t.terminalId)).toEqual(['a', 'c']);
    expect(m.projects[1]?.worktrees[0]?.agents.map((t) => t.terminalId)).toEqual(['b']);
    expect(m.agentCount).toBe(3);
  });
  it('drops agents without cwd or outside every worktree and counts only assigned ones', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)] }],
      agentTerminals: [term('a'), term('b', '/elsewhere'), term('c', '/r')],
      genericTerminals: [],
    });
    expect(m.projects[0]?.worktrees[0]?.agents.map((t) => t.terminalId)).toEqual(['c']);
    expect(m.agentCount).toBe(1);
  });
  it('attributes generic terminals to the deepest worktree and drops outside ones', () => {
    const m = buildSidebarModel({
      projects: [
        { project: proj('/r'), worktrees: [wt('/r', 'main', true), wt('/r/feat', 'feat')] },
      ],
      agentTerminals: [],
      genericTerminals: [generic('g1', '/r/feat/src'), generic('g2', '/r/other'), generic('g3'), generic('g4', '/elsewhere')],
    });
    expect(m.projects[0]?.worktrees[0]?.terminals.map((t) => t.terminalId)).toEqual(['g2']);
    expect(m.projects[0]?.worktrees[1]?.terminals.map((t) => t.terminalId)).toEqual(['g1']);
  });
  it('does not count generic terminals in agentCount', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)] }],
      agentTerminals: [],
      genericTerminals: [generic('g', '/r')],
    });
    expect(m.agentCount).toBe(0);
    expect(m.projects[0]?.worktrees[0]?.terminals).toHaveLength(1);
  });
  it('keeps agents and generic terminals of one worktree in separate lists', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)] }],
      agentTerminals: [term('a', '/r')],
      genericTerminals: [generic('g', '/r')],
    });
    const node = m.projects[0]?.worktrees[0];
    expect(node?.agents.map((t) => t.terminalId)).toEqual(['a']);
    expect(node?.terminals.map((t) => t.terminalId)).toEqual(['g']);
  });
  it('keeps an agent running outside every worktree with its shell', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)] }],
      agentTerminals: [{ ...term('a', '/tmp'), shellCwd: '/r/src' }],
      genericTerminals: [],
    });
    expect(m.projects[0]?.worktrees[0]?.agents.map((t) => t.terminalId)).toEqual(['a']);
    expect(m.agentCount).toBe(1);
  });
  it('a project with an error has no worktrees and its terminals are dropped', () => {
    const m = buildSidebarModel({
      projects: [{ project: proj('/r'), worktrees: [wt('/r', 'main', true)], error: 'boom' }],
      agentTerminals: [term('a', '/r')],
      genericTerminals: [generic('g', '/r')],
    });
    expect(m.projects[0]?.worktrees).toEqual([]);
    expect(m.projects[0]?.error).toBe('boom');
    expect(m.agentCount).toBe(0);
  });
});
