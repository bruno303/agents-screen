import { describe, expect, it } from 'vitest';
import { inspectorHtml } from '../../src/entrypoints/vscode/inspectorHtml';

describe('inspectorHtml', () => {
  it('returns a full document with the nonce and cspSource in the CSP, style and script', () => {
    const html = inspectorHtml('nonce-abc', 'https://example.vscode-cdn.net');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src https://example.vscode-cdn.net 'nonce-nonce-abc'; script-src 'nonce-nonce-abc';">`,
    );
    expect(html).toContain('<style nonce="nonce-abc">');
    expect(html).toContain('<script nonce="nonce-abc">');
    expect(html).toContain("default-src 'none'");
  });

  it('includes the required element ids and postMessage markers', () => {
    const html = inspectorHtml('n', 'src');
    for (const id of ['id="title"', 'id="refresh"', 'id="summary"', 'id="main"']) {
      expect(html).toContain(id);
    }
    expect(html).toContain("vscode.postMessage({ type: 'ready' })");
    expect(html).toContain("vscode.postMessage({ type: 'refresh' })");
    expect(html).toContain('acquireVsCodeApi()');
    expect(html).toContain("window.addEventListener('message'");
  });

  it('interpolates different dynamic values rather than hardcoding them', () => {
    const first = inspectorHtml('first-nonce', 'vscode-webview://first');
    const second = inspectorHtml('second-nonce', 'vscode-webview://second');
    expect(first).toContain('first-nonce');
    expect(first).toContain('vscode-webview://first');
    expect(first).not.toContain('second-nonce');
    expect(first).not.toContain('vscode-webview://second');
    expect(second).toContain('second-nonce');
    expect(second).toContain('vscode-webview://second');
    expect(second).not.toContain('first-nonce');
    expect(second).not.toContain('vscode-webview://first');
    expect(first).not.toBe(second);
  });
});
