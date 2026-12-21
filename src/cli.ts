import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import * as os from "node:os";
import { CliError, parseCliJson } from "./core/cliOutput";
import { isRead, retriesRead } from "./core/connection";
import { binaryCandidates } from "./core/locate";
import { cmdCommandLine } from "./core/names";
import { parseVersion } from "./core/version";

export interface Located {
  path: string;
  version: string;
}

export interface LocateResult {
  found?: Located;
  /** Every place that was checked, for the "not found" message. */
  searched: string[];
}

/** Finds the first candidate that runs and prints a version. */
export async function locateCli(configured: string): Promise<LocateResult> {
  const searched = binaryCandidates({
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    configured,
  });
  for (const candidate of searched) {
    try {
      await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    } catch {
      continue;
    }
    const version = await readVersion(candidate);
    if (version) return { found: { path: candidate, version }, searched };
  }
  return { searched };
}

function readVersion(binary: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const viaShell = binary.endsWith(".cmd");
    const file = viaShell ? cmdCommandLine(binary, ["--version"]) : binary;
    execFile(file, viaShell ? [] : ["--version"], { timeout: 5000, shell: viaShell }, (error, stdout) => {
      resolve(error ? undefined : parseVersion(stdout));
    });
  });
}

export interface RunOptions {
  cwd: string;
  timeoutMs?: number;
}

/**
 * The CLI waits 30 seconds for each request and some commands make two or
 * three, so a slow server can take longer than that and still answer. This
 * only stops a call that is stuck; the CLI's own limit reports first.
 */
const STUCK_MS = 75_000;
/** Pause before the one retry of a read, long enough for a restarting server to listen again. */
const RETRY_PAUSE_MS = 1_000;

export interface CliLogger {
  command(args: string[], cwd: string): void;
  result(args: string[], code: number | null, ms: number): void;
  /** Why a call failed, in the CLI's words. Errors never hold a secret value. */
  failure(args: string[], message: string): void;
}

/**
 * Runs `dopbase` without a terminal. With no TTY the CLI never prompts: it
 * fails with a message instead, which is what keeps passwords, tokens and
 * the trust question inside a real terminal.
 */
export class Cli {
  constructor(
    readonly path: string,
    readonly version: string,
    private readonly log: CliLogger,
  ) {}

  /**
   * Runs `dopbase --json <args>` and returns the parsed document. A read
   * that couldn't reach the server is tried once more.
   */
  async json<T>(args: string[], options: RunOptions): Promise<T> {
    try {
      return await this.once<T>(args, options);
    } catch (error) {
      if (!(error instanceof CliError) || !isRead(args) || !retriesRead(error.connection)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
      return this.once<T>(args, options);
    }
  }

  private async once<T>(args: string[], options: RunOptions): Promise<T> {
    const full = ["--json", ...args];
    const timeoutMs = options.timeoutMs ?? STUCK_MS;
    const { stdout, stderr, code, timedOut } = await this.exec(full, { ...options, timeoutMs });
    try {
      if (timedOut) {
        const seconds = Math.round(timeoutMs / 1000);
        throw new CliError(`dopbase ${args[0] ?? ""} got no answer in ${seconds} seconds.`, undefined, undefined, code, true);
      }
      return parseCliJson<T>(stdout, stderr, code);
    } catch (error) {
      if (error instanceof CliError) this.log.failure(full, error.message);
      throw error;
    }
  }

  private exec(
    args: string[],
    options: RunOptions,
  ): Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
    const viaShell = this.path.endsWith(".cmd");
    // Node runs a .cmd (npm's Windows shim) only through cmd.exe, which
    // would read these characters as syntax.
    if (viaShell && args.some((arg) => /[&|<>^%"!]/.test(arg))) {
      return Promise.reject(new CliError(`Can't pass "${args.join(" ")}" through dopbase.cmd.`, undefined, undefined, null));
    }
    const started = Date.now();
    this.log.command(args, options.cwd);
    return new Promise((resolve) => {
      const child = execFile(
        viaShell ? cmdCommandLine(this.path, args) : this.path,
        viaShell ? [] : args,
        {
          cwd: options.cwd,
          timeout: options.timeoutMs,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, NO_COLOR: "1" },
          shell: viaShell,
        },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : (child.exitCode ?? 1)) : 0;
          this.log.result(args, code, Date.now() - started);
          resolve({ stdout: String(stdout), stderr: String(stderr), code, timedOut: Boolean(error?.killed) });
        },
      );
      child.stdin?.end();
    });
  }
}

export { CliError };
