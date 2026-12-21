/**
 * Files committed on purpose as templates. They hold placeholders, not
 * secrets, so the extension never offers to import them.
 */
const TEMPLATE_SUFFIXES = ["example", "sample", "template", "dist", "defaults", "schema"];

/** A `.env` file worth offering to import: `.env`, `.env.local`, `.env.production`, not `.env.example`. */
export function isImportCandidate(fileName: string): boolean {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  if (base === ".env") return true;
  if (!base.startsWith(".env.")) return false;
  const parts = base.slice(".env.".length).toLowerCase().split(".");
  return parts[0] !== "" && !parts.some((part) => TEMPLATE_SUFFIXES.includes(part)) && !base.endsWith(".vault");
}

/**
 * Whether a `.gitignore` already lists the file. It knows plain names,
 * paths and `*` globs on the base name, which is what people write for
 * `.env` files. It only decides whether to offer adding a line, so a
 * pattern it can't read costs one extra line in `.gitignore`.
 */
export function gitignoreLists(gitignore: string, relativePath: string): boolean {
  const path = relativePath.replace(/\\/g, "/");
  const base = path.split("/").pop() ?? path;
  let listed = false;
  for (const raw of gitignore.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const pattern = (negated ? line.slice(1) : line).replace(/^\//, "");
    const matches = pattern.includes("/") ? globMatch(pattern, path) : globMatch(pattern, base);
    if (matches) listed = !negated;
  }
  return listed;
}

function globMatch(pattern: string, name: string): boolean {
  const regex = new RegExp(`^${pattern.split("*").map(escapeRegex).join("[^/]*")}$`);
  return regex.test(name);
}

function escapeRegex(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
