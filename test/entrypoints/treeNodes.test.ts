import { describe, expect, it } from 'vitest';
import { buildSidebarModel, type AgentTerminal, type GenericTerminal, type SidebarModel } from '../../src/domain/sidebarModel';
import type { Project } from '../../src/domain/project';
import { buildTree, childrenOf, describeNode, parentOf, type TreeNode } from '../../src/entrypoints/vscode/treeNodes';
import { wt } from '../helpers/fakes';

const home = '/home/me';
const ctx = { home };

function project(path: string, source: Project['source'] = 'registry'): Project {
  return { path, realPath: path, source };
}

function agent(id: string, cwd: string | undefined, agentId = 'claude'): AgentTerminal {
  return {
    terminalId: id, terminalName: `term ${id}`, agentId, agentLabel: 'Claude Code', pid: 1, cwdSource: cwd ? 'process' : 'none',
    ...(cwd === undefined ? {} : { cwd }),
  };
}

function generic(id: string, cwd: string | undefined, name = `shell ${id}`): GenericTerminal {
  return {
    terminalId: id, terminalName: name, cwdSource: cwd ? 'process' : 'none',
    ...(cwd === undefined ? {} : { cwd }),
  };
}

function model(agents: AgentTerminal[] = [], genericTerminals: GenericTerminal[] = []): SidebarModel {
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
    genericTerminals,
  });
}

function walk(nodes: TreeNode[], model: SidebarModel, out: TreeNode[] = []): TreeNode[] {
  for (const node of nodes) {
    out.push(node);
    walk(childrenOf(node, model), model, out);
  }
  return out;
}

function rootNode(m: SidebarModel, index = 0): TreeNode {
  const node = buildTree(m)[index];
  if (node === undefined) throw new Error(`expected project node at index ${index}`);
  return node;
}

function childNode(parent: TreeNode, m: SidebarModel, index = 0): TreeNode {
  const node = childrenOf(parent, m)[index];
  if (node === undefined) throw new Error(`expected child node at index ${index}`);
  return node;
}

