import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { ACTIVITY_SCHEME, AgentActivityDecorations, activityUri } from '../../src/entrypoints/vscode/agentDecorations';
import { vscodeStub } from '../helpers/vscodeState';

describe('activityUri', () => {
  it('uses the activity scheme with an encoded row id path and the activity query', () => {
    const uri = activityUri('agent:t 1/claude', 'working');
    expect(uri.scheme).toBe(ACTIVITY_SCHEME);
    expect(uri.scheme).toBe('worktree-agents-activity');
    expect(uri.path).toBe('/agent%3At%201%2Fclaude');
    expect(uri.query).toBe('working');
  });

  it('encodes idle activity in the query', () => {
    const uri = activityUri('row', 'idle');
    expect(uri.path).toBe('/row');
    expect(uri.query).toBe('idle');
  });
});

describe('AgentActivityDecorations', () => {
  it('registers itself as a file decoration provider', () => {
    const decorations = new AgentActivityDecorations();
    expect(vscodeStub().fileDecorationProviders).toContain(decorations);
    decorations.dispose();
  });

  it('ignores URIs from other schemes', () => {
    const decorations = new AgentActivityDecorations();
    expect(decorations.provideFileDecoration(vscode.Uri.from({ scheme: 'file', path: '/a', query: 'working' }))).toBeUndefined();
    expect(decorations.provideFileDecoration(vscode.Uri.from({ scheme: 'untitled', path: '/a' }))).toBeUndefined();
    decorations.dispose();
  });

  it('decorates working agents with a green badge and tooltip', () => {
    const decorations = new AgentActivityDecorations();
    const decoration = decorations.provideFileDecoration(activityUri('row', 'working'));
    expect(decoration).toEqual({
      badge: '●',
      tooltip: 'Agent is working',
      color: new vscode.ThemeColor('charts.green'),
    });
    expect((decoration?.color as vscode.ThemeColor).id).toBe('charts.green');
    decorations.dispose();
  });

  it('decorates idle agents without a badge', () => {
    const decorations = new AgentActivityDecorations();
    const decoration = decorations.provideFileDecoration(activityUri('row', 'idle'));
    expect(decoration).toEqual({
      tooltip: 'Agent is idle',
      color: new vscode.ThemeColor('descriptionForeground'),
    });
    expect(decoration?.badge).toBeUndefined();
    expect((decoration?.color as vscode.ThemeColor).id).toBe('descriptionForeground');
    decorations.dispose();
  });

  it('fires onDidChangeFileDecorations with undefined on refresh', () => {
    const decorations = new AgentActivityDecorations();
    const listener = vi.fn();
    decorations.onDidChangeFileDecorations(listener);
    decorations.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(undefined);
    decorations.dispose();
  });

  it('disposes the provider registration and emitter', () => {
    const decorations = new AgentActivityDecorations();
    const listener = vi.fn();
    decorations.onDidChangeFileDecorations(listener);
    expect(vscodeStub().fileDecorationProviders).toHaveLength(1);
    decorations.dispose();
    expect(vscodeStub().fileDecorationProviders).toHaveLength(0);
    decorations.refresh();
    expect(listener).not.toHaveBeenCalled();
  });
});
