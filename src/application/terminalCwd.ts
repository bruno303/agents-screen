import type { AgentTerminal } from '../domain/sidebarModel';
import type { PathResolver } from './ports';

// Effective cwd of a terminal: process cwd first, then shell integration and creation options, canonicalized.
export async function pickTerminalCwd(
  fromProcess: string | undefined,
  terminal: { shellIntegrationCwd?: string; creationCwd?: string },
  paths: PathResolver,
): Promise<{ cwd?: string; source: AgentTerminal['cwdSource'] }> {
  if (fromProcess !== undefined) return { cwd: fromProcess, source: 'process' };
  if (terminal.shellIntegrationCwd !== undefined) {
    return { cwd: await paths.realpath(terminal.shellIntegrationCwd), source: 'shell-integration' };
  }
  if (terminal.creationCwd !== undefined) {
    return { cwd: await paths.realpath(terminal.creationCwd), source: 'creation-options' };
  }
  return { source: 'none' };
}
