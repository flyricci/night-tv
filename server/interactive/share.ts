// Night TV local interactive share.
//
// Upstream ff43f73 publishes through the OpenDesign cloud account (Vela).
// Night TV has no upstream account and must not carry that commercial
// dependency, so a published story is staged as a static bundle on this
// server and played from /studio/play/<token>/ — public GET (mobile
// playable, no login), while publish/update/stop are write operations
// behind the studio session login (nginx auth_request + route guard).
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import type {
  InteractiveSharePublishRequest,
  InteractiveSharePublishResponse,
  InteractiveShareRecord,
  InteractiveShareStatusResponse,
  InteractiveShareSummary,
  InteractiveShareUnpublishResponse,
} from '../../shared/interactive-share.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { InteractiveStoryService } from './service.ts';
import {
  buildInteractiveShareBundle,
  computeStoryRevision,
  stageInteractiveShareBundle,
} from './share-bundle.ts';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

interface StoredShare {
  record: InteractiveShareRecord;
  plays: number;
}

type ShareIndex = Record<string, StoredShare>;

function publicOrigin(env: NodeJS.ProcessEnv): string {
  const raw = (env.NIGHT_TV_PUBLIC_ORIGIN || env.OPENTV_PUBLIC_ORIGIN || 'https://nightbar.net')
    .trim().replace(/\/+$/, '');
  return raw.replace(/\/studio$/, '');
}

