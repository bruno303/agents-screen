import { execFile } from "node:child_process";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(PLUGIN_DIR, "../../..");
const SCRIPT = resolve(ROOT, "scripts/agent-check.sh");

const EDIT_TOOLS = new Set(["edit", "write", "patch"]);
const FILE_TIMEOUT_MS = 30_000;
const GATE_TIMEOUT_MS = 300_000;
const MAX_IDLE_ATTEMPTS = 3;
const MAX_OUTPUT = 12_000;

type CheckResult = { ok: boolean; output: string };
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function runScript(args: string[], timeout: number): Promise<CheckResult> {
  return new Promise((resolveResult) => {
    execFile(
      "bash",
      [SCRIPT, ...args],
      { cwd: ROOT, timeout, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const output = [stdout, stderr]
          .filter((part) => part.trim() !== "")
          .join("\n")
          .trim();
        resolveResult({ ok: error === null, output });
      },
    );
  });
}

function clampOutput(text: string): string {
  if (text.length <= MAX_OUTPUT) {
    return text;
  }
  return `${text.slice(0, MAX_OUTPUT)}\n… (truncated)`;
}

function singlePath(input: unknown): string[] {
  if (!isRecord(input)) {
    return [];
  }
  const candidate = input.path ?? input.filePath;
  return typeof candidate === "string" && candidate !== "" ? [candidate] : [];
}

function patchPaths(input: unknown): string[] {
  if (!isRecord(input) || typeof input.patchText !== "string") {
    return [];
  }
  const paths: string[] = [];
  for (const line of input.patchText.split(/\r?\n/)) {
    const match = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/.exec(line);
    if (match?.[1] !== undefined) {
      paths.push(match[1]);
    }
  }
  return paths;
}

function resolvePaths(values: string[], base: string): string[] {
  return values.map((value) => (isAbsolute(value) ? value : resolve(base, value)));
}

function isInsideRepo(value: string): boolean {
  const rel = relative(ROOT, resolve(value));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

type ToolContent = { type: "text"; text: string } | { type: "file"; uri: string; mime: string; name?: string };
type ToolResult = { content?: string | ReadonlyArray<ToolContent> };

function appendFailure(result: ToolResult, text: string): ToolResult {
  const block: ToolContent = { type: "text", text };
  const existing = result.content;
  if (existing === undefined) {
    return { ...result, content: [block] };
  }
  if (typeof existing === "string") {
    return { ...result, content: [{ type: "text", text: existing }, block] };
  }
  return { ...result, content: [...existing, block] };
}

export default Plugin.define({
  id: "agent-check",
  async setup(ctx) {
    const dirtySessions = new Set<string>();
    const idleAttempts = new Map<string, number>();
    let gateQueue: Promise<unknown> = Promise.resolve();

    function runGateSerialized(): Promise<CheckResult> {
      const next = gateQueue.then(() => runScript([], GATE_TIMEOUT_MS));
      gateQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    }

    await ctx.tool.hook("execute.after", async (event) => {
      if (event.status !== "completed" || !EDIT_TOOLS.has(event.tool)) {
        return;
      }
      const raw = event.tool === "patch" ? patchPaths(event.input) : singlePath(event.input);
      const paths = resolvePaths(raw, ctx.location.directory);
      if (paths.length === 0) {
        return;
      }
      if (paths.some(isInsideRepo)) {
        dirtySessions.add(event.sessionID);
      }
      const result = await runScript(["--file", ...paths], FILE_TIMEOUT_MS);
      if (result.ok) {
        return;
      }
      const failure = `agent-check: ESLint failed for ${paths.join(", ")}\n${clampOutput(result.output) || "(no output)"}`;
      event.result = appendFailure(event.result, failure);
    });

    await ctx.session.hook("experimental.idle", async (event) => {
      const sessionID = event.sessionID;
      if (!dirtySessions.has(sessionID)) {
        return;
      }
      const { ok, output } = await runGateSerialized();
      if (ok) {
        dirtySessions.delete(sessionID);
        idleAttempts.delete(sessionID);
        return;
      }
      const attempts = (idleAttempts.get(sessionID) ?? 0) + 1;
      if (attempts > MAX_IDLE_ATTEMPTS) {
        dirtySessions.delete(sessionID);
        idleAttempts.delete(sessionID);
        console.error(
          `[agent-check] full gate failed after ${MAX_IDLE_ATTEMPTS} attempts; not waking session ${sessionID}`,
        );
        return;
      }
      idleAttempts.set(sessionID, attempts);
      const text = [
        "The project verification gate (npm run ci) failed after your edits. Fix the errors before finishing.",
        "",
        clampOutput(output) || "(no output)",
      ].join("\n");
      try {
        await ctx.session.synthetic({ sessionID, text });
      } catch (error) {
        console.error("[agent-check] failed to wake session:", error);
      }
    });
  },
});
