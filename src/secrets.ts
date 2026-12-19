import * as vscode from "vscode";
import { runAndHold, runInTerminal } from "./cliTerminal";
import { isEnvironmentRef, isSecretKey } from "./core/names";
import type { SecretArgs } from "./hover";
import { asCliError, type Session } from "./session";

/**
 * "Reveal value" from a hover. A personal token reads the value without a
 * prompt, so it opens in a dialog with a Copy button. A login needs the
 * password, which the CLI asks for in a terminal, and prints the value
 * there.
 */
export async function revealSecret(session: Session, args: SecretArgs): Promise<void> {
  if (!validArgs(args)) return;
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(args.folder));
  const cli = session.ready;
  if (!folder || !cli) return;
  const view = session.view(folder);
  if (!view || view.access.kind !== "allowed") return;

  if (view.access.credential === "login") {
    runAndHold(cli.path, `Dopbase · ${args.key}`, ["secret", "get", args.environment, args.key, "--reveal"], folder.uri);
    return;
  }
  let value: string;
  try {
    value = await session.revealValue(folder, args.environment, args.key);
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't read ${args.key}: ${asCliError(error).message}`);
    return;
  }
  const choice = await vscode.window.showInformationMessage(
    `${args.key} in ${args.environment}`,
    { modal: true, detail: value },
    "Copy",
  );
  if (choice === "Copy") await vscode.env.clipboard.writeText(value);
}

/**
 * "Add to Dopbase" for a variable the environment doesn't have. The CLI
 * asks for the value with a masked prompt in a terminal, so the value goes
 * straight from the keyboard to the CLI.
 */
export async function addSecret(session: Session, args: SecretArgs): Promise<void> {
  if (!validArgs(args)) return;
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(args.folder));
  const cli = session.ready;
  if (!folder || !cli) return;
  await runInTerminal(cli.path, `Dopbase · add ${args.key}`, ["secret", "set", args.environment, args.key], folder.uri);
  await session.refresh(folder);
}

/** The arguments arrive through a command link, so check them before they reach the CLI. */
function validArgs(args: SecretArgs | undefined): args is SecretArgs {
  return Boolean(args && isEnvironmentRef(args.environment) && isSecretKey(args.key) && typeof args.folder === "string");
}
