import { describe, expect, it } from "vitest";
import { gitignoreLists, isImportCandidate } from "../../src/core/dotenv";

describe("isImportCandidate", () => {
  it("offers .env and its environment variants", () => {
    expect([".env", "api/.env.local", ".env.production", ".env.development.local"].map(isImportCandidate)).toEqual([true, true, true, true]);
  });

  it("never offers templates or other files", () => {
    expect([".env.example", ".env.sample", ".env.local.template", ".env.dist", ".envrc", "env", ".env."].map(isImportCandidate)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("gitignoreLists", () => {
  it("knows a file listed by name", () => {
    expect(gitignoreLists("node_modules\n.env\n", ".env")).toBe(true);
  });

  it("knows a file listed by a glob on its name, in any folder", () => {
    expect(gitignoreLists(".env*\n", "services/api/.env.local")).toBe(true);
  });

  it("matches a pattern with a slash against the whole path", () => {
    expect([gitignoreLists("/api/.env*\n", "api/.env.local"), gitignoreLists("/api/.env*\n", "web/.env.local")]).toEqual([true, false]);
  });

  it("lets a later ! line take a file back out", () => {
    expect(gitignoreLists(".env*\n!.env.production\n", ".env.production")).toBe(false);
  });
});
