import { productApiPrefix, type AuthFailure, type SessionAccount } from '@opendesignai/contracts';
import { shellFetch, type ShellSdk } from '@opendesignai/shell-sdk';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../shared/api-prefix.ts';
import { abortJobRequests } from './job-poll.ts';
import { isStudioAuthenticated } from '../utils/studioAuth.ts';

interface ApiMount {
  manifest: { name: string };
  sdk: Pick<ShellSdk, 'fetch' | 'session'>;
  account?: SessionAccount;
}

type SessionListener = (event: 'reset' | 'dispose') => void;

interface HostedApi {
  send: typeof shellFetch;
  session: ShellSdk['session'];
  requests: AbortController;
  paused: boolean;
  streams: Set<SessionListener>;
}

// undefined means standalone. null keeps late callbacks from reaching the
// shell's /api between teardown and the next hosted mount.
let mounted: HostedApi | null | undefined;

export function isApiMounted(): boolean {
  return !!mounted;
}

function needsLogin(account?: SessionAccount) {
  return account?.state === 'reauth-required' || (account?.state === 'signed-out' && !account.guestMode);
}

// Called by mount after connectShell(ctx.bridge), before rendering the product.
// Unmount the React root and stop the store before calling the returned disposer.
export function mountApi({ manifest, sdk, account }: ApiMount): () => void {
  if (mounted) throw new Error('NightBar TV API already mounted');
  const prefix = productApiPrefix(manifest.name);
  if (prefix !== hostedApiPrefix) throw new Error('Unexpected NightBar TV product name');
  const host: HostedApi = {
    send: sdk.fetch ?? shellFetch, session: sdk.session,
    requests: new AbortController(), paused: needsLogin(account), streams: new Set(),
  };
  const off = sdk.session.on('accountChanged', (next) => {
    if (mounted !== host) return;
    const previous = host.requests;
    host.requests = new AbortController();
    host.paused = needsLogin(next);
    // Also stop polling between HTTP requests, before the next account can issue a read.
    abortJobRequests();
    previous.abort();
    host.streams.forEach(listener => listener('reset'));
  });
  mounted = host;
  return () => {
    if (mounted !== host) return;
    mounted = null;
    off();
    abortJobRequests();
    host.requests.abort();
    host.streams.forEach(listener => listener('dispose'));
    host.streams.clear();
  };
}

