import * as vscode from 'vscode';
import type { SidebarService } from '../../application/sidebarService';
import { activityUri } from './agentDecorations';
import { buildTree, childrenOf, describeNode, parentOf, type NodeDescriptor, type TreeNode } from './treeNodes';

const COLLAPSIBLE: Record<NodeDescriptor['collapsible'], vscode.TreeItemCollapsibleState> = {
  none: vscode.TreeItemCollapsibleState.None,
  collapsed: vscode.TreeItemCollapsibleState.Collapsed,
  expanded: vscode.TreeItemCollapsibleState.Expanded,
};

export class ProjectsTreeProvider implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<TreeNode | undefined>();
  private readonly subscription: { dispose(): void };
  private badgeSubscription: { dispose(): void } | undefined;
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly service: SidebarService,
    private readonly home: string,
    private readonly mediaUri: vscode.Uri,
  ) {
    this.subscription = service.onDidChange(() => { this.emitter.fire(undefined); });
  }

  // The badge lives on the view, which is created after the provider.
  bindBadge(view: { badge?: vscode.ViewBadge | undefined }): void {
    const apply = (): void => {
      const count = this.service.current().agentCount;
      view.badge = count > 0 ? { value: count, tooltip: `${count} agent terminal${count === 1 ? '' : 's'}` } : undefined;
    };
    apply();
    this.badgeSubscription = this.service.onDidChange(apply);
  }

  getChildren(element?: TreeNode): TreeNode[] {
    const model = this.service.current();
    return element ? childrenOf(element, model) : buildTree(model);
  }

  // Looks the row up in the current model; reveal needs a node of the tree as it is now.
  findWorktree(path: string): TreeNode | undefined {
    const stack = buildTree(this.service.current());
    while (stack.length > 0) {
      const node = stack.pop() as TreeNode;
      if (node.kind === 'worktree' && (node.worktree.worktree.path === path || node.worktree.worktree.realPath === path)) return node;
      stack.push(...childrenOf(node));
    }
    return undefined;
  }

  getParent(element: TreeNode): TreeNode | undefined {
    return parentOf(element, this.service.current());
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return toTreeItem(describeNode(element, { home: this.home }), this.mediaUri);
  }

  dispose(): void {
    this.subscription.dispose();
    this.badgeSubscription?.dispose();
    this.emitter.dispose();
  }
}

// The only place a descriptor becomes a vscode.TreeItem.
function toTreeItem(d: NodeDescriptor, mediaUri: vscode.Uri): vscode.TreeItem {
  const item = new vscode.TreeItem(d.label, COLLAPSIBLE[d.collapsible]);
  item.id = d.id;
  if (d.description !== undefined) item.description = d.description;
  item.tooltip = d.tooltip;
  item.iconPath = d.icon.logo
    ? vscode.Uri.joinPath(mediaUri, 'agents', `${d.icon.logo}.svg`)
    : new vscode.ThemeIcon(d.icon.id, d.icon.color ? new vscode.ThemeColor(d.icon.color) : undefined);
  if (d.activity) item.resourceUri = activityUri(d.id, d.activity);
  item.contextValue = d.contextValue;
  if (d.command) item.command = { title: d.label, command: d.command.command, arguments: d.command.arguments };
  return item;
}
