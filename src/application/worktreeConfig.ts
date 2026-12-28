import { expandHome, parseWorktreeConfig, type WorktreeConfig, type WorktreeConfigEntry } from '../domain/scriptConfig';
import type { PathResolver, ScriptConfigSource } from './ports';

export interface ResolvedWorktreeConfig {
  config: WorktreeConfig;
  project: WorktreeConfigEntry | undefined;
}

export async function resolveWorktreeConfig(
  deps: { config: ScriptConfigSource; paths: PathResolver; home: string },
  repoPath?: string,
): Promise<ResolvedWorktreeConfig | { error: string }> {
  let text: string | undefined;
  try {
    text = await deps.config.readText();
  } catch (e) {
    return { error: `Cannot read ${deps.config.location()}: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (text === undefined) return { config: { defaults: {}, projects: [] }, project: undefined };

  const parsed = parseWorktreeConfig(text);
  if ('error' in parsed) return { error: `${deps.config.location()}: ${parsed.error}` };
  if (repoPath === undefined) return { config: parsed.config, project: undefined };

  // Keys are matched on real paths so a symlinked or "~/" spelling still finds its project.
  const wanted = new Set([repoPath, await deps.paths.realpath(repoPath)]);
  for (const entry of parsed.config.projects) {
    const key = expandHome(entry.path, deps.home);
    if (wanted.has(key) || wanted.has(await deps.paths.realpath(key))) return { config: parsed.config, project: entry.config };
  }
  return { config: parsed.config, project: undefined };
}
