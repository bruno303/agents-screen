import type { LaunchableAgent } from '../../domain/agents';
import { launchableAgents } from '../../domain/agents';
import type { Project } from '../../domain/project';
import type { Worktree } from '../../domain/worktree';
import { AgentNotLaunchableError } from '../errors';
import type { Settings } from '../ports';
import type { OpenWorktreeTerminal } from './openWorktreeTerminal';

export class StartAgent {
  // The command only reads agents from settings, so the dependency is narrowed to those reads.
  constructor(private readonly deps: { settings: Pick<Settings, 'agents' | 'agentErrors'>; openTerminal: Pick<OpenWorktreeTerminal, 'execute'> }) {}

  async launchable(repoPath?: string): Promise<LaunchableAgent[]> {
    return launchableAgents(await this.deps.settings.agents(repoPath));
  }

  async agentErrors(repoPath?: string): Promise<string[]> {
    return this.deps.settings.agentErrors(repoPath);
  }

  async execute({ project, worktree, agentId }: { project: Project; worktree: Worktree; agentId: string }): Promise<LaunchableAgent> {
    const agent = (await this.launchable(project.path)).find((a) => a.id === agentId);
    // An agent without a launchCommand or an unknown id is refused before any terminal opens.
    if (!agent) throw new AgentNotLaunchableError(agentId);
    await this.deps.openTerminal.execute({ project, worktree, command: agent.launchCommand });
    return agent;
  }
}
