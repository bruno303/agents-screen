import type { DetectionTrace } from '../../application/useCases/detectAgentTerminals';
import { redactArgs } from '../../domain/processes';

export function formatDetectionTrace(trace: DetectionTrace | undefined): string {
  if (!trace) return 'No detection has run yet.';
  const lines = [
    `Detection at ${new Date(trace.at).toISOString()}: ${trace.processCount} processes, ${trace.durationMs} ms, ${trace.terminals.length} terminal(s)`,
  ];
  for (const t of trace.terminals) {
    lines.push(`- ${t.id} "${t.name}" shell pid ${t.shellPid ?? 'unknown'}, ${t.descendantCount} descendant(s)`);
    if (t.matches.length === 0) lines.push('    no agent matched');
    for (const m of t.matches) {
      // Redacted again here so a trace built elsewhere can never leak through the output channel.
      lines.push(`    match ${m.agentId} pid ${m.pid}: ${redactArgs(m.args)}`);
    }
    lines.push(`    cwd: ${t.cwd ?? '(none)'} [${t.cwdSource}]`);
  }
  return lines.join('\n');
}
