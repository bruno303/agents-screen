import type { TerminalGateway } from '../ports';

export class FocusAgentTerminal {
  constructor(private readonly deps: { terminals: TerminalGateway }) {}

  // false means the terminal closed since the last poll; the caller refreshes.
  execute(terminalId: string): boolean {
    return this.deps.terminals.focus(terminalId);
  }
}
