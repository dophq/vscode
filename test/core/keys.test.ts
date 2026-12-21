import { describe, expect, it } from "vitest";
import { compareKeys, unusedKeys } from "../../src/core/keys";

describe("compareKeys", () => {
  it("lists the keys each environment is missing", () => {
    const result = compareKeys(["API_KEY", "DB_URL", "SENTRY_DSN"], ["API_KEY", "STRIPE_KEY"]);
    expect([result.onlyInBase, result.onlyInOther, result.inBoth]).toEqual([["DB_URL", "SENTRY_DSN"], ["STRIPE_KEY"], ["API_KEY"]]);
  });

  it("sorts each list by name", () => {
    expect(compareKeys(["ZED", "ALPHA", "MID"], []).onlyInBase).toEqual(["ALPHA", "MID", "ZED"]);
  });
});

describe("unusedKeys", () => {
  it("returns the stored keys no code reads", () => {
    expect([...unusedKeys(["API_KEY", "OLD_TOKEN", "DB_URL"], new Set(["API_KEY", "DB_URL", "PORT"]))]).toEqual(["OLD_TOKEN"]);
  });
});
