import * as vscode from "vscode";
import { busy } from "./progress";
import { runAndHold, runInTerminal } from "./cliTerminal";
import { isSecretKey } from "./core/names";
import { relativeTime } from "./core/time";
import { asCliError, type SecretMeta, type Session } from "./session";
import { confirmProtectedTarget, keysOf, resolveEnv, resolveKey, runWrite, type EnvTarget, type KeyTarget } from "./targets";

/**
 * "Reveal value" from a hover or the tree. A personal token reads the value
 * without a prompt, so it opens in a dialog with a Copy button. A login
 * needs the password, which the CLI asks for in a terminal, and prints the
 * value there.
 */
export async function revealSecret(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "reveal");
  const cli = session.ready;
  if (!target || !cli || target.view.access.kind !== "allowed") return;
  const { folder, environment, key } = target;

  if (target.view.access.credential === "login") {
    runAndHold(cli.path, `Dopbase · ${key}`, ["secret", "get", environment, key, "--reveal"], folder.uri);
    return;
  }
  let value: string;
  try {
    value = await busy(`Reading ${key}…`, () => session.revealValue(folder, environment, key));
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't read ${key}: ${asCliError(error).message}`);
    return;
  }
  const choice = await vscode.window.showInformationMessage(`${key} in ${environment}`, { modal: true, detail: value }, "Copy");
  if (choice === "Copy") await vscode.env.clipboard.writeText(value);
}

/**
 * Sets a value with the CLI's masked prompt in a terminal, so the value goes
 * straight from the keyboard to the CLI. Used for "Add to Dopbase" on a
 * missing key too.
 */
export async function setSecret(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "set");
  if (target) await typeValue(session, target);
}

async function typeValue(session: Session, target: KeyTarget): Promise<void> {
  const cli = session.ready;
  if (!cli) return;
  if (!(await confirmProtectedTarget(target, `Change ${target.key}`))) return;
  const { folder, environment, key } = target;
  await runInTerminal(cli.path, `Dopbase · set ${key}`, ["secret", "set", environment, key], folder.uri);
  await session.afterWrite(folder, environment);
}

const FORMATS = [
  { label: "Token", description: "base62:32", detail: "43 letters and digits" },
  { label: "URL-safe token", description: "base64url:32", detail: "43 characters" },
  { label: "Hex", description: "hex:32", detail: "64 characters" },
  { label: "Base64", description: "base64:32", detail: "44 characters" },
];

/**
 * A random value the server makes and never sends back, so it never passes
 * through VS Code. Doppler's extension has nothing like it.
 */
export async function generateSecret(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "generate a value for", { meta: true });
  if (target) await generateValue(session, target);
}

async function generateValue(session: Session, target: KeyTarget): Promise<void> {
  const { folder, environment, key } = target;
  const format = await vscode.window.showQuickPick(FORMATS, { title: `Random value for ${key}`, placeHolder: "The server makes the value" });
  if (!format) return;
  if (target.meta) {
    const go = await vscode.window.showWarningMessage(
      `Replace ${key} in ${environment} with a random value?`,
      { modal: true, detail: "The current value stays in the history, so you can roll back to it." },
      "Replace",
    );
    if (go !== "Replace") return;
  }
  if (!(await confirmProtectedTarget(target, `Change ${key}`))) return;
  const done = await runWrite<SecretMeta>(session, folder, {
    args: ["secret", "set", environment, key, `--generate=${format.description}`],
    confirms: false,
    terminalName: `Dopbase · generate ${key}`,
    failure: `Couldn't generate ${key}`,
    progress: `Generating ${key}…`,
    environment,
  });
  if (!done.ok) return;
  await session.afterWrite(folder, environment);
  const version = done.result ? ` (version ${done.result.version})` : "";
  const choice = await vscode.window.showInformationMessage(
    `${key} in ${environment} has a new random value${version}. The server never sends it back unless you reveal it.`,
    "Reveal",
  );
  if (choice === "Reveal") await revealSecret(session, { folder: folder.uri.toString(), environment, key });
}

export async function deleteSecret(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "delete");
  if (!target) return;
  const { folder, environment, key } = target;
  const go = await vscode.window.showWarningMessage(
    `Delete ${key} from ${environment}?`,
    { modal: true, detail: "Apps and terminals started after this won't get it." },
    "Delete",
  );
  if (go !== "Delete") return;
  if (!(await confirmProtectedTarget(target, `Delete ${key}`))) return;
  const done = await runWrite(session, folder, {
    args: ["secret", "delete", environment, key],
    confirms: true,
    terminalName: `Dopbase · delete ${key}`,
    failure: `Couldn't delete ${key}`,
    progress: `Deleting ${key}…`,
    environment,
  });
  if (done.ok) await session.afterWrite(folder, environment);
}