describe('describeNode', () => {
  it('describes a project with a home-shortened path', () => {
    const m = model();
    const d = describeNode(rootNode(m), ctx);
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
    const d = describeNode(rootNode(model(), 1), ctx);
    expect(d).toMatchObject({
      description: 'Not a git repository',
      icon: { id: 'warning', color: 'list.warningForeground' },
      contextValue: 'projectError.workspace',
    });
  });

  it('describes primary, locked and missing worktrees', () => {
    const m = model();
    const [primary, locked, missing] = childrenOf(rootNode(m), m).map((n) => describeNode(n, ctx));
    if (primary === undefined || locked === undefined || missing === undefined) {
      throw new Error('expected three described worktrees');
    }
    expect(primary).toMatchObject({ icon: { id: 'root-folder' }, description: 'primary', contextValue: 'worktree.primary', collapsible: 'none' });
    expect(locked).toMatchObject({ icon: { id: 'git-branch' }, description: 'locked', contextValue: 'worktree.linked' });
    expect(missing).toMatchObject({ description: 'missing', contextValue: 'worktree.missing' });
    expect(primary.id).toBe('worktree:/home/me/app:/home/me/app');
  });

  it('counts agents and expands the worktree', () => {
    const m = model([agent('t1', '/home/me/app.wt/feat'), agent('t2', '/home/me/app.wt/feat', 'opencode')]);
    const feat = childNode(rootNode(m), m, 1);
    expect(describeNode(feat, ctx)).toMatchObject({ description: 'locked · 2 agents', collapsible: 'expanded' });
    const one = model([agent('t1', '/home/me/app')]);
    expect(describeNode(childNode(rootNode(one), one), ctx).description).toBe('primary · 1 agent');
  });

  it('counts only agents in the worktree description, not generic terminals', () => {
    const m = model([], [generic('g1', '/home/me/app')]);
    const primary = childNode(rootNode(m), m);
    expect(describeNode(primary, ctx)).toMatchObject({ description: 'primary', collapsible: 'expanded' });
  });

  it('expands a worktree that has only generic terminals and collapses an empty one', () => {
    const m = model([], [generic('g1', '/home/me/app.wt/feat')]);
    const [primary, feat, gone] = childrenOf(rootNode(m), m);
    if (primary === undefined || feat === undefined || gone === undefined) {
      throw new Error('expected three worktree nodes');
    }
    expect(describeNode(feat, ctx).collapsible).toBe('expanded');
    expect(describeNode(primary, ctx).collapsible).toBe('none');
    expect(describeNode(gone, ctx).collapsible).toBe('none');
  });

  it('describes agent rows with a focus command', () => {
    const m = model([agent('t1', '/home/me/app')]);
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
  });

  it('describes a generic terminal row with the plain terminal icon and a focus command', () => {
    const m = model([], [generic('g1', '/home/me/app/src', 'npm test')]);
    const node = walk(buildTree(m), m).find((n) => n.kind === 'terminal') as TreeNode;
    expect(describeNode(node, ctx)).toEqual({
      id: 'terminal:g1',
      label: 'npm test',
      tooltip: 'npm test\n/home/me/app/src',
      icon: { id: 'terminal' },
      contextValue: 'genericTerminal',
      collapsible: 'none',
      command: { command: 'worktreeAgents.focusTerminal', arguments: ['g1'] },
    });
  });

  it('omits the cwd line of a generic terminal tooltip when the directory is unknown', () => {
    // The model drops terminals without a cwd, so the row is built directly.
    const node: TreeNode = {
      kind: 'terminal',
      terminal: generic('g1', undefined, 'bash'),
      parent: { projectRealPath: '/home/me/app', worktreeRealPath: '/home/me/app' },
    };
    const d = describeNode(node, ctx);
    expect(d.tooltip).toBe('bash');
    expect(d.description).toBeUndefined();
    expect(d.icon.color).toBeUndefined();
    expect(d.icon.logo).toBeUndefined();
  });

  it('shows pid and cwd in the agent tooltip and never a command line', () => {
    const m = model([{ ...agent('t1', '/home/me/app'), pid: 4242 }]);
    const node = walk(buildTree(m), m).find((n) => n.kind === 'agent') as TreeNode;
    expect(describeNode(node, ctx).tooltip).toBe('term t1\npid 4242\n/home/me/app');
  });
});

describe('tree structure', () => {
  const m = model(
    [agent('t1', '/home/me/app'), agent('t3', '/home/me/app.wt/feat')],
    [generic('g1', '/home/me/app'), generic('g2', '/home/me/app.wt/feat'), generic('g9', '/elsewhere')],
  );
  const nodes = walk(buildTree(m), m);

  it('has no unassigned group and lists only the projects at the root', () => {
    expect(buildTree(m).map((n) => n.kind)).toEqual(['project', 'project']);
  });

  it('lists agents before generic terminals under a worktree', () => {
    const primary = childNode(rootNode(m), m);
    expect(childrenOf(primary, m).map((n) => describeNode(n, ctx).id)).toEqual(['agent:t1:claude', 'terminal:g1']);
  });

  it('drops terminals outside every worktree', () => {
    expect(nodes.some((n) => describeNode(n, ctx).id === 'terminal:g9')).toBe(false);
  });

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
      if (node.kind === 'project') expect(parentOf(node, m)).toBeUndefined();
    }
  });

  it('gives generic terminal rows their worktree as parent', () => {
    const terminal = nodes.find((n) => n.kind === 'terminal' && n.terminal.terminalId === 'g2') as TreeNode;
    expect(parentOf(terminal, m)).toMatchObject({ kind: 'worktree', worktree: { worktree: { path: '/home/me/app.wt/feat' } } });
  });
});
