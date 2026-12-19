import * as vscode from "vscode";
import type { CliLogger } from "./cli";

/**
 * The "Dopbase" output channel. It records which commands ran and how they
 * ended, never their output, so no secret value can land here. It never
 * opens itself: only "Dopbase: Show log" or a notification button shows it.
 */
export class Log implements CliLogger, vscode.Disposable {
  private readonly channel = vscode.window.createOutputChannel("Dopbase", { log: true });

  command(args: string[], cwd: string): void {
    this.channel.debug(`dopbase ${args.join(" ")}  (in ${cwd})`);
  }

  result(args: string[], code: number | null, ms: number): void {
    const line = `dopbase ${args.join(" ")} exited ${code} after ${ms} ms`;
    if (code === 0) this.channel.debug(line);
    else this.channel.warn(line);
  }

  failure(args: string[], message: string): void {
    this.channel.warn(`dopbase ${args.join(" ")}: ${message}`);
  }

  info(message: string): void {
    this.channel.info(message);
  }

  warn(message: string): void {
    this.channel.warn(message);
  }

  show(): void {
    this.channel.show(true);
  }

  dispose(): void {
    this.channel.dispose();
  }
}
