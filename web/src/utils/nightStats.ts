// Night TV first-party page-view beacon. Sends only the route path to our
// own server; no third-party analytics, no cookies, no content.
let lastPath = '';
let lastAt = 0;

export function trackNightPageView(pathname: string): void {
  const now = Date.now();
  if (pathname === lastPath && now - lastAt < 1500) return;
  lastPath = pathname;
  lastAt = now;
  try {
    void fetch('/studio/api/night-stats/event', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: pathname }),
    }).catch(() => undefined);
  } catch { /* stats must never break the app */ }
}
