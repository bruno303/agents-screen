import type * as vscode from 'vscode';
import type { Logger } from '../../application/ports';

export class OutputLogger implements Logger {
  constructor(private readonly channel: vscode.OutputChannel) {}

  info(m: string): void { this.write('INFO', m); }
  warn(m: string): void { this.write('WARN', m); }
  error(m: string): void { this.write('ERROR', m); }

  private write(level: string, message: string): void {
    this.channel.appendLine(`${new Date().toISOString()} [${level}] ${message}`);
  }
}
