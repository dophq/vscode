import * as path from "node:path";

/** The parts of a Node launch configuration this extension reads or sets. */
export interface NodeLaunchConfig {
  type: string;
  request: string;
  runtimeExecutable?: string;
  runtimeArgs?: string[];
  /** `false` keeps this one configuration out of `dopbase run`. */
  dopbase?: boolean;
  [key: string]: unknown;
}

export function shouldWrap(config: NodeLaunchConfig, enabled: boolean): boolean {
  if (!enabled || config.dopbase === false) return false;
  if (config.request !== "launch") return false;
  if (!["node", "pwa-node"].includes(config.type)) return false;
  // Already wrapped, for example a configuration copied from a debug session.
  return !(config.runtimeArgs?.[0] === "run" && isDopbase(config.runtimeExecutable));
}

/**
 * Puts `dopbase run <env> --` in front of the runtime. The JavaScript
 * debugger starts `runtimeExecutable runtimeArgs program args` and attaches
 * through a NODE_OPTIONS bootloader it sets in the environment; `dopbase
 * run` passes inherited variables through untouched (its filter applies to
 * stored secrets only), so the debugger still attaches to the child.
 */
export function wrapNodeLaunch(config: NodeLaunchConfig, cli: string, environment: string): NodeLaunchConfig {
  const runtime = config.runtimeExecutable ?? "node";
  return {
    ...config,
    runtimeExecutable: cli,
    runtimeArgs: ["run", environment, "--", runtime, ...(config.runtimeArgs ?? [])],
  };
}

function isDopbase(executable: string | undefined): boolean {
  if (!executable) return false;
  const base = path.basename(executable).toLowerCase();
  return base === "dopbase" || base === "dopbase.exe" || base === "dopbase.cmd";
}

/**
 * Arguments for the user's shell inside `dopbase run`. VS Code's own macOS
 * profiles start shells as login shells, and so does this, so the same
 * PATH and rc files load as in a plain terminal.
 */
export function shellArgs(shell: string, platform: NodeJS.Platform): string[] {
  const basename = platform === "win32" ? path.win32.basename : path.posix.basename;
  const base = basename(shell).toLowerCase().replace(/\.exe$/, "");
  if (platform === "win32") {
    if (base === "pwsh" || base === "powershell") return ["-NoLogo"];
    return [];
  }
  if (platform === "darwin" && ["zsh", "bash", "fish", "sh"].includes(base)) return ["-l"];
  return [];
}

export function terminalArgs(environment: string, shell: string, platform: NodeJS.Platform): string[] {
  return ["run", environment, "--", shell, ...shellArgs(shell, platform)];
}
