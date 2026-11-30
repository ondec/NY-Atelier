// The one way the staff workspace's server code reaches the NY Atelier API.
// On Cloudflare (NY_CLOUDFLARE=1, set in wrangler.jsonc) it calls the API Worker through the API service binding,
// entrypoint InternalApi: no public hop, and the visitor's IP travels in the trusted X-NY-Client-IP header.
// Elsewhere (Render, local dev, tests) it calls API_BASE_URL as before.
import { headers as requestHeaders } from "next/headers";
import { forwardClientRequest } from "../../../../packages/shared/api-client";

type Binding = { fetch(request: Request): Promise<Response> };

export const apiOrigin = () => process.env.API_BASE_URL ?? "http://127.0.0.1:8000";
export const onCloudflare = () => process.env.NY_CLOUDFLARE === "1";

async function binding(): Promise<Binding> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const env = (await getCloudflareContext({ async: true })).env as { API?: Binding };
  if (!env.API) throw new Error("The API service binding is not configured.");
  return env.API;
}

/** The visitor's IP as Cloudflare saw it, for the binding's trusted forwarding header. */
export async function visitorRequest(): Promise<Request> {
  const ip = (await requestHeaders()).get("cf-connecting-ip") ?? "";
  return new Request("https://workspace.internal/", { headers: { "CF-Connecting-IP": ip } });
}

/** `path` starts with /, for example /api/staff/auth/me. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith("/")) throw new Error("API paths start with /.");
  if (!onCloudflare()) return fetch(`${apiOrigin()}${path}`, init);
  const upstream = new Request(`https://api.internal${path}`, init);
  return (await binding()).fetch(forwardClientRequest(await visitorRequest(), upstream));
}
