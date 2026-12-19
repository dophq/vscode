/** What `dopbase --json status` prints. Every field is safe to log. */
export interface CliStatus {
  config_file: string | null;
  project_file: string | null;
  server: string;
  server_source: "argument" | "environment" | "project" | "config" | "default" | string;
  global_server: string | null;
  authentication: "environment" | "folder_token" | "encrypted_session" | "none" | string;
  identity: "admin" | "human" | "runner" | "personal_token" | "ai_agent" | "unknown" | "none" | string;
  role: string | null;
  email: string | null;
  owner?: string | null;
  project: string | null;
  environment: string | null;
  environment_source: string | null;
  server_status: "connected" | "offline" | string;
  status_source: "live" | "cache" | string;
}

export type Access =
  | { kind: "allowed"; credential: "login" | "personal-token" }
  | { kind: "signed-out" }
  | { kind: "refused"; reason: "runner" | "ai-agent" | "unknown" | "unverified" };

/**
 * Who may use the extension: a person signed in with their login, or with
 * their own personal token. Runner tokens and AI agent tokens are refused.
 *
 * Personal and agent tokens share the `dpp_` prefix. The CLI reports
 * `ai_agent` only after the server says the token has an owner, so while
 * the server hasn't answered (`role` is null) an agent token still reads as
 * `personal_token`. So a personal token counts only once the server has
 * answered for it, either now or earlier in this session (`verifiedBefore`).
 */
export function decideAccess(status: CliStatus, verifiedBefore: boolean): Access {
  if (status.authentication === "none" || status.identity === "none") {
    return { kind: "signed-out" };
  }
  switch (status.identity) {
    case "admin":
    case "human":
      return { kind: "allowed", credential: "login" };
    case "personal_token": {
      const answered = status.server_status === "connected" && status.role !== null;
      if (answered) return { kind: "allowed", credential: "personal-token" };
      return verifiedBefore
        ? { kind: "allowed", credential: "personal-token" }
        : { kind: "refused", reason: "unverified" };
    }
    case "runner":
      return { kind: "refused", reason: "runner" };
    case "ai_agent":
      return { kind: "refused", reason: "ai-agent" };
    default:
      return { kind: "refused", reason: "unknown" };
  }
}

/** The key under which a verified personal token is remembered for the session. */
export function credentialKey(status: CliStatus): string {
  return [status.server, status.authentication, status.project_file ?? "", status.email ?? ""].join("|");
}
