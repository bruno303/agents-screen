import * as vscode from 'vscode';
import type { AgentActivity } from '../../domain/agentActivity';

export const ACTIVITY_SCHEME = 'worktree-agents-activity';

// A tree row has one icon, and the icon is the agent logo, so the status goes
// on the label color and a badge through the decoration API instead.
export function activityUri(rowId: string, activity: AgentActivity): vscode.Uri {
  return vscode.Uri.from({ scheme: ACTIVITY_SCHEME, path: `/${encodeURIComponent(rowId)}`, query: activity });
}

export class AgentActivityDecorations implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeFileDecorations = this.emitter.event;
  private readonly registration = vscode.window.registerFileDecorationProvider(this);

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== ACTIVITY_SCHEME) return undefined;
    if (uri.query === 'working') {
      return new vscode.FileDecoration('●', 'Agent is working', new vscode.ThemeColor('charts.green'));
    }
    return new vscode.FileDecoration(undefined, 'Agent is idle', new vscode.ThemeColor('descriptionForeground'));
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  dispose(): void {
    this.registration.dispose();
    this.emitter.dispose();
  }
}