export async function copySecretName(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "copy");
  if (!target) return;
  await vscode.env.clipboard.writeText(target.key);
  vscode.window.setStatusBarMessage(`Copied ${target.key}`, 2500);
}

/** One row of `dopbase --json secret history`. Never holds a value. */
interface HistoryItem {
  version: number;
  current: boolean;
  restorable: boolean;
  changeType: string;
  actorLabel: string | null;
  createdAt: string;
  sourceVersion: number | null;
}

/**
 * The versions of a secret, newest first, and rollback to one of them. The
 * list never holds values; rollback saves the old value as a new version,
 * so it can itself be undone.
 */
export async function secretHistory(session: Session, args: unknown): Promise<void> {
  const target = await resolveKey(session, args, "see the history of");
  const cli = session.ready;
  if (!target || !cli) return;
  const { folder, environment, key } = target;
  let items: HistoryItem[];
  try {
    const history = await busy(`Reading the history of ${key}…`, () =>
      cli.json<{ items: HistoryItem[] }>(["secret", "history", environment, key], { cwd: folder.uri.fsPath }),
    );
    items = history.items;
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't read the history of ${key}: ${asCliError(error).message}`);
    return;
  }
  const picks = items.map((item) => ({
    label: `${item.current ? "$(check)" : item.restorable ? "$(history)" : "$(circle-slash)"} Version ${item.version}`,
    description: [
      describeChange(item),
      item.actorLabel ? `by ${item.actorLabel}` : undefined,
      relativeTime(item.createdAt),
    ]
      .filter(Boolean)
      .join(" · "),
    detail: item.current ? "Current value" : item.restorable ? "Select to roll back to this value" : "Can't be restored",
    item,
  }));
  const choice = await vscode.window.showQuickPick(picks, { title: `History of ${key} in ${environment}`, placeHolder: "Values are never shown here" });
  if (!choice || choice.item.current || !choice.item.restorable) return;
  await rollback(session, target, choice.item.version);
}

function describeChange(item: HistoryItem): string {
  if (item.sourceVersion !== null) return `rolled back to version ${item.sourceVersion}`;
  return item.changeType;
}

async function rollback(session: Session, target: KeyTarget, version: number): Promise<void> {
  const { folder, environment, key } = target;
  const go = await vscode.window.showWarningMessage(
    `Roll ${key} in ${environment} back to version ${version}?`,
    { modal: true, detail: "Its value is saved again as a new version, so you can undo this the same way." },
    "Roll back",
  );
  if (go !== "Roll back") return;
  if (!(await confirmProtectedTarget(target, `Roll back ${key}`))) return;
  const done = await runWrite<{ version: number }>(session, folder, {
    args: ["secret", "rollback", environment, key, String(version)],
    confirms: true,
    terminalName: `Dopbase · roll back ${key}`,
    failure: `Couldn't roll back ${key}`,
    progress: `Rolling back ${key}…`,
    environment,
  });
  if (!done.ok) return;
  await session.afterWrite(folder, environment);
  const now = done.result ? ` It's version ${done.result.version} now.` : "";
  void vscode.window.showInformationMessage(`${key} has the value of version ${version} again.${now}`);
}

/** A new secret in an environment: a typed value or a generated one. */
export async function newSecret(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "add a secret to");
  if (!target) return;
  const keys = await keysOf(session, target);
  if (!keys) return;
  const taken = new Set(keys.map((meta) => meta.key));
  const key = await vscode.window.showInputBox({
    title: `New secret in ${target.environment}`,
    prompt: "Letters, digits and _, not starting with a digit",
    placeHolder: "API_KEY",
    validateInput: (value) => {
      if (!isSecretKey(value)) return "Use letters, digits and _, and don't start with a digit.";
      if (taken.has(value)) return `${target.environment} already has ${value}.`;
      return undefined;
    },
  });
  if (!key) return;
  await chooseValue(session, { ...target, key });
}

/** How a key gets its first value. */
export async function chooseValue(session: Session, target: EnvTarget & { key: string }): Promise<void> {
  const how = await vscode.window.showQuickPick(
    [
      { label: "$(keyboard) Type the value", detail: "The CLI asks for it in a terminal and hides what you type", generate: false },
      { label: "$(sparkle) Generate a random value", detail: "The server makes it and never sends it back", generate: true },
    ],
    { title: `Value for ${target.key} in ${target.environment}` },
  );
  if (!how) return;
  if (how.generate) await generateValue(session, target);
  else await typeValue(session, target);
}
