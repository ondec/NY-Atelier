import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { clientIp } from "@/lib/public-api";
import { accountRoute, bindingCookie, customerCookie, packBinding, startBody, unpackBinding } from "@/lib/customer-session";
import { apiFetch } from "@/lib/api-fetch";

export const runtime = "nodejs";

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const route = accountRoute((await params).path, request.method);
  if (!route) return Response.json({ message: "Not found." }, { status: 404 });
  const jar = await cookies();
  const token = jar.get(customerCookie.name)?.value;
  if (route.signedIn && !token) return Response.json({ message: "Please sign in." }, { status: 401 });

  let body: string | undefined;
  if (request.method !== "GET") {
    // JSON only: a plain cross-site form cannot send it, so the cookie can't be used from another site.
    if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ message: "Expected JSON." }, { status: 415 });
    const text = await request.text();
    if (text.length > 16 * 1024) return Response.json({ message: "The request is too large." }, { status: 413 });
    let parsed = text ? JSON.parse(text) as Record<string, unknown> : {};
    if (route.path.endsWith("/auth/verify")) {
      // Only this browser's own start can carry a password into the sign-in.
      const rest = { ...parsed };
      delete rest.passwordBinding;
      const binding = unpackBinding(jar.get(bindingCookie.name)?.value, parsed.challengeId);
      parsed = binding ? { ...rest, passwordBinding: binding } : rest;
    }
    body = JSON.stringify(route.path.endsWith("/auth/start") ? startBody(parsed) : parsed);
  }

  const ip = clientIp(request);
  let response: Response;
  try {
    response = await apiFetch(route.path, {
      method: route.method, body, cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: {
        Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(ip ? { "X-Forwarded-For": ip } : {}),
        ...(route.signedIn && token ? { Authorization: `Bearer ${Buffer.from(token, "base64url").toString()}` } : {}),
      },
    });
  } catch {
    return Response.json({ message: "The atelier is unavailable right now. Try again shortly." }, { status: 503 });
  }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  const packed = route.path.endsWith("/auth/start") && response.ok ? packBinding(data) : null;
  delete data.passwordBinding;

  if (route.signsIn && response.ok && typeof data.token === "string") {
    const expires = typeof data.expiresAt === "string" ? new Date(data.expiresAt) : undefined;
    const reply = NextResponse.json({ customer: data.customer }, { status: 200, headers: { "Cache-Control": "no-store" } });
    reply.cookies.set(customerCookie.name, Buffer.from(data.token).toString("base64url"), { ...customerCookie.options, ...(expires ? { expires } : {}) });
    return reply;
  }
  const reply = NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "no-store" } });
  if (packed) reply.cookies.set(bindingCookie.name, packed, bindingCookie.options);
  // Signed out, or the session ended: drop the cookie.
  if (route.signsOut || response.status === 401) reply.cookies.set(customerCookie.name, "", { ...customerCookie.options, maxAge: 0 });
  return reply;
}

export { handle as GET, handle as POST, handle as PATCH };
