import { staffBackendHeaders } from "@/lib/staff-session";
import { studioJson, studioSameOrigin } from "@/lib/studio-access";
import { apiFetch } from "@/lib/api-fetch";

/** Two-step sign-in for the signed-in staff member's own account. Setup responses hold secrets, so nothing is cached. */
export async function twoStepBackend(request: Request, action: "" | "setup" | "confirm" | "disable") {
  if (action && !studioSameOrigin(request)) return Response.json({ message: "Open NY Office to change two-step sign-in." }, { status: 403 });
  try {
    const response = await apiFetch(`/api/staff/auth/two-factor${action ? "/" + action : ""}`, {
      method: action ? "POST" : "GET", cache: "no-store", headers: await staffBackendHeaders(request),
      body: action ? JSON.stringify(await studioJson(request, 2048)) : undefined, signal: AbortSignal.timeout(15000),
    });
    return Response.json(await response.json(), { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ message: "Two-step sign-in settings are unavailable. Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
