// Used by the site/portal caller when its API service binding targets entrypoint InternalApi.
export const CLIENT_IP_HEADER = 'X-NY-Client-IP';

export function isClientIP(value: string | null): value is string {
  if (!value || value.length > 45 || value !== value.trim()) return false;
  if (!value.includes(':')) {
    const parts = value.split('.');
    return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  }
  if (!/^[\da-f:.]+$/i.test(value)) return false;
  try { return new URL(`http://[${value}]/`).hostname.startsWith('['); }
  catch { return false; }
}

export function forwardClientRequest(source: Request, upstream: Request): Request {
  const ip = source.headers.get('CF-Connecting-IP');
  if (!isClientIP(ip)) throw new Error('Client identity unavailable.');
  const headers = new Headers(upstream.headers);
  // Replace any user-supplied forwarding values with the platform's original visitor IP.
  headers.delete('CF-Connecting-IP');
  headers.set(CLIENT_IP_HEADER, ip);
  return new Request(upstream, { headers });
}
