import { describe, expect, it } from "vitest";
import {
  alreadyRead,
  connectionFailure,
  isRead,
  lastGood,
  reconnectDelayMs,
  retriesRead,
  writeFailure,
} from "../../src/core/connection";

// Messages as dopbase 0.2.5 prints them, after parseCliJson joins the lines.
const REFUSED =
  "Could not connect to Dopbase at http://localhost:8899. Check that the server is running and verify the active server with `dopbase status`.";
const RESET =
  "The request to Dopbase at http://localhost:8899 failed before a response was received. Check DNS, TLS, proxy, and network settings, then try again.";
const CLI_TIMEOUT =
  "Dopbase at http://localhost:8899 did not respond within 30 seconds. Check the network connection and that the server is running, then try again.";

describe("connectionFailure", () => {
  it("knows nothing was sent when the CLI couldn't connect", () => {
    expect(connectionFailure(REFUSED, false)).toBe("unreachable");
  });

  it("knows the request may have been sent when the connection dropped", () => {
    expect(connectionFailure(RESET, false)).toBe("no-response");
  });

  it("reads the CLI's own 30-second limit as a timeout", () => {
    expect(connectionFailure(CLI_TIMEOUT, false)).toBe("timeout");
  });

  it("reads a call the extension stopped as a timeout, whatever its text", () => {
    expect(connectionFailure("dopbase secret got no answer in 75 seconds.", true)).toBe("timeout");
  });

  it("tells a proxy's 502, 503 and 504 apart", () => {
    const kinds = ["502 Bad Gateway", "503 Service Unavailable", "504 Gateway Timeout"].map((status) =>
      connectionFailure(`server returned ${status} (non-JSON response)`, false),
    );
    expect(kinds).toEqual(["no-response", "unavailable", "timeout"]);
  });

  it("leaves a refusal from the server alone", () => {
    expect(connectionFailure("Your access to this environment does not allow this.", false)).toBeUndefined();
  });
});

describe("isRead", () => {
  it("counts listing, reading and status as reads", () => {
    const reads = [["status"], ["env", "list"], ["secret", "list", "shop/dev"], ["secret", "get", "shop/dev", "API_KEY", "--reveal"], ["secret", "history", "shop/dev", "API_KEY"]];
    expect(reads.map(isRead)).toEqual([true, true, true, true, true]);
  });

  it("never counts a change as a read", () => {
    const writes = [["secret", "set", "shop/dev", "API_KEY"], ["secret", "delete", "shop/dev", "API_KEY"], ["secret", "rollback", "shop/dev", "API_KEY", "3"], ["env", "create", "shop/qa"], ["logout"]];
    expect(writes.map(isRead)).toEqual([false, false, false, false, false]);
  });

  it("counts an import as a read only when it's a dry run", () => {
    expect([isRead(["import", "shop/dev", ".env", "--dry-run"]), isRead(["import", "shop/dev", ".env", "--yes"])]).toEqual([true, false]);
  });
});

describe("retriesRead", () => {
  it("tries again after a fast failure but not after a timeout", () => {
    expect([retriesRead("unreachable"), retriesRead("no-response"), retriesRead("unavailable"), retriesRead("timeout"), retriesRead(undefined)]).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("reconnectDelayMs", () => {
  it("doubles from 5 seconds and stops at a minute", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(reconnectDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
  });
});

describe("alreadyRead", () => {
  it("skips a file event a later load has read", () => {
    expect(alreadyRead(2_000, 1_000)).toBe(true);
  });

  it("refreshes for a change made after the last load started", () => {
    expect(alreadyRead(1_000, 2_000)).toBe(false);
  });

  it("refreshes for a deleted file, which has no time", () => {
    expect(alreadyRead(2_000, undefined)).toBe(false);
  });

  it("refreshes when nothing has loaded yet", () => {
    expect(alreadyRead(undefined, 1_000)).toBe(false);
  });
});

describe("lastGood", () => {
  const previous = { identity: "server|login|ana", value: ["development", "production"], at: 1_000 };

  it("shows a fresh list, read now", () => {
    expect(lastGood(["staging"], undefined, previous, "server|login|ana", 5_000)).toEqual({ value: ["staging"], at: 5_000, stale: false });
  });

  it("keeps the previous list, with its time, when the server couldn't be reached", () => {
    expect(lastGood(undefined, "unreachable", previous, "server|login|ana", 5_000)).toEqual({ value: previous.value, at: 1_000, stale: true });
  });

  it("drops a list that belongs to another account or environment", () => {
    expect(lastGood(undefined, "unreachable", previous, "server|login|bo", 5_000)).toEqual({ stale: false });
  });

  it("drops the list when the server answered with a refusal", () => {
    expect(lastGood(undefined, undefined, previous, "server|login|ana", 5_000)).toEqual({ stale: false });
  });
});

describe("writeFailure", () => {
  it("warns that a change may have gone through when the server didn't answer", () => {
    expect(writeFailure("Couldn't delete API_KEY", CLI_TIMEOUT, "timeout")).toEqual({
      text: `Couldn't delete API_KEY. ${CLI_TIMEOUT} The server may have made the change anyway, so check before you try again.`,
      retry: false,
    });
  });

  it("offers a retry when the change surely didn't reach the server", () => {
    expect(writeFailure("Couldn't delete API_KEY", REFUSED, "unreachable")).toEqual({ text: `Couldn't delete API_KEY: ${REFUSED}`, retry: true });
  });

  it("offers no retry when the server refused the change", () => {
    expect(writeFailure("Couldn't delete API_KEY", "Not allowed.", undefined).retry).toBe(false);
  });
});
