import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS, parseAgentDefinitions } from '../../src/domain/agents';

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
