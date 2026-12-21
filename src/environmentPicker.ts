import * as vscode from "vscode";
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

  // The list opens at once from what the session already read, and spins
  // while a fresh read runs: on a far server that read takes a second or
  // more. Names only come from the cache; picking one re-reads everything.
  const pick = vscode.window.createQuickPick<Item>();
  pick.title = "Dopbase environment for this window";
  pick.matchOnDescription = true;
  let view = session.view(folder);
  const fill = (from: FolderView) => {
    const active = pick.activeItems[0]?.value;
    pick.items = pickItems(from);
    pick.placeholder = from.status?.project_file
      ? "The project file's choice applies until you pick another here"
      : "Only environments you can reach are listed";
    const again = pick.items.find((item) => item.value !== undefined && item.value === active);
    if (again) pick.activeItems = [again];
  };
  if (view && usable(view)) fill(view);
  else pick.placeholder = "Loading environments…";
  pick.busy = true;
  pick.show();

  let hidden = false;
  let refused: FolderView | undefined;
  const loaded = session.current(folder).then((fresh) => {
    view = fresh;
    if (hidden) return;
    pick.busy = false;
    if (usable(fresh)) fill(fresh);
    else {
      refused = fresh;
      pick.hide();
    }
  });
  const choice = await new Promise<Item | undefined>((resolve) => {
    pick.onDidAccept(() => {
      resolve(pick.selectedItems[0]);
      pick.hide();
    });
    pick.onDidHide(() => {
      hidden = true;
      resolve(undefined);
    });
  });
  pick.dispose();

  if (!choice) {
    if (!refused) return;
    if (refused.access.kind !== "allowed") await ensureUsable(refused, "pick an environment");
    else void vscode.window.showErrorMessage(`Couldn't list environments: ${refused.error?.message ?? "no answer from the CLI"}`);
    return;
  }
  if (choice.reset) {
    await session.setPicked(folder, undefined);
    return;
  }
  if (!choice.value) return;
  // Picking what the project file already chooses needs no pick. Without a
  // project file the pick is what turns Dopbase on for the folder, so keep it.
  if (!view) await loaded;
  const same = choice.value === view?.status?.environment && Boolean(view?.status?.project_file);
  await session.setPicked(folder, same ? undefined : choice.value);
}

function usable(view: FolderView): boolean {
  return view.access.kind === "allowed" && Boolean(view.environments);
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
