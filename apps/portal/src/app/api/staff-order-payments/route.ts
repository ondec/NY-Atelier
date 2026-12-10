import { readStaff, staffRequestError, staffBackendHeaders } from "@/lib/staff-session";
import { can } from "@/lib/staff-permissions";
import { apiFetch } from "@/lib/api-fetch";

// Payments taken on a custom or alteration order: the front desk (sales) and finance staff.
async function forward(request: Request, method: "GET" | "POST") {
  const denied = await staffRequestError(request, "orders.read"); if (denied) return denied;
  const staff = await readStaff(request);
  if (!staff || !(can(staff, "sales") || can(staff, "finances"))) return Response.json({ message: "This action is not available for your staff role." }, { status: 403 });
  const reference = new URL(request.url).searchParams.get("reference") ?? "";
  if (!/^[A-Z0-9-]{3,40}$/i.test(reference)) return Response.json({ message: "Choose an order." }, { status: 422 });
  if (method === "POST" && !request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ message: "Open the payment form in this portal." }, { status: 403 });
  try {
    const result = await apiFetch(`/api/demo/staff/orders/${encodeURIComponent(reference)}/payments`, {
      method, cache: "no-store", headers: await staffBackendHeaders(request),
      body: method === "GET" ? undefined : await request.text(), signal: AbortSignal.timeout(10000),
    });
    return Response.json(await result.json(), { status: result.status, headers: { "Cache-Control": "no-store", Vary: "Cookie" } });
  } catch { return Response.json({ message: "Payments are unavailable. Please try again." }, { status: 503 }); }
}
export const GET = (request: Request) => forward(request, "GET");
export const POST = (request: Request) => forward(request, "POST");
