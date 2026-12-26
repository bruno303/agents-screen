import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import type { SidebarService } from '../../src/application/sidebarService';
import type { AgentTerminal, GenericTerminal, SidebarModel } from '../../src/domain/sidebarModel';
import { buildSidebarModel } from '../../src/domain/sidebarModel';
import { activityUri } from '../../src/entrypoints/vscode/agentDecorations';
import { ProjectsTreeProvider } from '../../src/entrypoints/vscode/projectsTreeProvider';
import type { TreeNode } from '../../src/entrypoints/vscode/treeNodes';
import { wt } from '../helpers/fakes';

class FakeSidebarService {
  readonly listeners = new Set<() => void>();
  constructor(public model: SidebarModel) {}
  current(): SidebarModel {
    return this.model;
  }
  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }
  emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

function agent(
  terminalId: string,
  agentId: string,
  agentLabel: string,
  cwd: string,
  activity: AgentTerminal['activity'],
): AgentTerminal {
  return {
    terminalId,
    terminalName: `term ${terminalId}`,
    agentId,
    agentLabel,
    pid: 100,
    cwd,
    ...(activity === undefined ? {} : { activity }),
    cwdSource: 'process',
  };
}

function generic(terminalId: string, name: string, cwd: string): GenericTerminal {
  return { terminalId, terminalName: name, cwd, cwdSource: 'process' };
}

function makeModel(): SidebarModel {
  return buildSidebarModel({
    projects: [
      {
        project: { path: '/home/me/app', realPath: '/home/me/app', source: 'registry' },
        worktrees: [
          wt('/home/me/app', { isPrimary: true, branch: 'main' }),
          wt('/home/me/app.wt/feat', { branch: 'feat', realPath: '/real/feat' }),
        ],
      },
      {
        project: { path: '/srv/broken', realPath: '/srv/broken', source: 'workspace' },
        worktrees: [],
        error: 'Not a git repository',
      },
    ],
    agentTerminals: [
      agent('t1', 'claude', 'Claude Code', '/home/me/app', 'working'),
      agent('t2', 'opencode', 'OpenCode', '/real/feat/sub', 'idle'),
      agent('t3', 'codex', 'Codex', '/real/feat', 'working'),
    ],
    genericTerminals: [generic('g1', 'bash', '/home/me/app')],
  });
}

function setup(model = makeModel()) {
  const service = new FakeSidebarService(model);
  const mediaUri = vscode.Uri.file('/media');
  const provider = new ProjectsTreeProvider(service as unknown as SidebarService, '/home/me', mediaUri);
  return { service, provider, mediaUri };
}

function walk(provider: ProjectsTreeProvider, nodes: TreeNode[] = provider.getChildren()): TreeNode[] {
  return nodes.flatMap((node) => [node, ...walk(provider, provider.getChildren(node))]);
}

function nodeAt(nodes: readonly TreeNode[], index: number, label: string): TreeNode {
  const node = nodes[index];
  if (node === undefined) throw new Error(`expected ${label} at index ${index}`);
  return node;
}

function nodeById(provider: ProjectsTreeProvider, id: string): TreeNode {
  const node = walk(provider).find((n) => provider.getTreeItem(n).id === id);
  if (!node) throw new Error(`node not found: ${id}`);
  return node;
}

