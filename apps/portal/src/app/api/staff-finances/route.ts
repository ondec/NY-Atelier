import { staffRequestError, staffBackendHeaders } from "@/lib/staff-session";
import { apiFetch } from "@/lib/api-fetch";

// One proxy for the finance ledger. `path` picks the backend resource; every other query value is passed on.
const ID = "[a-f0-9-]{36}";
const ALLOWED: Record<"GET" | "POST" | "PATCH", RegExp> = {
  GET: /^(summary|ledger|report|bills)$/,
  POST: new RegExp(`^(entries|bills|entries/${ID}/void|bills/${ID}/pay)$`, "i"),
  PATCH: new RegExp(`^(entries|bills)/${ID}$`, "i"),
};
async function forward(request: Request, method: "GET" | "POST" | "PATCH") {
  const denied = await staffRequestError(request, "finances"); if (denied) return denied;
  const url = new URL(request.url), path = url.searchParams.get("path") ?? "";
  if (!ALLOWED[method].test(path)) return Response.json({ message: "Choose a finance record." }, { status: 404 });
  if (method !== "GET" && !request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ message: "Open the finance form in this portal." }, { status: 403 });
  url.searchParams.delete("path");
  const query = url.searchParams.toString();
  try {
    const result = await apiFetch(`/api/demo/staff/finances/${path}${query ? `?${query}` : ""}`, {
      method, cache: "no-store", headers: await staffBackendHeaders(request),
      body: method === "GET" ? undefined : await request.text(), signal: AbortSignal.timeout(10000),
    });
    return Response.json(await result.json(), { status: result.status, headers: { "Cache-Control": "no-store", Vary: "Cookie" } });
  } catch { return Response.json({ message: "Financial records are unavailable. Please try again." }, { status: 503 }); }
}
export const GET = (request: Request) => forward(request, "GET");
export const POST = (request: Request) => forward(request, "POST");
export const PATCH = (request: Request) => forward(request, "PATCH");
