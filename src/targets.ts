import * as vscode from "vscode";
import { busy } from "./progress";
import { runInTerminal } from "./cliTerminal";
import { findEnvironment, treatAsProtected } from "./core/environment";
import { isEnvironmentRef, isSecretKey } from "./core/names";
import { relativeTime } from "./core/time";
import { asCliError, type EnvironmentRecord, type FolderView, type SecretMeta, type Session } from "./session";
import { ensureUsable } from "./terminals";

/**
 * What a command acts on, as the tree, a hover link or a quick fix passes
 * it. Command links come from markdown, so every field is checked before it
 * reaches the CLI.
 */
export interface EnvArgs {
  folder: string;
  environment: string;
}

export interface KeyArgs extends EnvArgs {
  key: string;
}

export interface EnvTarget {
  folder: vscode.WorkspaceFolder;
  view: FolderView;
  environment: string;
  /** Undefined when `env list` doesn't have it; such an environment counts as protected. */
  record?: EnvironmentRecord;
}

export interface KeyTarget extends EnvTarget {
  key: string;
  meta?: SecretMeta;
}

export function isEnvArgs(value: unknown): value is EnvArgs {
  const args = value as EnvArgs | undefined;
  return Boolean(args && typeof args.folder === "string" && typeof args.environment === "string" && isEnvironmentRef(args.environment));
}

export function isKeyArgs(value: unknown): value is KeyArgs {
  return isEnvArgs(value) && typeof (value as KeyArgs).key === "string" && isSecretKey((value as KeyArgs).key);
}

/**
 * The environment a command works on: the one passed in, else the active
 * folder's. Undefined when the user has to sign in or pick one first; they
 * have been told.
 */
export async function resolveEnv(session: Session, args: unknown, doing: string): Promise<EnvTarget | undefined> {
  if (!session.ready) {
    void vscode.commands.executeCommand("dopbase.installCli");
    return undefined;
  }
  let folder: vscode.WorkspaceFolder | undefined;
  let environment: string | undefined;
  if (isEnvArgs(args)) {
    folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(args.folder));
    environment = args.environment;
  } else {
    folder = await session.chooseFolder(`Which folder's environment do you want to ${doing}?`);
  }
  if (!folder) return undefined;
  const view = session.view(folder) ?? (await busy("Reading Dopbase status…", () => session.refresh(folder!)));
  if (environment) {
    if (!(await ensureUsable({ ...view, environment }, doing))) return undefined;
  } else {
    if (!(await ensureUsable(view, doing))) return undefined;
    environment = view.environment!;
  }
  const record = view.environments && findEnvironment(view.environments, environment, view.status?.project);
  return { folder, view, environment, record };
}

/** A key passed in, else one picked from the environment's list. */
export async function resolveKey(session: Session, args: unknown, doing: string): Promise<KeyTarget | undefined> {
  const target = await resolveEnv(session, args, doing);
  if (!target) return undefined;
  const keys = await keysOf(session, target);
  if (!keys) return undefined;
  if (isKeyArgs(args)) return { ...target, key: args.key, meta: keys.find((meta) => meta.key === args.key) };
  if (!keys.length) {
    void vscode.window.showInformationMessage(`${target.environment} has no secrets yet.`);
    return undefined;
  }
  const choice = await vscode.window.showQuickPick(
    keys.map((meta) => ({ label: meta.key, description: `v${meta.version} · changed ${relativeTime(meta.updatedAt)}`, meta })),
    { title: `Which secret in ${target.environment} do you want to ${doing}?`, matchOnDescription: false },
  );
  return choice && { ...target, key: choice.meta.key, meta: choice.meta };
}

/** Key names and versions in an environment, never values. Undefined after a failure the user has been told about. */
export async function keysOf(session: Session, target: EnvTarget): Promise<SecretMeta[] | undefined> {
  if (target.environment === target.view.environment && target.view.keys) return [...target.view.keys.values()];
  try {
    return await busy(`Listing secrets in ${target.environment}…`, () =>
      session.ready!.json<SecretMeta[]>(["secret", "list", target.environment], { cwd: target.folder.uri.fsPath }),
    );
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't list the secrets in ${target.environment}: ${asCliError(error).message}`);
    return undefined;
  }
}

export function isProtectedTarget(target: EnvTarget): boolean {
  return treatAsProtected(target.record);
}

/** A protected environment needs a yes for every change and every read of all its values. */
export async function confirmProtectedTarget(target: EnvTarget, action: string): Promise<boolean> {
  if (!isProtectedTarget(target)) return true;
  const choice = await vscode.window.showWarningMessage(
    `${target.environment} is a protected environment.`,
    { modal: true, detail: `${action} anyway?` },
    "Continue",
  );
  return choice === "Continue";
}

export type WriteResult<T> = { ok: true; result?: T } | { ok: false };

export interface Write {
  args: string[];
  /** The command asks for confirmation unless it gets `--yes` (delete, rollback, clone, import). */
  confirms: boolean;
  terminalName: string;
  /** Starts the error message: "Couldn't delete API_KEY". */
  failure: string;
  /** Shown in the status bar while it runs: "Deleting API_KEY…". */
  progress: string;
}

/**
 * Runs a change through `dopbase --json`. A command that asks for
 * confirmation gets `--yes`, because the user already confirmed it in VS
 * Code. When the CLI wants a person anyway (a password confirmation, a
 * step-up check), the same command runs in a terminal without `--yes`, so
 * the CLI asks its own question there.
 */
export async function runWrite<T>(session: Session, folder: vscode.WorkspaceFolder, write: Write): Promise<WriteResult<T>> {
  const cli = session.ready;
  if (!cli) return { ok: false };
  const { args, confirms, terminalName, failure, progress } = write;
  try {
    const full = confirms ? [...args, "--yes"] : args;
    // The terminal fallback below waits on a person, so only the call itself shows progress.
    const result = await busy(progress, () => cli.json<T>(full, { cwd: folder.uri.fsPath, timeoutMs: 60_000 }));
    return { ok: true, result };
  } catch (error) {
    const cliError = asCliError(error);
    if (cliError.needsTerminal) {
      const code = await runInTerminal(cli.path, terminalName, args, folder.uri);
      return code === 0 ? { ok: true } : { ok: false };
    }
    void vscode.window.showErrorMessage(`${failure}: ${cliError.message}`);
    return { ok: false };
  }
}
