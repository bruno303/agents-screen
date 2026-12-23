import { assignToWorktree } from './assignment';
import type { Project } from './project';
import { worktreeLabel, type Worktree } from './worktree';

import type { AgentActivity } from './agentActivity';

export interface AgentTerminal {
  terminalId: string;
  terminalName: string;
  agentId: string;
  agentLabel: string;
  pid: number;
  cwd?: string;
  // Absent until a second observation gives a CPU baseline.
  activity?: AgentActivity;
  cwdSource: 'process' | 'shell-integration' | 'creation-options' | 'none';
}
// A terminal in a worktree that runs no known agent; listed so the user can find it, never counted.
export interface GenericTerminal {
  terminalId: string;
  terminalName: string;
  cwd?: string;
  cwdSource: AgentTerminal['cwdSource'];
}
export interface WorktreeNode { worktree: Worktree; agents: AgentTerminal[]; terminals: GenericTerminal[] }
export interface ProjectNode { project: Project; worktrees: WorktreeNode[]; error?: string }
export interface SidebarModel { projects: ProjectNode[]; agentCount: number }

function compareWorktrees(a: Worktree, b: Worktree): number {
  if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
  const la = worktreeLabel(a).toLowerCase();
  const lb = worktreeLabel(b).toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

// Terminals outside every listed worktree are dropped, so they never reach the view.
export function buildSidebarModel(input: {
  projects: { project: Project; worktrees: Worktree[]; error?: string }[];
  agentTerminals: AgentTerminal[];
  genericTerminals: GenericTerminal[];
}): SidebarModel {
  const projects: ProjectNode[] = input.projects.map(({ project, worktrees, error }) => {
    const node: ProjectNode = {
      project,
      worktrees: error ? [] : [...worktrees].sort(compareWorktrees).map((worktree) => ({ worktree, agents: [], terminals: [] })),
    };
    if (error) node.error = error;
    return node;
  });

  // Assign across all projects at once so a linked worktree nested inside
  // another project's checkout wins by longest prefix.
  const allNodes = projects.flatMap((p) => p.worktrees.map((node) => ({ node, realPath: node.worktree.realPath })));
  let agentCount = 0;
  for (const terminal of input.agentTerminals) {
    const target = terminal.cwd ? assignToWorktree(terminal.cwd, allNodes) : undefined;
    if (!target) continue;
    target.node.agents.push(terminal);
    agentCount++;
  }
  for (const terminal of input.genericTerminals) {
    const target = terminal.cwd ? assignToWorktree(terminal.cwd, allNodes) : undefined;
    target?.node.terminals.push(terminal);
  }

  return { projects, agentCount };
}
