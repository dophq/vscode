/**
 * How code reads an environment variable, per language. `prefix` is what
 * comes before the name, so the same table drives hover (prefix + name),
 * diagnostics (every match in a file) and completion (prefix + a partly
 * typed name at the cursor).
 */
interface Accessor {
  prefix: string;
}

const Q = `["'\`]`;

const ACCESSORS: Accessor[] = [
  // JavaScript and TypeScript
  { prefix: String.raw`process\.env\.` },
  { prefix: String.raw`process\.env\[\s*${Q}` },
  { prefix: String.raw`import\.meta\.env\.` },
  { prefix: String.raw`Bun\.env\.` },
  { prefix: String.raw`Deno\.env\.get\(\s*${Q}` },
  // Python
  { prefix: String.raw`os\.environ\[\s*${Q}` },
  { prefix: String.raw`os\.environ\.get\(\s*${Q}` },
  { prefix: String.raw`os\.getenv\(\s*${Q}` },
  // Go
  { prefix: String.raw`os\.Getenv\(\s*${Q}` },
  { prefix: String.raw`os\.LookupEnv\(\s*${Q}` },
  // Rust
  { prefix: String.raw`env::var(?:_os)?\(\s*"` },
  { prefix: String.raw`env!\(\s*"` },
  // Ruby
  { prefix: String.raw`ENV\[\s*${Q}` },
  { prefix: String.raw`ENV\.fetch\(\s*${Q}` },
  // PHP and C
  { prefix: String.raw`\$_ENV\[\s*${Q}` },
  { prefix: String.raw`(?<![\w.])getenv\(\s*${Q}` },
  // Java and C#
  { prefix: String.raw`System\.getenv\(\s*"` },
  { prefix: String.raw`Environment\.GetEnvironmentVariable\(\s*"` },
];

const NAME = "[A-Za-z_][A-Za-z0-9_]*";

/** A `.env` line: `KEY=value` or `export KEY=value`. */
const DOTENV_LINE = new RegExp(`^[ \\t]*(?:export[ \\t]+)?(${NAME})[ \\t]*=`, "gm");

export interface EnvRef {
  key: string;
  /** Offset of the name's first character in the text. */
  start: number;
  end: number;
}

const ALL = new RegExp(ACCESSORS.map((a) => `(?:${a.prefix})(${NAME})`).join("|"), "g");

/** Files named `.env`, `.env.local`, `.env.example` and so on. */
export function isDotenvFile(fileName: string): boolean {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  return base === ".env" || base.startsWith(".env.");
}

/** Every variable the text reads, in order. */
export function findEnvRefs(text: string, dotenv = false): EnvRef[] {
  const pattern = dotenv ? new RegExp(DOTENV_LINE.source, "gm") : new RegExp(ALL.source, "g");
  const refs: EnvRef[] = [];
  for (const match of text.matchAll(pattern)) {
    const key = match.slice(1).find((group) => group !== undefined);
    if (!key || match.index === undefined) continue;
    const start = match.index + match[0].lastIndexOf(key);
    refs.push({ key, start, end: start + key.length });
  }
  return refs;
}

/** The reference under `offset` in one line of text, if any. */
export function refAt(line: string, offset: number, dotenv = false): EnvRef | undefined {
  return findEnvRefs(line, dotenv).find((ref) => offset >= ref.start && offset <= ref.end);
}

const PARTIAL = new RegExp(`(?:${ACCESSORS.map((a) => `(?:${a.prefix})`).join("|")})([A-Za-z0-9_]*)$`);

/** Where a completed name goes in the text before the cursor. */
export interface NameEdit {
  /** The part of the name typed so far. */
  typed: string;
  /** Offset where the replacement starts. */
  start: number;
  /** Text the replacement keeps in front of the name: "." after a dot accessor. */
  lead: string;
}

/**
 * When the text before the cursor ends in an accessor and maybe part of a
 * name, the edit a completion makes. Undefined means no completion here.
 *
 * After a dot accessor (`process.env.`) the edit starts at the dot. VS Code's
 * TypeScript completions start there too, and VS Code ranks items scored
 * against the dot above items scored against nothing, so starting after it
 * puts every key name below the TypeScript guesses.
 */
export function nameEditBefore(linePrefix: string): NameEdit | undefined {
  const typed = linePrefix.match(PARTIAL)?.[1];
  if (typed === undefined) return undefined;
  const nameStart = linePrefix.length - typed.length;
  const lead = linePrefix.charAt(nameStart - 1) === "." ? "." : "";
  return { typed, start: nameStart - lead.length, lead };
}
