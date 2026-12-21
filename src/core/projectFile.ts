/**
 * The `dopbase.json` that `dopbase init` writes, for a project and
 * environment that already exist. The CLI has no command that writes one
 * without creating the project, so the extension writes the same shape.
 */
export function projectFileText(server: string, project: string, environment: string): string {
  const file = {
    $schema: "https://docs.dopbase.com/schema/dopbase.json",
    server,
    project,
    environment,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * A project or environment name typed into the setup wizard. It reaches
 * the CLI as an argument, so it may not start with `-` or hold a `/`; the
 * server applies its own naming rules and the CLI reports them.
 */
export function isNewName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(value);
}

/** A folder name turned into a name the wizard can suggest: `My App` becomes `my-app`. */
export function suggestName(folderName: string): string {
  const slug = folderName
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 63);
  return slug || "app";
}
