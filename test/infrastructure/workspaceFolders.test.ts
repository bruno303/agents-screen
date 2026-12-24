import 'vscode';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceFolders } from '../../src/infrastructure/vscode/workspaceFolders';
import { VSCODE_EVENTS, fireVscodeEvent, vscodeStub } from '../helpers/vscodeState';

describe('WorkspaceFolders', () => {
  it('returns an empty list when there are no workspace folders', () => {
    expect(new WorkspaceFolders().folders()).toEqual([]);
  });

  it('keeps file folders in order and filters out non-file schemes', () => {
    vscodeStub().workspaceFolders = [
      { uri: { scheme: 'file', fsPath: '/work/a' } },
      { uri: { scheme: 'untitled', fsPath: '/not-real/untitled' } },
      { uri: { scheme: 'vscode-remote', fsPath: '/remote' } },
      { uri: { scheme: 'file', fsPath: '/work/b' } },
    ];

    expect(new WorkspaceFolders().folders()).toEqual(['/work/a', '/work/b']);
  });

  it('notifies listeners on workspace folder changes until disposed', () => {
    const listener = vi.fn();
    const disposable = new WorkspaceFolders().onDidChange(listener);

    fireVscodeEvent(VSCODE_EVENTS.workspaceFolders);
    expect(listener).toHaveBeenCalledTimes(1);

    disposable.dispose();
    fireVscodeEvent(VSCODE_EVENTS.workspaceFolders);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
