import { staffBackendHeaders, staffRequestError } from "@/lib/staff-session";
import { studioJson } from "@/lib/studio-access";
import { apiFetch } from "@/lib/api-fetch";

/** Owner-only Team proxy. Invitation responses can contain a one-use setup link, so they are never cached. */
export async function teamBackend(request: Request, path: string, method: "GET" | "POST" | "PATCH" = "GET", withBody = false) {
  const denied = await staffRequestError(request, "team"); if (denied) return denied;
  try {
    const body = withBody ? JSON.stringify(await studioJson(request, 4096)) : undefined;
    const response = await apiFetch(`/api/demo/staff/team${path}`, {
      method, body, cache: "no-store", headers: await staffBackendHeaders(request), signal: AbortSignal.timeout(20000),
    });
    return Response.json(await response.json(), { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ message: "The team directory is unavailable. Please try again." }, { status: 503 }); }
}
