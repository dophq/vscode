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

/** The parts of a Python (debugpy) launch configuration this extension reads or sets. */
export interface PythonLaunchConfig {
  type: string;
  request: string;
  python?: string | string[];
  debugLauncherPython?: string;
  debugAdapterPython?: string;
  dopbase?: boolean;
  [key: string]: unknown;
}

export function shouldWrapPython(config: PythonLaunchConfig, enabled: boolean): boolean {
  if (!enabled || config.dopbase === false) return false;
  if (config.request !== "launch") return false;
  if (!["debugpy", "python"].includes(config.type)) return false;
  return !(Array.isArray(config.python) && isDopbase(config.python[0]));
}

/**
 * Puts `dopbase run <env> --` in front of the interpreter. debugpy takes
 * `python` as an array and starts the program with all of it, but it also
 * starts its launcher and adapter with `python[0]` unless
 * `debugLauncherPython` and `debugAdapterPython` are set, so both keep the
 * real interpreter. Undefined when the interpreter isn't known yet: the
 * Python extension fills `python` in, and without it there is nothing to
 * wrap.
 */
export function wrapPythonLaunch(config: PythonLaunchConfig, cli: string, environment: string): PythonLaunchConfig | undefined {
  const python = typeof config.python === "string" ? [config.python] : (config.python ?? []);
  const interpreter = python[0];
  if (!interpreter) return undefined;
  return {
    ...config,
    python: [cli, "run", environment, "--", ...python],
    debugLauncherPython: config.debugLauncherPython ?? interpreter,
    debugAdapterPython: config.debugAdapterPython ?? interpreter,
  };
}

/**
 * The command a `dopbase` task runs: the user's command and arguments
 * after `dopbase run <env> --`, each passed as its own word.
 */
export function taskArgs(environment: string, command: string, args: string[] = []): string[] {
  return ["run", environment, "--", command, ...args];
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
