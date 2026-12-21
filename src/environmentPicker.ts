import * as vscode from "vscode";
import { busy } from "./progress";
import { ensureUsable } from "./terminals";
import { describeSource, envLabel, type FolderView, type Session } from "./session";

/**
 * Picks the environment for this window. The list comes from `env list`,
 * which only returns environments the signed-in account can reach. The
 * pick is kept in workspace state and passed to the CLI as the environment
 * argument; the committed project file is never edited.
 */
type Item = vscode.QuickPickItem & { value?: string; reset?: boolean };

export async function pickEnvironment(session: Session): Promise<void> {
  const folder = await session.chooseFolder("Pick an environment for which folder?");
  if (!folder) return;
  const view = await busy("Reading environments…", () => session.refresh(folder));
  if (view.access.kind !== "allowed") {
    await ensureUsable(view, "pick an environment");
    return;
  }
  if (!view.environments) {
    void vscode.window.showErrorMessage(`Couldn't list environments: ${view.error?.message ?? "no answer from the CLI"}`);
    return;
  }
  const choice = await vscode.window.showQuickPick(pickItems(view), {
    title: "Dopbase environment for this window",
    placeHolder: view.status?.project_file
      ? "The project file's choice applies until you pick another here"
      : "Only environments you can reach are listed",
    matchOnDescription: true,
  });
  if (!choice) return;
  if (choice.reset) await session.setPicked(folder, undefined);
  // Picking what the project file already chooses needs no pick. Without a
  // project file the pick is what turns Dopbase on for the folder, so keep it.
  else if (choice.value) {
    const same = choice.value === view.status?.environment && Boolean(view.status?.project_file);
    await session.setPicked(folder, same ? undefined : choice.value);
  }
}

function pickItems(view: FolderView): Item[] {
  if (!view.environments) return [];
  const items: Item[] = [];
  const fromCli = view.status?.environment;
  if (view.picked) {
    items.push({
      label: "$(discard) Stop overriding",
      description: fromCli && view.status ? `use ${fromCli} from ${describeSource(view.status) ?? "the CLI"}` : "use what the CLI picks",
      reset: true,
    });
  }
  const byProject = new Map<string, typeof view.environments>();
  for (const record of view.environments) {
    const list = byProject.get(record.projectName) ?? [];
    list.push(record);
    byProject.set(record.projectName, list);
  }
  // The project file's project first, so a monorepo folder starts in the right place.
  const projects = [...byProject.keys()].sort((a, b) =>
    a === view.status?.project ? -1 : b === view.status?.project ? 1 : a.localeCompare(b),
  );
  for (const project of projects) {
    items.push({ label: project, kind: vscode.QuickPickItemKind.Separator });
    for (const record of byProject.get(project)!) {
      const label = envLabel(record);
      items.push({
        label: `${record.protected ? "$(lock)" : "$(key)"} ${record.name}`,
        description: [
          label === view.environment ? "current" : undefined,
          record.protected ? "protected" : undefined,
          `${record.secretCount} secret${record.secretCount === 1 ? "" : "s"}`,
        ]
          .filter(Boolean)
          .join(" · "),
        value: label,
      });
    }
  }

  return items;
}
