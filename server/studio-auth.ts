// Night TV studio session check, server side.
//
// Production sits behind nginx auth_request + the independent studio-auth
// service (127.0.0.1:8071). Write operations are already gated there, but
// endpoints that make the server fetch external URLs (link preview) also
// verify the session here, so the check does not depend on a single layer
// and unauthenticated calls get a JSON 401 from the API itself.
//
// Local/desktop use (loopback host, no forwarded host) has no studio-auth
// service and stays usable, matching upstream's local-only behaviour.
// Any public/forwarded host fails closed: no cookie, an invalid cookie, or
// an unreachable auth service all mean "not authenticated".
const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;

export function studioAuthRequired(request: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NIGHT_TV_REQUIRE_STUDIO_AUTH === '1') return true;
  if (env.NIGHT_TV_REQUIRE_STUDIO_AUTH === '0') return false;
  const forwardedHost = request.headers.get('x-forwarded-host');
  if (forwardedHost) return !LOOPBACK.test(forwardedHost.trim());
  const host = request.headers.get('host') ?? new URL(request.url).host;
  return !LOOPBACK.test(host.trim());
}

export async function isStudioAuthenticated(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!studioAuthRequired(request, env)) return true;
  const cookie = request.headers.get('cookie');
  if (!cookie) return false;
  const base = (env.NIGHT_TV_STUDIO_AUTH_URL || 'http://127.0.0.1:8071').replace(/\/+$/, '');
  try {
    const response = await fetchImpl(`${base}/status`, {
      headers: { cookie },
      signal: AbortSignal.timeout(3_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export const loginRequiredBody = { error: 'login_required', code: 'LOGIN_REQUIRED', login: '/studio/login' };
