import { apiFetch, onCloudflare } from "@/lib/api-fetch";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // Laravel answers /up; the API Worker answers /healthz.
    const response = await apiFetch(onCloudflare() ? "/healthz" : "/up", {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) return new Response("ok", { headers: { "Cache-Control": "no-store" } });
  } catch { /* Keep health responses free of connection details. */ }
  return new Response("unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
}
