import { describe, expect, it } from 'vitest';
import { FocusAgentTerminal } from '../../src/application/useCases/focusAgentTerminal';
import { FakeTerminalGateway } from '../helpers/fakes';

describe('FocusAgentTerminal', () => {
  it('focuses a live terminal', () => {
    const terminals = new FakeTerminalGateway([{ id: 'terminal-1', name: 'zsh' }]);
    expect(new FocusAgentTerminal({ terminals }).execute('terminal-1')).toBe(true);
    expect(terminals.focused).toEqual(['terminal-1']);
  });

  it('reports false when the terminal is gone', () => {
    const terminals = new FakeTerminalGateway([]);
    expect(new FocusAgentTerminal({ terminals }).execute('terminal-9')).toBe(false);
  });
});
