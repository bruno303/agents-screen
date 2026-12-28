import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS, launchableAgents, parseAgentDefinitions } from '../../src/domain/agents';

const ok = { id: 'x', label: 'X', processNames: ['x'] };

describe('parseAgentDefinitions', () => {
  it('falls back to defaults for a non-array', () => {
    const r = parseAgentDefinitions({});
    expect(r.agents).toEqual(DEFAULT_AGENTS);
    expect(r.errors).toHaveLength(1);
  });
  it('fills optional fields', () => {
    expect(parseAgentDefinitions([ok])).toEqual({
      agents: [{ ...ok, ignoreSubcommands: [], argsPatterns: [] }],
      errors: [],
    });
  });
  it('drops duplicate ids with an error', () => {
    const r = parseAgentDefinitions([ok, { ...ok, label: 'Y' }]);
    expect(r.agents).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
  });
  it('drops items with a bad regex', () => {
    const r = parseAgentDefinitions([ok, { ...ok, id: 'y', argsPatterns: ['('] }]);
    expect(r.agents.map((a) => a.id)).toEqual(['x']);
    expect(r.errors[0]).toContain('regular expression');
  });
  it('drops invalid shapes', () => {
    const r = parseAgentDefinitions([{ id: '', label: 'a', processNames: ['a'] }, { ...ok, id: 'a', label: '' }, { ...ok, id: 'b', processNames: [] }, 5, ok]);
    expect(r.agents.map((a) => a.id)).toEqual(['x']);
    expect(r.errors).toHaveLength(4);
  });
  it('falls back to defaults when nothing valid remains', () => {
    const r = parseAgentDefinitions([{ id: 'a' }]);
    expect(r.agents).toEqual(DEFAULT_AGENTS);
    expect(r.errors).toHaveLength(1);
  });
});

describe('launchCommand', () => {
  it('is on the defaults', () => {
    expect(DEFAULT_AGENTS.map((a) => a.launchCommand)).toEqual(['claude', 'opencode']);
  });

  it('is trimmed when valid', () => {
    const r = parseAgentDefinitions([{ ...ok, launchCommand: '  claude --resume ' }]);
    expect(r.errors).toEqual([]);
    expect(r.agents).toEqual([{ ...ok, ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude --resume' }]);
  });

  it('is omitted when absent', () => {
    const r = parseAgentDefinitions([ok]);
    expect(r.errors).toEqual([]);
    expect(r.agents.map((a) => 'launchCommand' in a)).toEqual([false]);
  });

  it('keeps the agent and reports an error when blank', () => {
    const r = parseAgentDefinitions([{ ...ok, id: 'a', launchCommand: '   ' }]);
    expect(r.agents.map((a) => a.id)).toEqual(['a']);
    expect(r.agents.map((a) => 'launchCommand' in a)).toEqual([false]);
    expect(r.errors).toEqual(['agents[0]: "launchCommand" must be a non-empty string.']);
  });

  it('keeps the agent and reports an error when not a string', () => {
    const r = parseAgentDefinitions([{ ...ok, id: 'a', launchCommand: 42 }]);
    expect(r.agents.map((a) => a.id)).toEqual(['a']);
    expect(r.agents.map((a) => 'launchCommand' in a)).toEqual([false]);
    expect(r.errors).toEqual(['agents[0]: "launchCommand" must be a non-empty string.']);
  });
});

describe('launchableAgents', () => {
  it('returns only agents with a launchCommand, in order', () => {
    const agents = [
      { ...ok, id: 'a', ignoreSubcommands: [], argsPatterns: [] },
      { ...ok, id: 'b', ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
      { ...ok, id: 'c', ignoreSubcommands: [], argsPatterns: [], launchCommand: '' },
      { ...ok, id: 'd', ignoreSubcommands: [], argsPatterns: [], launchCommand: 'opencode' },
    ];
    expect(launchableAgents(agents).map((a) => a.id)).toEqual(['b', 'd']);
    expect(launchableAgents(agents).map((a) => a.launchCommand)).toEqual(['claude', 'opencode']);
  });
});
