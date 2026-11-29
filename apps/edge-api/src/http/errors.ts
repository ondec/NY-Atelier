import type { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../env';

export class ApiError extends Error {
  constructor(public status: ContentfulStatusCode, message: string, public headers: Record<string, string> = {}) {
    super(message);
  }
}
export class ValidationError extends ApiError {
  constructor(public errors: Record<string, string[]>) {
    const messages = Object.values(errors).flat();
    const count = messages.length - 1;
    super(422, (messages[0] ?? 'The given data was invalid.') + (count > 0 ? ` (and ${count} more ${count === 1 ? 'error' : 'errors'})` : ''));
  }
}
export function abort(status: ContentfulStatusCode, message: string): never {
  throw new ApiError(status, message);
}
export function registerErrors(app: Hono<AppEnv>): void {
  app.notFound(c => c.json({ message: `The route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '') || '/'} could not be found.` }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) {
      for (const [name, value] of Object.entries(error.headers)) c.header(name, value);
      return c.json(error instanceof ValidationError ? { message: error.message, errors: error.errors } : { message: error.message }, error.status);
    }
    // Error messages from providers/SQL can contain personal data or secrets. Never return/log them.
    return c.json({ message: 'Server Error' }, 500);
  });
}
