import { CLIENT_IP_HEADER, isClientIP } from '../../../../packages/shared/api-client';

// Only the named InternalApi entrypoint may call this. The public HTTP entrypoint ignores
// X-NY-Client-IP. Caller bindings must target InternalApi and use forwardClientRequest().
export function trustedBindingRequest(request: Request): Request | null {
  const ip = request.headers.get(CLIENT_IP_HEADER);
  if (!isClientIP(ip)) return null;
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  headers.set('CF-Connecting-IP', ip);
  return new Request(request, { headers });
}