export function apiUrl(path = ''): string {
  const prefix = mounted === undefined ? standaloneApiPrefix : hostedApiPrefix;
  for (const base of [hostedApiPrefix, standaloneApiPrefix]) {
    if (path.startsWith(base) && /^[/?#]?$/.test(path.charAt(base.length))) {
      path = path.slice(base.length);
      break;
    }
  }
  return path && !/^[/?#]/.test(path) ? prefix + '/' + path : prefix + path;
}

// A rejected operation does not necessarily mean the session expired. The
// shell may keep the same account (including a guest) without emitting an event.
async function reportFailure(host: HostedApi, failure: AuthFailure): Promise<void> {
  const generation = host.requests.signal;
  const result = await host.session.reportAuthFailure(failure);
  if (generation.aborted || !result.ok || !result.data.handled || host.paused) return;
  if (failure.status !== 401 || failure.code?.toLowerCase() === 'auth_unavailable' ||
      result.data.kind === 'auth_unavailable') return;
  const account = await host.session.getAccount();
  if (generation.aborted || !account.ok || !needsLogin(account.data) || host.paused) return;
  host.paused = true;
  host.streams.forEach(listener => listener('reset'));
}

// NightBar TV: the studio sits behind our own session login. When an
// unauthenticated write/agent/generation request is rejected with
// login_required, send the user to the NightBar TV login page (with a
// return path) instead of surfacing a raw "login_required" toast.
// Public browsing must not be yanked away: read-only requests and
// background tracking/heartbeat writes never redirect, and we redirect
// at most once per page load.
export async function fetchHomePlacements(_locale?: string, _signal?: AbortSignal): Promise<unknown> {
  return null;
}

let loginRedirectStarted = false;
export function maybeRedirectToStudioLogin(status: number, body: unknown, method?: string, requestUrl?: string): boolean {
  if (status !== 401 || loginRedirectStarted) return false;
  const err = (body as { error?: unknown } | null)?.error;
  const code = typeof err === 'string' ? err : (err as { code?: unknown } | null)?.code;
  if (code !== 'login_required') return false;
  if (typeof window === 'undefined') return false;
  const { pathname, search } = window.location;
  if (!pathname.startsWith('/studio/') || pathname === '/studio/login') return false;
  const m = (method ?? 'GET').toUpperCase();
  const isWrite = m !== 'GET' && m !== 'HEAD';
  const url = requestUrl ?? '';
  if (/tracking|analytics|heartbeat|\/ping\b/.test(url)) return false;
  // Only write/generate actions bounce to login. Background sensitive GETs
  // (account/settings/providers/mcp polling) and read-only browsing —
  // including the synthetic preview-* demo canvas — must never redirect.
  if (!isWrite) return false;
  if (pathname.includes('/projects/preview-')) return false;
  loginRedirectStarted = true;
  const next = encodeURIComponent(pathname + search);
  window.location.assign(`/studio/login?next=${next}`);
  return true;
}

export function isStudioLoginRedirectStarted(): boolean { return loginRedirectStarted; }
export function redirectToStudioLoginNow(): void {
  if (loginRedirectStarted || typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (pathname === "/studio/login") return;
  loginRedirectStarted = true;
  window.location.assign(`/studio/login?next=${encodeURIComponent(pathname + search)}`);
}

// NightBar TV preview mode: visitors inspect a template canvas under a
// synthetic preview-* project that does not exist server-side. Autosave /
// media-health / project-meta writes are answered locally so panning,
// zooming and node inspection never bounce to login; any real action
// (run/generate/upload/agent/delete) goes to the login page instead.
function previewGuardResponse(path: string, init?: RequestInit): Response | null {
  const m = (init?.method ?? 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD') return null;
  if (!/\/projects\/preview-/.test(path)) return null;
  const json = (body: unknown) => new Response(JSON.stringify(body), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
  if (/\/media-health$/.test(path)) return json({ mediaHealth: {} });
  if (/\/canvases\/[^/]+$/.test(path) && m === 'PUT') {
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* keep empty */ }
    if (!Array.isArray(body.nodes)) {
      // Rename and other edits require login.
      redirectToStudioLoginNow();
      throw new DOMException('login_required', 'AbortError');
    }
    const projectId = decodeURIComponent(path.split('/projects/')[1]?.split('/')[0] ?? '');
    const canvasId = decodeURIComponent(path.split('/canvases/')[1] ?? '');
    return json({ canvas: { ...body, id: canvasId, projectId, nodes: body.nodes ?? [], edges: body.edges ?? [], name: body.name ?? '画布', createdAt: body.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString() } });
  }
  if (/\/projects\/preview-[^/]+$/.test(path) && (m === 'PATCH' || m === 'PUT')) {
    return json({ project: { id: decodeURIComponent(path.split('/projects/')[1] ?? '') } });
  }
  redirectToStudioLoginNow();
  throw new DOMException('login_required', 'AbortError');
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const preview = previewGuardResponse(path, init);
  if (preview) return preview;
  // Night TV: every write/generate/agent action requires our studio login.
  // Upstream local coding-agent (Codex) models bypass the upstream account
  // login, so check the studio session explicitly (fresh, not cached)
  // before issuing the request and bounce to the login page when absent.
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD'
      && !/night-stats\/event|tracking|analytics|heartbeat|\/ping\b/.test(path)
      && typeof window !== 'undefined'
      && window.location.pathname.startsWith('/studio/')
      && window.location.pathname !== '/studio/login'
      && !(await isStudioAuthenticated(true))) {
    redirectToStudioLoginNow();
    throw new DOMException('login_required', 'AbortError');
  }
  const host = mounted;
  const url = apiUrl(path);
  if (host === undefined) {
    const response = await fetch(url, init);
    if (response.status === 401) {
      const body = await response.clone().json().catch(() => null);
      if (maybeRedirectToStudioLogin(response.status, body, init?.method, url)) {
        throw new DOMException("login_required", "AbortError");
      }
    }
    return response;
  }
  if (host === null) throw new DOMException('NightBar TV API unmounted', 'AbortError');
  const signal = init?.signal ? AbortSignal.any([host.requests.signal, init.signal]) : host.requests.signal;
  signal.throwIfAborted();
  const response = await host.send(url, {
    ...init, signal, mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
  });
  signal.throwIfAborted();
  if (response.status === 401 || response.status === 503) {
    const body = await response.clone().json().catch(() => null);
    signal.throwIfAborted();
    // Only pass machine codes across the bridge, never a free-form error message.
    const rawCode = body?.code ?? body?.error?.code ?? body?.error;
    const code = typeof rawCode === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(rawCode) ? rawCode : undefined;
    if (response.status === 401 || code?.toLowerCase() === 'auth_unavailable') {
      // Return the original failure even when the shell is unavailable. Never replay writes.
      void reportFailure(host, { status: response.status, ...(code ? { code } : {}) }).catch(() => {});
    }
  }
  return response;
}

export function watchApiSession(listener: SessionListener): (() => void) | null {
  const host = mounted;
  if (host === null) return null;
  host?.streams.add(listener);
  return () => host?.streams.delete(listener);
}

export function canOpenEvents(): boolean {
  return mounted !== null && !mounted?.paused;
}

export function productMediaUrl(path: string): string {
  if (!/^\/(covers|stills)\//.test(path)) return path;
  // Hosted builds serve these through the API prefix; the standalone studio
  // is mounted under /studio, where the static files live.
  return isApiMounted() ? apiUrl(path) : '/studio' + path;
}
