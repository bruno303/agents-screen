import * as vscode from 'vscode';
import type { Disposable, WorkspaceFolders as WorkspaceFoldersPort } from '../../application/ports';

export class WorkspaceFolders implements WorkspaceFoldersPort {
  folders(): string[] {
    // Remote or virtual schemes have no local path that git could be run on.
    return (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => folder.uri.scheme === 'file')
      .map((folder) => folder.uri.fsPath);
  }

  onDidChange(listener: () => void): Disposable {
    return vscode.workspace.onDidChangeWorkspaceFolders(() => { listener(); });
  }
}
