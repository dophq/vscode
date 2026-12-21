/**
 * The admin UI page for an environment's secrets. The server serves the UI
 * at its root, with routes `/projects/:projectRef/:environmentName/secrets`
 * (core/ui/src/router.ts). Undefined for a server address that isn't http
 * or https.
 */
export function adminSecretsUrl(server: string, project: string, environment: string): string | undefined {
  let url: URL;
  try {
    url = new URL(server);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const base = url.toString().replace(/\/+$/, "");
  return `${base}/projects/${encodeURIComponent(project)}/${encodeURIComponent(environment)}/secrets`;
}

/** `dopbase update` links to the release page; anything else isn't opened. */
export function isReleaseUrl(url: string): boolean {
  return /^https:\/\/github\.com\/dophq\/dopbase\/releases\//.test(url);
}
