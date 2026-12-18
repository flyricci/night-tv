// Night TV session check (our own login, not the app account).
let cached: Promise<boolean> | null = null;
export function isStudioAuthenticated(): Promise<boolean> {
  cached ??= fetch('/studio/auth-status', { credentials: 'same-origin' })
    .then((r) => r.ok)
    .catch(() => false);
  return cached;
}
export function isPreviewProjectId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith('preview-'));
}
