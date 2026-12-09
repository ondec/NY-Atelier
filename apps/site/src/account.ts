// Customer sign-in for the website and shop, ported from the portal (src/lib/customer-session.ts and
// src/app/api/account/[...path]/route.ts). The customer's API token lives in an httpOnly cookie on the site's own
// address and never reaches page scripts. Only the calls listed in accountRoute are passed to the API.
export type AccountRoute = { method: string; path: string; signedIn: boolean; signsIn?: boolean; signsOut?: boolean };

const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function accountRoute(path: string[], method: string): AccountRoute | null {
  switch (`${method} ${path.join('/')}`) {
    case 'POST start': return { method, path: '/api/customer/auth/start', signedIn: false };
    case 'POST verify': return { method, path: '/api/customer/auth/verify', signedIn: false, signsIn: true };
    case 'POST login': return { method, path: '/api/customer/auth/login', signedIn: false, signsIn: true };
    case 'GET me': return { method, path: '/api/customer/auth/me', signedIn: true };
    case 'PATCH me': return { method, path: '/api/customer/auth/me', signedIn: true };
    case 'POST logout': return { method, path: '/api/customer/auth/logout', signedIn: true, signsOut: true };
    case 'GET orders': return { method, path: '/api/customer/orders', signedIn: true };
    case 'GET appointments': return { method, path: '/api/customer/consultations', signedIn: true };
    case 'POST appointments': return { method, path: '/api/customer/consultations', signedIn: true };
  }
  if (method === 'PATCH' && path.length === 2 && path[0] === 'appointments' && uuid.test(path[1])) {
    return { method, path: `/api/customer/consultations/${path[1]}`, signedIn: true };
  }
  return null;
}

/** Start always uses an email code from the website. */
export function startBody(body: Record<string, unknown>): Record<string, unknown> {
  return { channel: 'email', destination: typeof body.email === 'string' ? body.email : '', ...(typeof body.password === 'string' && body.password ? { password: body.password } : {}) };
}

/** `__Host-` cookies need HTTPS; plain http is only ever local development. */
export function customerCookie(secure: boolean) {
  return { name: secure ? '__Host-ny_customer' : 'ny_customer', attributes: `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}` };
}

export function readCookie(header: string | null, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

const toBase64Url = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function fromBase64Url(value: string): string | null {
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  } catch { return null; }
}
export const encodeToken = toBase64Url;

/** Keeps the start-time password binding (see the API's customers/service.ts start()) on this browser only. */
export function bindingCookie(secure: boolean) {
  return { name: secure ? '__Host-ny_signin_bind' : 'ny_signin_bind', attributes: `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}` };
}
const hex64 = /^[a-f0-9]{64}$/;
/** `challengeId.binding` for the cookie, or null. */
export function packBinding(data: Record<string, unknown>): string | null {
  return typeof data.challengeId === 'string' && uuid.test(data.challengeId) && typeof data.passwordBinding === 'string' && hex64.test(data.passwordBinding) ? `${data.challengeId}.${data.passwordBinding}` : null;
}
/** The binding stored for this challenge, if any. */
export function unpackBinding(stored: string | null | undefined, challengeId: unknown): string | null {
  if (!stored || typeof challengeId !== 'string') return null;
  const [id, binding] = stored.split('.');
  return id === challengeId && hex64.test(binding ?? '') ? binding : null;
}
