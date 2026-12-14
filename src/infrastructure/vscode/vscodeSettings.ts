import * as vscode from 'vscode';
import type { Disposable, Settings, TerminalLocation } from '../../application/ports';
import { CONFIG_SECTION, DEFAULT_TERMINAL_LOCATION, TERMINAL_LOCATION_KEY, TERMINAL_LOCATION_SETTING } from './settingKeys';

export class VscodeSettings implements Settings {
  terminalLocation(): TerminalLocation {
    const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>(TERMINAL_LOCATION_KEY);
    return value === 'editor' || value === 'panel' ? value : DEFAULT_TERMINAL_LOCATION;
  }

  onDidChange(listener: () => void): Disposable {
    return vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(TERMINAL_LOCATION_SETTING)) listener();
    });
  }
}
