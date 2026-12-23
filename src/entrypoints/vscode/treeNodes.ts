import type { AgentActivity } from '../../domain/agentActivity';
import { projectName } from '../../domain/project';
import { shortenHome } from '../../domain/paths';
import type { AgentTerminal, GenericTerminal, ProjectNode, SidebarModel, WorktreeNode } from '../../domain/sidebarModel';
import { worktreeLabel } from '../../domain/worktree';

// Nodes carry a snapshot of the model data they were built from; identity for
// VS Code comes from the ids produced by describeNode, never from references.
export type TreeNode =
  | { kind: 'project'; project: ProjectNode }
  | { kind: 'worktree'; project: ProjectNode; worktree: WorktreeNode }
  | { kind: 'agent'; terminal: AgentTerminal; parent: WorktreeParent }
  | { kind: 'terminal'; terminal: GenericTerminal; parent: WorktreeParent };

// Where a worktree's rows hang, so getParent works without searching by id.
export interface WorktreeParent { projectRealPath: string; worktreeRealPath: string }

export interface NodeDescriptor {
  id: string;
  label: string;
  description?: string;
  tooltip: string;
  icon: { id: string; color?: string; logo?: string };
  activity?: AgentActivity;
  contextValue: string;
  collapsible: 'none' | 'collapsed' | 'expanded';
  command?: { command: string; arguments: unknown[] };
}

function projectTreeNode(project: ProjectNode): TreeNode {
  return { kind: 'project', project };
}

function worktreeTreeNode(project: ProjectNode, worktree: WorktreeNode): TreeNode {
  return { kind: 'worktree', project, worktree };
}

export function buildTree(model: SidebarModel): TreeNode[] {
  return model.projects.map(projectTreeNode);
}

export function childrenOf(node: TreeNode, _model?: SidebarModel): TreeNode[] {
  switch (node.kind) {
    case 'project':
      return node.project.worktrees.map((worktree) => worktreeTreeNode(node.project, worktree));
    case 'worktree': {
      const parent = {
        projectRealPath: node.project.project.realPath,
        worktreeRealPath: node.worktree.worktree.realPath,
      };
      // Agents first: they are what the badge counts and what the user looks for.
      return [
        ...node.worktree.agents.map((terminal): TreeNode => ({ kind: 'agent', terminal, parent })),
        ...node.worktree.terminals.map((terminal): TreeNode => ({ kind: 'terminal', terminal, parent })),
      ];
    }
    case 'agent':
    case 'terminal':
      return [];
  }
}

export function parentOf(node: TreeNode, model: SidebarModel): TreeNode | undefined {
  switch (node.kind) {
    case 'project':
      return undefined;
    case 'worktree':
      return projectTreeNode(node.project);
    case 'agent':
    case 'terminal': {
      const { projectRealPath, worktreeRealPath } = node.parent;
      const project = model.projects.find((p) => p.project.realPath === projectRealPath);
      const worktree = project?.worktrees.find((w) => w.worktree.realPath === worktreeRealPath);
      return project && worktree ? worktreeTreeNode(project, worktree) : undefined;
    }
  }
}

export function nodeId(node: TreeNode): string {
  switch (node.kind) {
    case 'project':
      return `project:${node.project.project.realPath}`;
    case 'worktree':
      return `worktree:${node.project.project.realPath}:${node.worktree.worktree.realPath}`;
    case 'agent':
      return `agent:${node.terminal.terminalId}:${node.terminal.agentId}`;
    case 'terminal':
      return `terminal:${node.terminal.terminalId}`;
  }
}

function pluralAgents(count: number): string {
  return count === 1 ? '1 agent' : `${count} agents`;
}

// Built-in chart colors are theme-aware, so they stay readable in light and dark themes.
const AGENT_COLORS: Record<string, string> = { claude: 'charts.orange', opencode: 'charts.blue' };
// Agents with a logo in media/agents; others fall back to the colored codicon.
const AGENT_LOGOS = new Set(['claude', 'opencode']);

export function describeNode(node: TreeNode, ctx: { home: string }): NodeDescriptor {
  const id = nodeId(node);
  switch (node.kind) {
    case 'project': {
      const { project, error } = node.project;
      const shortPath = shortenHome(project.path, ctx.home);
      return {
        id,
        label: projectName(project),
        description: error ?? shortPath,
        tooltip: error ? `${project.path}\n${error}` : project.path,
        icon: error ? { id: 'warning', color: 'list.warningForeground' } : { id: 'repo', color: 'charts.blue' },
        contextValue: `${error ? 'projectError' : 'project'}.${project.source}`,
        collapsible: error ? 'none' : 'expanded',
      };
    }
    case 'worktree': {
      const { worktree, agents, terminals } = node.worktree;
      const parts: string[] = [];
      if (worktree.isPrimary) parts.push('primary');
      if (worktree.locked) parts.push('locked');
      if (worktree.prunable) parts.push('missing');
      if (agents.length > 0) parts.push(pluralAgents(agents.length));
      const contextValue = worktree.prunable ? 'worktree.missing' : worktree.isPrimary ? 'worktree.primary' : 'worktree.linked';
      return {
        id,
        label: worktreeLabel(worktree),
        description: parts.length > 0 ? parts.join(' · ') : undefined,
        tooltip: worktree.path,
        icon: worktree.isPrimary ? { id: 'root-folder', color: 'charts.yellow' } : { id: 'git-branch', color: 'charts.green' },
        contextValue,
        collapsible: agents.length + terminals.length > 0 ? 'expanded' : 'none',
      };
    }
    case 'agent': {
      const { terminal } = node;
      return {
        id,
        label: terminal.agentLabel,
        description: terminal.activity ? `${terminal.terminalName} · ${terminal.activity}` : terminal.terminalName,
        // The command line is deliberately absent: it can carry secrets.
        tooltip: [terminal.terminalName, terminal.activity, `pid ${terminal.pid}`, terminal.cwd].filter((l): l is string => l !== undefined).join('\n'),
        icon: {
          id: 'hubot',
          color: AGENT_COLORS[terminal.agentId] ?? 'charts.purple',
          ...(AGENT_LOGOS.has(terminal.agentId) ? { logo: terminal.agentId } : {}),
        },
        ...(terminal.activity ? { activity: terminal.activity } : {}),
        contextValue: 'agentTerminal',
        collapsible: 'none',
        command: { command: 'worktreeAgents.focusTerminal', arguments: [terminal.terminalId] },
      };
    }
    case 'terminal': {
      const { terminal } = node;
      return {
        id,
        label: terminal.terminalName,
        tooltip: terminal.cwd === undefined ? terminal.terminalName : `${terminal.terminalName}\n${terminal.cwd}`,
        // Plain terminal icon, no color or logo: these are not agents.
        icon: { id: 'terminal' },
        contextValue: 'genericTerminal',
        collapsible: 'none',
        command: { command: 'worktreeAgents.focusTerminal', arguments: [terminal.terminalId] },
      };
    }
  }
}
