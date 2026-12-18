// Pasted-link preview for drama breakdown (upstream bb330dc concept,
// Night TV security model):
// - only reached after the studio-login check in routes.ts;
// - download goes through downloadVideo, which only allows public
//   http/https URLs, revalidates every redirect and every yt-dlp
//   connection against private/reserved ranges (SSRF), pins DNS answers,
//   and caps bytes, idle time and total time;
// - at most MAX_SLOTS previews exist or download at once, each in its own
//   temp dir, deleted on consume, release, expiry (10 min) or shutdown;
// - a preview never runs a model; analyze may consume the file once.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from '../child-processes.ts';
import { probeRemakeInput, remakeFormats, resolveMediaBinaries } from '../media/ffmpeg.ts';
import { downloadVideo, MAX_PREVIEW_BYTES, RemakeError, resolvePublicUrl } from './url-ingest.ts';

const LIFETIME_MS = 10 * 60_000;
const MAX_SLOTS = 3;
const MAX_DURATION_SEC = 4 * 3600;
const clean = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});

type Entry = { url: string; file: string; dir: string; timer: NodeJS.Timeout };

export interface LinkPreviewResult {
  id: string;
  title: string;
  durationSec: number;
  cover?: string;
}

export class LinkPreviews {
  private entries = new Map<string, Entry>();
  private shutdown = new AbortController();
  private pending = new Set<Promise<unknown>>();

  async close() {
    this.shutdown.abort();
    await Promise.allSettled([...this.pending, ...Array.from(this.entries.keys(), id => this.release(id))]);
  }

  async prepare(url: string, signal: AbortSignal): Promise<LinkPreviewResult> {
    this.shutdown.signal.throwIfAborted();
    // Validate before reserving a slot: scheme/host/IP checks, no fetch yet.
    await resolvePublicUrl(url);
    if (this.pending.size + this.entries.size >= MAX_SLOTS) {
      throw new RemakeError(429, 'PREVIEW_BUSY', 'Too many link previews. Try again shortly.');
    }
    const task = this.load(url, AbortSignal.any([this.shutdown.signal, signal]));
    this.pending.add(task);
    try { return await task; } finally { this.pending.delete(task); }
  }

  private async load(url: string, signal: AbortSignal): Promise<LinkPreviewResult> {
    let dir: string | undefined;
    try {
      const { ffmpeg, ffprobe } = await resolveMediaBinaries();
      if (!ffmpeg || !ffprobe) throw new RemakeError(502, 'FFMPEG_UNAVAILABLE', 'Video tools unavailable.');
      signal.throwIfAborted();
      dir = await mkdtemp(path.join(os.tmpdir(), 'night-tv-link-'));
      let title = '';
      const file = await downloadVideo(url, dir, {
        signal,
        maxBytes: MAX_PREVIEW_BYTES,
        totalMs: 8 * 60_000,
        onTitle: value => { title = value; },
      });
      signal.throwIfAborted();
      const probe = await probeRemakeInput(file, 'video').catch(() => {
        throw new RemakeError(422, 'INVALID_MEDIA', 'Invalid video.');
      });
      if (probe.durationSec > MAX_DURATION_SEC) {
        throw new RemakeError(422, 'VIDEO_TOO_LONG', 'Videos over 4 hours are not supported.');
      }
      if (probe.durationSec < 1) throw new RemakeError(422, 'INVALID_MEDIA', 'Invalid video.');
      const source = new URL(url);
      if (!title) {
        const name = path.basename(source.pathname);
        try { title = decodeURIComponent(name); } catch { title = name; }
      }
      const thumbnail = await runCommand(ffmpeg, [
        '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', remakeFormats.video,
        '-ss', String(Math.min(1, probe.durationSec / 4)), '-i', file, '-frames:v', '1',
        '-vf', 'scale=320:320:force_original_aspect_ratio=decrease', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
      ], { encoding: 'buffer', signal, timeout: 15_000 }).catch(() => null);
      signal.throwIfAborted();
      const id = randomUUID();
      const timer = setTimeout(() => void this.release(id), LIFETIME_MS);
      timer.unref();
      this.entries.set(id, { url, file, dir, timer });
      dir = undefined;
      return {
        id,
        title: title.slice(0, 240) || source.hostname,
        durationSec: probe.durationSec,
        cover: thumbnail?.stdout.length
          ? 'data:image/jpeg;base64,' + thumbnail.stdout.toString('base64')
          : undefined,
      };
    } finally {
      if (dir) await clean(dir);
    }
  }

  private take(id: string, url?: string) {
    const entry = this.entries.get(id);
    if (!entry || (url !== undefined && url !== entry.url)) return undefined;
    this.entries.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }

  async release(id: string) {
    const entry = this.take(id);
    if (entry) await clean(entry.dir);
  }

  async consume<T>(id: string, url: string, analyze: (file: string) => Promise<T>): Promise<T> {
    const entry = this.take(id, url);
    if (!entry) throw new RemakeError(422, 'PREVIEW_EXPIRED', 'Preview expired. Please reload the link.');
    try { return await analyze(entry.file); } finally { await clean(entry.dir); }
  }
}