describe('ProjectsTreeProvider', () => {
  it('returns root projects and nested children', () => {
    const { provider } = setup();
    const roots = provider.getChildren();
    expect(roots.map((n) => n.kind)).toEqual(['project', 'project']);

    const projectNode = roots[0];
    const worktrees = provider.getChildren(projectNode);
    expect(worktrees.map((n) => n.kind)).toEqual(['worktree', 'worktree']);

    const primary = worktrees[0];
    const rows = provider.getChildren(primary);
    expect(rows.map((n) => n.kind)).toEqual(['agent', 'terminal']);

    const feat = worktrees[1];
    expect(provider.getChildren(feat).map((n) => n.kind)).toEqual(['agent', 'agent']);
    expect(provider.getChildren(rows[0])).toEqual([]);
  });

  it('delegates getParent for project, worktree, agent and terminal nodes', () => {
    const { provider } = setup();
    const roots = provider.getChildren();
    const project = nodeAt(roots, 0, 'project');
    const worktrees = provider.getChildren(project);
    const primary = nodeAt(worktrees, 0, 'primary worktree');
    const feat = nodeAt(worktrees, 1, 'linked worktree');
    const rows = provider.getChildren(primary);
    const agentNode = nodeAt(rows, 0, 'agent row');
    const terminalNode = nodeAt(rows, 1, 'terminal row');
    const featAgent = nodeAt(provider.getChildren(feat), 0, 'feat agent row');

    expect(provider.getParent(project)).toBeUndefined();
    expect(provider.getParent(primary)).toMatchObject({ kind: 'project', project: { project: { realPath: '/home/me/app' } } });
    expect(provider.getParent(feat)).toMatchObject({ kind: 'project' });
    expect(provider.getParent(agentNode)).toMatchObject({ kind: 'worktree', worktree: { worktree: { path: '/home/me/app' } } });
    expect(provider.getParent(terminalNode)).toMatchObject({ kind: 'worktree', worktree: { worktree: { path: '/home/me/app' } } });
    expect(provider.getParent(featAgent)).toMatchObject({ kind: 'worktree', worktree: { worktree: { realPath: '/real/feat' } } });
  });

  it('finds worktrees by path and realPath across nested nodes and returns undefined when missing', () => {
    const { provider } = setup();
    const primary = provider.findWorktree('/home/me/app');
    expect(primary).toMatchObject({ kind: 'worktree', worktree: { worktree: { path: '/home/me/app' } } });
    expect(primary && provider.getTreeItem(primary).id).toBe('worktree:/home/me/app:/home/me/app');

    const featByPath = provider.findWorktree('/home/me/app.wt/feat');
    expect(featByPath).toMatchObject({ kind: 'worktree', worktree: { worktree: { branch: 'feat' } } });

    const featByRealPath = provider.findWorktree('/real/feat');
    expect(featByRealPath).toMatchObject({ kind: 'worktree', worktree: { worktree: { path: '/home/me/app.wt/feat' } } });

    expect(provider.findWorktree('/does/not/exist')).toBeUndefined();
  });

  it('maps project tree items with collapsible state, content and theme icons', () => {
    const { provider } = setup();
    const roots = provider.getChildren();

    const appItem = provider.getTreeItem(nodeAt(roots, 0, 'app project'));
    expect(appItem.label).toBe('app');
    expect(appItem.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Expanded);
    expect(appItem.id).toBe('project:/home/me/app');
    expect(appItem.description).toBe('~/app');
    expect(appItem.tooltip).toBe('/home/me/app');
    expect(appItem.contextValue).toBe('project.registry');
    expect(appItem.resourceUri).toBeUndefined();
    expect(appItem.command).toBeUndefined();
    expect(appItem.iconPath).toBeInstanceOf(vscode.ThemeIcon);
    expect((appItem.iconPath as vscode.ThemeIcon).id).toBe('repo');
    expect(((appItem.iconPath as vscode.ThemeIcon).color as vscode.ThemeColor).id).toBe('charts.blue');

    const brokenItem = provider.getTreeItem(nodeAt(roots, 1, 'broken project'));
    expect(brokenItem.label).toBe('broken');
    expect(brokenItem.collapsibleState).toBe(vscode.TreeItemCollapsibleState.None);
    expect(brokenItem.description).toBe('Not a git repository');
    expect(brokenItem.tooltip).toBe('/srv/broken\nNot a git repository');
    expect(brokenItem.contextValue).toBe('projectError.workspace');
    expect((brokenItem.iconPath as vscode.ThemeIcon).id).toBe('warning');
    expect(((brokenItem.iconPath as vscode.ThemeIcon).color as vscode.ThemeColor).id).toBe('list.warningForeground');
  });

  it('maps worktree tree items with expanded/collapsed states and icons', () => {
    const { provider } = setup();
    const worktrees = provider.getChildren(nodeAt(provider.getChildren(), 0, 'root project'));

    const primaryItem = provider.getTreeItem(nodeAt(worktrees, 0, 'primary worktree'));
    expect(primaryItem.label).toBe('main');
    expect(primaryItem.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Expanded);
    expect(primaryItem.id).toBe('worktree:/home/me/app:/home/me/app');
    expect(primaryItem.description).toBe('primary · 1 agent');
    expect(primaryItem.tooltip).toBe('/home/me/app');
    expect(primaryItem.contextValue).toBe('worktree.primary');
    expect((primaryItem.iconPath as vscode.ThemeIcon).id).toBe('root-folder');
    expect(((primaryItem.iconPath as vscode.ThemeIcon).color as vscode.ThemeColor).id).toBe('charts.yellow');

    const featItem = provider.getTreeItem(nodeAt(worktrees, 1, 'linked worktree'));
    expect(featItem.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Expanded);
    expect(featItem.description).toBe('2 agents');
    expect(featItem.contextValue).toBe('worktree.linked');
    expect((featItem.iconPath as vscode.ThemeIcon).id).toBe('git-branch');
    expect(((featItem.iconPath as vscode.ThemeIcon).color as vscode.ThemeColor).id).toBe('charts.green');
  });

  it('maps logo agents to media SVGs and sets activity resourceUri and command', () => {
    const { provider, mediaUri } = setup();
    const claudeItem = provider.getTreeItem(nodeById(provider, 'agent:t1:claude'));
    expect(claudeItem.label).toBe('Claude Code');
    expect(claudeItem.collapsibleState).toBe(vscode.TreeItemCollapsibleState.None);
    expect(claudeItem.description).toBe('term t1 · working');
    expect(claudeItem.contextValue).toBe('agentTerminal');
    expect(claudeItem.iconPath).toEqual(vscode.Uri.joinPath(mediaUri, 'agents', 'claude.svg'));
    expect((claudeItem.iconPath as vscode.Uri).fsPath).toBe('/media/agents/claude.svg');
    expect(claudeItem.resourceUri).toEqual(activityUri('agent:t1:claude', 'working'));
    expect(claudeItem.resourceUri?.scheme).toBe('worktree-agents-activity');
    expect(claudeItem.resourceUri?.query).toBe('working');
    expect(claudeItem.command).toEqual({
      title: 'Claude Code',
      command: 'worktreeAgents.focusTerminal',
      arguments: ['t1'],
    });

    const opencodeItem = provider.getTreeItem(nodeById(provider, 'agent:t2:opencode'));
    expect(opencodeItem.iconPath).toEqual(vscode.Uri.joinPath(mediaUri, 'agents', 'opencode.svg'));
    expect((opencodeItem.iconPath as vscode.Uri).fsPath).toBe('/media/agents/opencode.svg');
    expect(opencodeItem.resourceUri).toEqual(activityUri('agent:t2:opencode', 'idle'));
    expect(opencodeItem.resourceUri?.query).toBe('idle');
    expect(opencodeItem.description).toBe('term t2 · idle');
  });

  it('falls back to a colored ThemeIcon for agents without a logo', () => {
    const { provider } = setup();
    const item = provider.getTreeItem(nodeById(provider, 'agent:t3:codex'));
    expect(item.iconPath).toBeInstanceOf(vscode.ThemeIcon);
    const icon = item.iconPath as vscode.ThemeIcon;
    expect(icon.id).toBe('hubot');
    expect(icon.color).toBeInstanceOf(vscode.ThemeColor);
    expect((icon.color as vscode.ThemeColor).id).toBe('charts.purple');
    expect(item.resourceUri).toEqual(activityUri('agent:t3:codex', 'working'));
  });

  it('maps generic terminals with an uncolored terminal icon and focus command', () => {
    const { provider } = setup();
    const item = provider.getTreeItem(nodeById(provider, 'terminal:g1'));
    expect(item.label).toBe('bash');
    expect(item.collapsibleState).toBe(vscode.TreeItemCollapsibleState.None);
    expect(item.description).toBeUndefined();
    expect(item.tooltip).toBe('bash\n/home/me/app');
    expect(item.contextValue).toBe('genericTerminal');
    expect(item.resourceUri).toBeUndefined();
    expect(item.iconPath).toBeInstanceOf(vscode.ThemeIcon);
    const icon = item.iconPath as vscode.ThemeIcon;
    expect(icon.id).toBe('terminal');
    expect(icon.color).toBeUndefined();
    expect(item.command).toEqual({
      title: 'bash',
      command: 'worktreeAgents.focusTerminal',
      arguments: ['g1'],
    });
  });

  it('binds the view badge to agent counts and updates it on service changes', () => {
    const { service, provider } = setup();
    const view: { badge?: vscode.ViewBadge | undefined } = {};
    service.model = { ...service.model, agentCount: 0 };
    provider.bindBadge(view);
    expect(view.badge).toBeUndefined();

    service.model = { ...service.model, agentCount: 1 };
    service.emit();
    expect(view.badge).toEqual({ value: 1, tooltip: '1 agent terminal' });

    service.model = { ...service.model, agentCount: 4 };
    service.emit();
    expect(view.badge).toEqual({ value: 4, tooltip: '4 agent terminals' });

    service.model = { ...service.model, agentCount: 0 };
    service.emit();
    expect(view.badge).toBeUndefined();
    provider.dispose();
  });

  it('fires onDidChangeTreeData on service changes and disposes subscriptions and emitter', () => {
    const { service, provider } = setup();
    const listener = vi.fn();
    const view: { badge?: vscode.ViewBadge | undefined } = {};
    provider.bindBadge(view);
    provider.onDidChangeTreeData(listener);
    expect(service.listeners.size).toBe(2);

    service.model = { ...service.model, agentCount: 2 };
    service.emit();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(undefined);
    expect(view.badge).toEqual({ value: 2, tooltip: '2 agent terminals' });

    service.model = { ...service.model, agentCount: 3 };
    provider.dispose();
    expect(service.listeners.size).toBe(0);

    service.emit();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(view.badge).toEqual({ value: 2, tooltip: '2 agent terminals' });
  });

  it('disposes cleanly when no badge was bound', () => {
    const { service, provider } = setup();
    const listener = vi.fn();
    provider.onDidChangeTreeData(listener);
    expect(service.listeners.size).toBe(1);
    provider.dispose();
    expect(service.listeners.size).toBe(0);
    service.emit();
    expect(listener).not.toHaveBeenCalled();
  });
});
