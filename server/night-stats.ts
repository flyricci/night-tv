// Night TV first-party visitor stats (Ricci's own analytics).
//
// Replaces upstream Tracert reporting for this deployment: events are stored
// only on this server, never sent to any third party. Privacy-minimal by
// design: no raw IP (only a salted daily hash for rough UV), no prompt or
// content, no cookies, no cross-site identifiers.
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface NightStatEvent {
  ts: string;
  page: string;
  visitor: string;
  device: 'mobile' | 'desktop' | 'bot' | 'unknown';
  refHost: string | null;
}

const PAGE_RULES: Array<[RegExp, string]> = [
  [/^\/$/, 'home'],
  [/^\/remake/, 'remake'],
  [/^\/interactive/, 'interactive'],
  [/^\/projects\/[^/]+\/interactive/, 'interactive-workspace'],
  [/^\/projects\/[^/]+\/canvas/, 'canvas'],
  [/^\/projects\/[^/]+\/params/, 'params'],
  [/^\/projects\/[^/]+\/storyboard/, 'storyboard'],
  [/^\/projects/, 'projects'],
  [/^\/preview\//, 'template-preview'],
  [/^\/assets/, 'assets'],
  [/^\/skills/, 'skills'],
  [/^\/tools\/office/, 'tools-office'],
  [/^\/tools\/fun/, 'tools-fun'],
  [/^\/settings/, 'settings'],
  [/^\/usage/, 'usage'],
  [/^\/stats/, 'stats'],
  [/^\/featured/, 'featured'],
  [/^\/academy/, 'academy'],
  [/^\/challenge/, 'challenge'],
  [/^\/mcp-hub/, 'mcp'],
  [/^\/plugins/, 'plugins'],
];

export function classifyPage(rawPath: unknown): string {
  if (typeof rawPath !== 'string') return 'other';
  const clean = rawPath.split(/[?#]/)[0].slice(0, 200);
  for (const [re, name] of PAGE_RULES) if (re.test(clean)) return name;
  return 'other';
}

function statsFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.NIGHT_TV_STATS_FILE || path.join(os.homedir(), '.opentv', 'night-stats.jsonl');
}

function clientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function deviceOf(ua: string): NightStatEvent['device'] {
  if (/bot|crawler|spider|slurp|bingpreview/i.test(ua)) return 'bot';
  if (/mobile|android|iphone|ipad/i.test(ua)) return 'mobile';
  if (ua) return 'desktop';
  return 'unknown';
}

let writeChain: Promise<void> = Promise.resolve();

export function recordPageView(request: Request, rawPath: unknown): void {
  const ua = request.headers.get('user-agent') ?? '';
  const day = new Date().toISOString().slice(0, 10);
  // Daily-rotating salt: same visitor counts once per day, cannot be tracked
  // across days, and the raw IP is never stored.
  const visitor = createHash('sha256')
    .update(`${day}|${clientIp(request)}|${ua}`)
    .digest('hex')
    .slice(0, 16);
  let refHost: string | null = null;
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const host = new URL(referer).host;
      if (host && !/nightbar\.net$/i.test(host) && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) refHost = host.slice(0, 80);
    } catch { /* ignore */ }
  }
  const event: NightStatEvent = {
    ts: new Date().toISOString(),
    page: classifyPage(rawPath),
    visitor,
    device: deviceOf(ua),
    refHost,
  };
  const file = statsFile();
  writeChain = writeChain
    .then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, JSON.stringify(event) + '\n', 'utf8');
    })
    .catch(() => { /* stats must never break the app */ });
}

export interface NightStatsSummary {
  days: number;
  totalPv: number;
  totalUv: number;
  todayPv: number;
  todayUv: number;
  byPage: Array<{ page: string; pv: number; uv: number }>;
  byDay: Array<{ day: string; pv: number; uv: number }>;
  byDevice: Array<{ device: string; pv: number }>;
  referrers: Array<{ host: string; pv: number }>;
  firstEventAt: string | null;
}

export async function nightStatsSummary(days = 14): Promise<NightStatsSummary> {
  const span = Math.min(90, Math.max(1, Math.floor(days) || 14));
  let raw = '';
  try {
    raw = await readFile(statsFile(), 'utf8');
  } catch { /* no data yet */ }
  const events: NightStatEvent[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as NightStatEvent;
      if (e && typeof e.ts === 'string' && typeof e.page === 'string') events.push(e);
    } catch { /* skip corrupt line */ }
  }
  const today = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(Date.now() - (span - 1) * 86400_000).toISOString().slice(0, 10);
  const inSpan = events.filter((e) => e.ts.slice(0, 10) >= cutoff);
  const uvOf = (list: NightStatEvent[]) => new Set(list.map((e) => e.visitor)).size;

  const pageMap = new Map<string, NightStatEvent[]>();
  const dayMap = new Map<string, NightStatEvent[]>();
  const deviceMap = new Map<string, number>();
  const refMap = new Map<string, number>();
  for (const e of inSpan) {
    pageMap.set(e.page, [...(pageMap.get(e.page) ?? []), e]);
    const d = e.ts.slice(0, 10);
    dayMap.set(d, [...(dayMap.get(d) ?? []), e]);
    deviceMap.set(e.device, (deviceMap.get(e.device) ?? 0) + 1);
    if (e.refHost) refMap.set(e.refHost, (refMap.get(e.refHost) ?? 0) + 1);
  }
  const byDay: NightStatsSummary['byDay'] = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    const list = dayMap.get(d) ?? [];
    byDay.push({ day: d, pv: list.length, uv: uvOf(list) });
  }
  const todayEvents = events.filter((e) => e.ts.slice(0, 10) === today);
  return {
    days: span,
    totalPv: inSpan.length,
    totalUv: uvOf(inSpan),
    todayPv: todayEvents.length,
    todayUv: uvOf(todayEvents),
    byPage: [...pageMap.entries()]
      .map(([page, list]) => ({ page, pv: list.length, uv: uvOf(list) }))
      .sort((a, b) => b.pv - a.pv),
    byDay,
    byDevice: [...deviceMap.entries()]
      .map(([device, pv]) => ({ device, pv }))
      .sort((a, b) => b.pv - a.pv),
    referrers: [...refMap.entries()]
      .map(([host, pv]) => ({ host, pv }))
      .sort((a, b) => b.pv - a.pv)
      .slice(0, 10),
    firstEventAt: events[0]?.ts ?? null,
  };
}