export function cloudProjectIdForInteractive(projectId: string, storyId: string): string {
  const digest = createHash('sha256')
    .update(`night-tv:interactive-share:${projectId}:${storyId}`, 'utf8')
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

export class InteractiveShareService {
  private readonly store: ProjectStore;
  private readonly stories: InteractiveStoryService;
  private readonly env: NodeJS.ProcessEnv;
  private readonly optimizeMedia: boolean;
  private lock: Promise<void> = Promise.resolve();

  constructor(
    store: ProjectStore,
    stories: InteractiveStoryService,
    options: { env?: NodeJS.ProcessEnv; optimizeMedia?: boolean } = {},
  ) {
    this.store = store;
    this.stories = stories;
    this.env = options.env ?? process.env;
    this.optimizeMedia = options.optimizeMedia ?? true;
  }

  private shareRoot(): string {
    return path.join(this.store.projectsRoot, '.interactive-shares');
  }

  private indexPath(): string {
    return path.join(this.shareRoot(), 'index.json');
  }

  private bundleDir(token: string): string {
    return path.join(this.shareRoot(), token);
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>(resolve => { release = resolve; });
    const previous = this.lock;
    this.lock = next;
    await previous;
    try { return await fn(); } finally { release(); }
  }

  private async readIndex(): Promise<ShareIndex> {
    try {
      const raw = JSON.parse(await readFile(this.indexPath(), 'utf8')) as unknown;
      return raw && typeof raw === 'object' ? raw as ShareIndex : {};
    } catch {
      return {};
    }
  }

  private async writeIndex(index: ShareIndex): Promise<void> {
    await mkdir(this.shareRoot(), { recursive: true });
    const tmp = `${this.indexPath()}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(index, null, 2), 'utf8');
    await rename(tmp, this.indexPath());
  }

  private key(projectId: string, storyId: string): string {
    return `${projectId}:${storyId}`;
  }

  private playUrl(token: string): string {
    return `${publicOrigin(this.env)}/studio/play/${token}/`;
  }

  async listShareSummaries(): Promise<Map<string, InteractiveShareSummary>> {
    const index = await this.readIndex();
    const out = new Map<string, InteractiveShareSummary>();
    for (const [key, stored] of Object.entries(index)) {
      out.set(key, {
        status: stored.record.status,
        url: stored.record.url,
        version: stored.record.version,
        updatedAt: stored.record.updatedAt,
        plays: stored.plays,
      });
    }
    return out;
  }

  async getShareStatus(
    projectId: string,
    storyId: string,
    _opts: { refresh?: boolean } = {},
  ): Promise<InteractiveShareStatusResponse> {
    const { story } = await this.stories.getStory(projectId, storyId);
    const index = await this.readIndex();
    const stored = index[this.key(projectId, storyId)];
    return {
      projectId,
      storyId,
      title: story.title,
      accountSignedIn: true,
      connectorInstalled: true,
      freshness: !stored
        ? 'unknown'
        : stored.record.storyRevision === computeStoryRevision(story) ? 'fresh' : 'outdated',
      active: stored
        ? { ...stored.record, stats: stored.plays > 0 ? {
            plays: stored.plays, uniquePlayers: stored.plays, last7dPlays: stored.plays,
            last7dUniquePlayers: stored.plays, avgDurationSec: null, mobileRatio: null,
            errorCount: 0, lastPlayedAt: null, updatedAt: stored.record.updatedAt,
          } : undefined }
        : null,
    };
  }

  async publishShare(
    projectId: string,
    storyId: string,
    input: InteractiveSharePublishRequest = {},
  ): Promise<InteractiveSharePublishResponse> {
    return this.withLock(async () => {
      const { story } = await this.stories.getStory(projectId, storyId);
      const bundle = await buildInteractiveShareBundle(this.store, story, {
        allowPlaceholders: input.allowPlaceholders,
        title: input.title,
        optimizeMedia: this.optimizeMedia,
      });
      const index = await this.readIndex();
      const key = this.key(projectId, storyId);
      const previous = index[key];
      const reuse = previous && input.mode !== 'new_link';
      const token = reuse ? previous.record.slug : randomBytes(18).toString('base64url');
      if (previous && !reuse) {
        await rm(this.bundleDir(previous.record.slug), { recursive: true, force: true });
      }
      const dir = this.bundleDir(token);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      await stageInteractiveShareBundle(dir, bundle.files);
      const now = Date.now();
      const record: InteractiveShareRecord = {
        schemaVersion: 1,
        projectId,
        storyId,
        cloudProjectId: cloudProjectIdForInteractive(projectId, storyId),
        filePath: 'index.html',
        name: bundle.title,
        workspaceId: 'night-tv',
        workspaceName: 'Night TV',
        ownerMemberId: 'night-tv',
        resourceId: `night-tv-share-${token}`,
        sourceFileId: token,
        sourceKey: `night-tv:${projectId}:${storyId}`,
        slug: token,
        version: (previous?.record.version ?? 0) + 1,
        versionId: `${token}-${now}`,
        status: 'published',
        url: this.playUrl(token),
        publishedAt: previous?.record.publishedAt ?? now,
        updatedAt: now,
        fileCount: bundle.fileCount,
        totalBytes: bundle.totalBytes,
        contentFingerprint: bundle.contentFingerprint,
        storyRevision: bundle.storyRevision,
      };
      index[key] = { record, plays: previous?.plays ?? 0 };
      await this.writeIndex(index);
      return {
        publication: record,
        url: record.url,
        updated: Boolean(previous),
        bundleBytes: bundle.totalBytes,
        fileCount: bundle.fileCount,
        optimizedVideos: bundle.optimizedVideos,
        validation: bundle.validation,
      };
    });
  }

  async unpublishShare(
    projectId: string,
    storyId: string,
  ): Promise<InteractiveShareUnpublishResponse> {
    return this.withLock(async () => {
      const index = await this.readIndex();
      const key = this.key(projectId, storyId);
      const stored = index[key];
      if (!stored) {
        throw Object.assign(new Error('This story has not been shared yet.'), {
          status: 404, code: 'SHARE_NOT_FOUND',
        });
      }
      await rm(this.bundleDir(stored.record.slug), { recursive: true, force: true });
      stored.record = { ...stored.record, status: 'stopped', url: null, updatedAt: Date.now() };
      index[key] = stored;
      await this.writeIndex(index);
      return { publication: stored.record };
    });
  }

  async deleteShareState(projectId: string, storyId: string): Promise<void> {
    await this.withLock(async () => {
      const index = await this.readIndex();
      const key = this.key(projectId, storyId);
      const stored = index[key];
      if (!stored) return;
      await rm(this.bundleDir(stored.record.slug), { recursive: true, force: true });
      delete index[key];
      await this.writeIndex(index);
    });
  }

  async servePlayFile(token: string, relPath: string, request: Request): Promise<Response | null> {
    if (!TOKEN_PATTERN.test(token)) return null;
    const index = await this.readIndex();
    const stored = Object.values(index).find(entry => entry.record.slug === token);
    if (!stored || stored.record.status !== 'published') return null;
    const rel = (relPath || 'index.html').replace(/^\/+/, '') || 'index.html';
    if (rel.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\'))) {
      return null;
    }
    const dir = this.bundleDir(token);
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return null;
    let info;
    try {
      info = await stat(file);
    } catch {
      return null;
    }
    if (!info.isFile()) return null;
    if (rel === 'index.html' && request.method === 'GET') {
      void this.withLock(async () => {
        const fresh = await this.readIndex();
        const key = this.key(stored.record.projectId, stored.record.storyId);
        if (fresh[key]) {
          fresh[key].plays += 1;
          await this.writeIndex(fresh);
        }
      }).catch(() => {});
    }
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers = new Headers({
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': rel === 'index.html' ? 'no-cache' : 'public, max-age=3600',
      'Accept-Ranges': 'bytes',
    });
    if (rel === 'index.html') {
      headers.set('Content-Security-Policy',
        "default-src 'self' data: blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; " +
        "font-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
    }
    const range = request.headers.get('range');
    const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (start > end || start >= info.size) {
        headers.set('Content-Range', `bytes */${info.size}`);
        return new Response(null, { status: 416, headers });
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`);
      headers.set('Content-Length', String(end - start + 1));
      const stream = request.method === 'HEAD' ? null
        : Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
      return new Response(stream, { status: 206, headers });
    }
    headers.set('Content-Length', String(info.size));
    const stream = request.method === 'HEAD' ? null
      : Readable.toWeb(createReadStream(file)) as ReadableStream;
    return new Response(stream, { status: 200, headers });
  }
}

export function registerInteractivePlayRoutes(app: Hono, shareService: InteractiveShareService) {
  const handler = async (context: Context) => {
    const token = context.req.param('token') ?? '';
    const pathName = new URL(context.req.url).pathname;
    const prefix = `/studio/play/${token}`;
    if (pathName === prefix) {
      return context.redirect(`${prefix}/`, 302);
    }
    let rel = '';
    try {
      rel = decodeURIComponent(pathName.slice(prefix.length + 1));
    } catch {
      return context.text('Not found', 404, { 'Cache-Control': 'no-store' });
    }
    const response = await shareService.servePlayFile(token, rel, context.req.raw);
    return response ?? context.text('Not found', 404, { 'Cache-Control': 'no-store' });
  };
  app.get('/studio/play/:token', handler);
  app.get('/studio/play/:token/*', handler);
}
