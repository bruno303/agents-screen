import { describe, expect, it } from 'vitest';
import { buildSidebarModel, type AgentTerminal, type SidebarModel } from '../../src/domain/sidebarModel';
import type { Project } from '../../src/domain/project';
import { buildTree, childrenOf, describeNode, parentOf, type TreeNode } from '../../src/entrypoints/vscode/treeNodes';
import { wt } from '../helpers/fakes';

const home = '/home/me';
const ctx = { home };

function project(path: string, source: Project['source'] = 'registry'): Project {
  return { path, realPath: path, source };
}

function agent(id: string, cwd: string | undefined, agentId = 'claude'): AgentTerminal {
  return { terminalId: id, terminalName: `term ${id}`, agentId, agentLabel: 'Claude Code', pid: 1, cwd, cwdSource: cwd ? 'process' : 'none' };
}

function model(agents: AgentTerminal[] = []): SidebarModel {
  return buildSidebarModel({
    projects: [
      {
        project: project('/home/me/app'),
        worktrees: [
          wt('/home/me/app', { isPrimary: true }),
          wt('/home/me/app.wt/feat', { branch: 'feat', locked: true }),
          wt('/home/me/app.wt/gone', { branch: 'gone', prunable: true }),
        ],
      },
      { project: project('/srv/broken', 'workspace'), worktrees: [], error: 'Not a git repository' },
    ],
    agentTerminals: agents,
  });
}

function walk(nodes: TreeNode[], model: SidebarModel, out: TreeNode[] = []): TreeNode[] {
  for (const node of nodes) {
    out.push(node);
    walk(childrenOf(node, model), model, out);
  }
  return out;
}

describe('describeNode', () => {
  it('describes a project with a home-shortened path', () => {
    const m = model();
    const d = describeNode(buildTree(m)[0], ctx);
    expect(d).toMatchObject({
      id: 'project:/home/me/app',
      label: 'app',
      description: '~/app',
      icon: { id: 'repo' },
      contextValue: 'project.registry',
      collapsible: 'expanded',
    });
  });

  it('describes a failed project with the error', () => {
    const d = describeNode(buildTree(model())[1], ctx);
    expect(d).toMatchObject({
      description: 'Not a git repository',
      icon: { id: 'warning', color: 'list.warningForeground' },
      contextValue: 'projectError.workspace',
    });
  });

  it('describes primary, locked and missing worktrees', () => {
    const m = model();
    const [primary, locked, missing] = childrenOf(buildTree(m)[0], m).map((n) => describeNode(n, ctx));
    expect(primary).toMatchObject({ icon: { id: 'root-folder' }, description: 'primary', contextValue: 'worktree.primary', collapsible: 'none' });
    expect(locked).toMatchObject({ icon: { id: 'git-branch' }, description: 'locked', contextValue: 'worktree.linked' });
    expect(missing).toMatchObject({ description: 'missing', contextValue: 'worktree.missing' });
    expect(primary.id).toBe('worktree:/home/me/app:/home/me/app');
  });

  it('counts agents and expands the worktree', () => {
    const m = model([agent('t1', '/home/me/app.wt/feat'), agent('t2', '/home/me/app.wt/feat', 'opencode')]);
    const feat = childrenOf(buildTree(m)[0], m)[1];
    expect(describeNode(feat, ctx)).toMatchObject({ description: 'locked · 2 agents', collapsible: 'expanded' });
    const one = model([agent('t1', '/home/me/app')]);
    expect(describeNode(childrenOf(buildTree(one)[0], one)[0], ctx).description).toBe('primary · 1 agent');
  });

  it('describes agent rows with a focus command and the unassigned group', () => {
    const m = model([agent('t1', '/home/me/app'), agent('t9', '/elsewhere')]);
    const nodes = walk(buildTree(m), m);
    const agentNode = nodes.find((n) => n.kind === 'agent' && n.terminal.terminalId === 't1') as TreeNode;
    expect(describeNode(agentNode, ctx)).toMatchObject({
      id: 'agent:t1:claude',
      label: 'Claude Code',
      description: 'term t1',
      icon: { id: 'hubot' },
      collapsible: 'none',
      contextValue: 'agentTerminal',
      command: { command: 'worktreeAgents.focusTerminal', arguments: ['t1'] },
    });
    const group = nodes.find((n) => n.kind === 'unassigned') as TreeNode;
    expect(describeNode(group, ctx)).toMatchObject({
      id: 'unassigned',
      label: 'Other agent terminals',
      contextValue: 'unassignedGroup',
    });
  });

  it('shows pid and cwd in the agent tooltip and never a command line', () => {
    const m = model([{ ...agent('t1', '/home/me/app'), pid: 4242 }]);
    const node = walk(buildTree(m), m).find((n) => n.kind === 'agent') as TreeNode;
    expect(describeNode(node, ctx).tooltip).toBe('term t1\npid 4242\n/home/me/app');
  });

  it('omits the cwd line when the directory is unknown', () => {
    const m = model([agent('t1', undefined)]);
    const node = childrenOf(buildTree(m).find((n) => n.kind === 'unassigned') as TreeNode, m)[0];
    expect(describeNode(node, ctx).tooltip).toBe('term t1\npid 1');
  });
});

describe('tree structure', () => {
  const m = model([agent('t1', '/home/me/app'), agent('t2', '/elsewhere'), agent('t3', '/home/me/app.wt/feat')]);
  const nodes = walk(buildTree(m), m);

  it('has unique, stable ids', () => {
    const ids = nodes.map((n) => describeNode(n, ctx).id);
    expect(new Set(ids).size).toBe(ids.length);
    const again = walk(buildTree(m), m).map((n) => describeNode(n, ctx).id);
    expect(again).toEqual(ids);
  });

  it('keeps parentOf consistent with childrenOf', () => {
    for (const node of nodes) {
      for (const child of childrenOf(node, m)) {
        const parent = parentOf(child, m);
        expect(parent && describeNode(parent, ctx).id).toBe(describeNode(node, ctx).id);
      }
      if (node.kind === 'project' || node.kind === 'unassigned') expect(parentOf(node, m)).toBeUndefined();
    }
  });

  it('lists unassigned agents under their own group', () => {
    const group = nodes.find((n) => n.kind === 'unassigned') as TreeNode;
    expect(childrenOf(group, m).map((n) => describeNode(n, ctx).id)).toEqual(['agent:t2:claude']);
  });

  it('omits the unassigned group when empty', () => {
    expect(buildTree(model()).some((n) => n.kind === 'unassigned')).toBe(false);
  });
});
