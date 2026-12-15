import { execFile } from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  timeoutMs: number;
  maxBuffer?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult { code: number; stdout: string; stderr: string }

export type RunFile = (file: string, args: string[], options: RunOptions) => Promise<RunResult>;

export class CommandTimeoutError extends Error {
  constructor(readonly file: string, readonly timeoutMs: number) {
    super(`${file} timed out after ${timeoutMs} ms`);
    this.name = 'CommandTimeoutError';
  }
}

export class CommandSpawnError extends Error {
  constructor(readonly file: string, readonly reason: string) {
    super(`Could not run ${file}: ${reason}`);
    this.name = 'CommandSpawnError';
  }
}

const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024;

// A non-zero exit is data (git uses 128 for "not a repository"), while the
// other failures mean the command never produced a trustworthy answer.
export const runFile: RunFile = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs,
        maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ code: 0, stdout, stderr });
          return;
        }
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
        if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new CommandSpawnError(file, 'output exceeded the buffer limit'));
          return;
        }
        if (failure.killed || failure.signal === 'SIGTERM') {
          reject(new CommandTimeoutError(file, options.timeoutMs));
          return;
        }
        if (typeof failure.code === 'number') {
          resolve({ code: failure.code, stdout, stderr });
          return;
        }
        reject(new CommandSpawnError(file, failure.message));
      },
    );
  });
