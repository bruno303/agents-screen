import * as vscode from 'vscode';
import type { TerminalOpener } from '../../application/ports';

// list/focus/events arrive with the agent detection work (T7).
export class VscodeTerminals implements TerminalOpener {
  open(request: Parameters<TerminalOpener['open']>[0]): void {
    const terminal = vscode.window.createTerminal({
      name: request.name,
      cwd: request.cwd,
      location: request.location === 'editor' ? vscode.TerminalLocation.Editor : vscode.TerminalLocation.Panel,
    });
    terminal.show();
  }
}
