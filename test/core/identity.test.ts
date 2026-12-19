import { describe, expect, it } from "vitest";
import { decideAccess, type CliStatus } from "../../src/core/identity";

// Shapes recorded from `dopbase --json status` 0.2.5 against a real server.
function status(fields: Partial<CliStatus>): CliStatus {
  return {
    config_file: "/home/dev/.dopbase/dopbase.toml",
    project_file: null,
    server: "http://localhost:8941",
    server_source: "config",
    global_server: "http://localhost:8941",
    authentication: "encrypted_session",
    identity: "admin",
    role: "Admin",
    email: "dev@dopbase.com",
    project: null,
    environment: null,
    environment_source: null,
    server_status: "connected",
    status_source: "live",
    ...fields,
  };
}

describe("decideAccess", () => {
  it("allows a saved login", () => {
    expect(decideAccess(status({}), false)).toEqual({ kind: "allowed", credential: "login" });
  });

  it("allows a personal token the server answered for", () => {
    const token = status({ authentication: "environment", identity: "personal_token", role: "Admin", email: null });
    expect(decideAccess(token, false)).toEqual({ kind: "allowed", credential: "personal-token" });
  });

  it("refuses a runner token", () => {
    const runner = status({ authentication: "environment", identity: "runner", role: null, email: null });
    expect(decideAccess(runner, false)).toEqual({ kind: "refused", reason: "runner" });
  });

  it("refuses an AI agent token", () => {
    const agent = status({ authentication: "environment", identity: "ai_agent", role: "AI agent", owner: "dev@dopbase.com" });
    expect(decideAccess(agent, false)).toEqual({ kind: "refused", reason: "ai-agent" });
  });

  // Offline, an agent token reads as personal_token with no role, so it
  // must not get in on a token the server never confirmed.
  it("refuses an offline token it has not verified this session", () => {
    const offline = status({ authentication: "environment", identity: "personal_token", role: null, server_status: "offline" });
    expect(decideAccess(offline, false)).toEqual({ kind: "refused", reason: "unverified" });
  });

  it("keeps an offline token it verified earlier this session", () => {
    const offline = status({ authentication: "environment", identity: "personal_token", role: null, server_status: "offline" });
    expect(decideAccess(offline, true)).toEqual({ kind: "allowed", credential: "personal-token" });
  });

  it("treats no credential as signed out", () => {
    expect(decideAccess(status({ authentication: "none", identity: "none", role: null }), false)).toEqual({ kind: "signed-out" });
  });

  it("refuses an identity it doesn't know", () => {
    expect(decideAccess(status({ identity: "service_account" }), false)).toEqual({ kind: "refused", reason: "unknown" });
  });
});
