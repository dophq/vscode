import { describe, expect, it } from "vitest";
import { isNewName, projectFileText, suggestName } from "../../src/core/projectFile";

describe("projectFileText", () => {
  it("writes the same fields dopbase init writes", () => {
    expect(JSON.parse(projectFileText("https://secrets.example.com", "shop", "dev"))).toEqual({
      $schema: "https://docs.dopbase.com/schema/dopbase.json",
      server: "https://secrets.example.com",
      project: "shop",
      environment: "dev",
    });
  });
});

describe("isNewName", () => {
  it("accepts a plain name", () => {
    expect(isNewName("payment-service")).toBe(true);
  });

  it("rejects what the CLI would read as a flag or a path", () => {
    expect(["--server=evil", "shop/dev", "", "-x"].map(isNewName)).toEqual([false, false, false, false]);
  });
});

describe("suggestName", () => {
  it("turns a folder name into a lowercase slug", () => {
    expect(suggestName("My Shop API")).toBe("my-shop-api");
  });

  it("falls back to app when nothing usable is left", () => {
    expect(suggestName("***")).toBe("app");
  });
});
