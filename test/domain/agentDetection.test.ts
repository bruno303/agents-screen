import { describe, expect, it } from 'vitest';
import { argv0, detectAgentsUnderShell, firstSubcommand, matchAgent } from '../../src/domain/agentDetection';
import { DEFAULT_AGENTS, type AgentDefinition } from '../../src/domain/agents';
import { buildProcessIndex, type ProcessInfo } from '../../src/domain/processes';

const p = (pid: number, ppid: number, comm: string, args = comm): ProcessInfo => ({ pid, ppid, comm, args });
const id = (proc: ProcessInfo, defs: readonly AgentDefinition[] = DEFAULT_AGENTS) => matchAgent(proc, defs)?.id;

describe('argv helpers', () => {
  it('argv0 and firstSubcommand', () => {
    expect(argv0('/x/claude --foo')).toBe('/x/claude');
    expect(argv0('')).toBe('');
    expect(firstSubcommand('opencode --verbose serve --x')).toBe('serve');
    expect(firstSubcommand('opencode')).toBeUndefined();
  });
});

describe('matchAgent', () => {
  it('matches comm', () => { expect(id(p(1, 0, 'claude'))).toBe('claude'); });
  it('matches argv0 basename when comm is a thread name', () => {
    expect(id(p(1, 0, 'MainThread', '/x/claude --resume'))).toBe('claude');
  });
  it('does not match prefixes or longer names', () => {
    expect(id(p(1, 0, 'opencode-pty'))).toBeUndefined();
  });
  it('ignores opencode serve and web but not others', () => {
    expect(id(p(1, 0, 'opencode', 'opencode serve --service'))).toBeUndefined();
    expect(id(p(1, 0, 'opencode', 'opencode web'))).toBeUndefined();
    expect(id(p(1, 0, 'opencode', 'opencode'))).toBe('opencode');
    expect(id(p(1, 0, 'opencode', 'opencode attach'))).toBe('opencode');
  });
  it('needs argsPatterns for wrapper launchers', () => {
    const node = p(1, 0, 'node', 'node /x/cli.js');
    expect(id(node)).toBeUndefined();
    const defs: AgentDefinition[] = [{ id: 'w', label: 'W', processNames: ['w'], ignoreSubcommands: [], argsPatterns: ['/x/cli\\.js'] }];
    expect(id(node, defs)).toBe('w');
  });
  it('is case sensitive', () => { expect(id(p(1, 0, 'Claude'))).toBeUndefined(); });
});

describe('detectAgentsUnderShell', () => {
  it('finds a child', () => {
    const idx = buildProcessIndex([p(10, 1, 'bash'), p(11, 10, 'claude')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS).map((d) => [d.agent.id, d.pid])).toEqual([['claude', 11]]);
  });
  it('finds a grandchild', () => {
    const idx = buildProcessIndex([p(10, 1, 'bash'), p(11, 10, 'node'), p(12, 11, 'opencode')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS).map((d) => d.pid)).toEqual([12]);
  });
  it('finds the shell itself', () => {
    const idx = buildProcessIndex([p(10, 1, 'claude')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS).map((d) => d.pid)).toEqual([10]);
  });
  it('finds two agents', () => {
    const idx = buildProcessIndex([p(10, 1, 'bash'), p(11, 10, 'claude'), p(12, 10, 'opencode')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS).map((d) => d.agent.id).sort()).toEqual(['claude', 'opencode']);
  });
  it('dedupes by id keeping the shallowest', () => {
    const idx = buildProcessIndex([p(10, 1, 'bash'), p(11, 10, 'sh'), p(12, 11, 'claude'), p(13, 10, 'claude')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS).map((d) => d.pid)).toEqual([13]);
  });
  it('returns nothing without agents', () => {
    const idx = buildProcessIndex([p(10, 1, 'bash')]);
    expect(detectAgentsUnderShell(idx, 10, DEFAULT_AGENTS)).toEqual([]);
  });
});
