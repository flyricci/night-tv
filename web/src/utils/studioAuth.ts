// Night TV session check (our own login, not the app account).
let cached: Promise<boolean> | null = null;
export function isStudioAuthenticated(force = false): Promise<boolean> {
  if (force) cached = null;
  cached ??= fetch('/studio/auth-status', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => r.ok)
    .catch(() => false);
  return cached;
}
export function isPreviewProjectId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith('preview-'));
}
