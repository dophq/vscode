import { describe, expect, it } from "vitest";
import { findEnvRefs, isDotenvFile, nameEditBefore, refAt } from "../../src/core/envRefs";

const keys = (text: string, dotenv = false) => findEnvRefs(text, dotenv).map((ref) => ref.key);

describe("findEnvRefs", () => {
  it("finds reads in JavaScript", () => {
    expect(keys('const a = process.env.DATABASE_URL; const b = process.env["STRIPE_KEY"];')).toEqual([
      "DATABASE_URL",
      "STRIPE_KEY",
    ]);
  });

  it("finds reads in Python, Go and Rust", () => {
    const text = [
      'os.environ["PY_KEY"]',
      'os.getenv("PY_OTHER")',
      'os.Getenv("GO_KEY")',
      'std::env::var("RUST_KEY")',
    ].join("\n");
    expect(keys(text)).toEqual(["PY_KEY", "PY_OTHER", "GO_KEY", "RUST_KEY"]);
  });

  it("doesn't take a method named getenv on some object for a read", () => {
    expect(keys('config.getenv("NOT_A_READ")')).toEqual([]);
  });

  it("finds keys on .env lines, with or without export", () => {
    expect(keys("# comment\nDATABASE_URL=postgres://x\nexport API_KEY = abc\n", true)).toEqual(["DATABASE_URL", "API_KEY"]);
  });

  it("gives the offsets of the name itself", () => {
    const text = "x = process.env.PORT";
    const [ref] = findEnvRefs(text);
    expect(text.slice(ref!.start, ref!.end)).toBe("PORT");
  });
});

describe("refAt", () => {
  it("returns the reference under the cursor", () => {
    const line = "connect(process.env.DATABASE_URL, process.env.REDIS_URL)";
    expect(refAt(line, line.indexOf("REDIS_URL") + 2)?.key).toBe("REDIS_URL");
  });

  it("returns nothing on the accessor itself", () => {
    expect(refAt("process.env.PORT", 3)).toBeUndefined();
  });
});

describe("nameEditBefore", () => {
  it("replaces from the dot after a dot accessor", () => {
    expect(nameEditBefore("const url = process.env.DATA")).toEqual({ typed: "DATA", start: 23, lead: "." });
  });

  it("replaces from the name after a quote accessor", () => {
    expect(nameEditBefore('os.environ["')).toEqual({ typed: "", start: 12, lead: "" });
  });

  it("returns undefined away from an accessor", () => {
    expect(nameEditBefore("const url = config.DATA")).toBeUndefined();
  });
});

describe("isDotenvFile", () => {
  it("matches .env and its variants only", () => {
    expect(["/a/.env", "/a/.env.local", "C:\\a\\.env.example", "/a/env.ts", "/a/.envrc"].map(isDotenvFile)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});
