import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { resolvePublicUrl, RemakeError } from '../server/remake/url-ingest.ts';
import { isStudioAuthenticated, studioAuthRequired } from '../server/studio-auth.ts';
import { registerRemakeRoutes } from '../server/remake/routes.ts';
import { ProjectStore } from '../server/projects/store.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('link preview URL guard only allows public http/https', async () => {
  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const privateLookup = async () => [{ address: '192.168.1.10', family: 4 }];
  await resolvePublicUrl('https://example.com/video.mp4', publicLookup as never);
  for (const bad of [
    'file:///etc/passwd',
    'ftp://example.com/video.mp4',
    'https://user:pass@example.com/video.mp4',
    'http://127.0.0.1:8070/studio/api/remake/adapt/link-preview',
    'http://10.0.0.5/video.mp4',
    'http://[::1]/video.mp4',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/video.mp4',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://example.com:22/video.mp4',
  ]) {
    await assert.rejects(resolvePublicUrl(bad, publicLookup as never),
      (error: unknown) => error instanceof RemakeError && error.code === 'UNSAFE_URL', bad);
  }
  // DNS answers pointing inside are rejected even for a public name.
  await assert.rejects(resolvePublicUrl('https://rebind.example/video.mp4', privateLookup as never),
    (error: unknown) => error instanceof RemakeError && error.code === 'UNSAFE_URL');
});

test('studio auth: loopback local use allowed, public host fails closed', async () => {
  const local = new Request('http://127.0.0.1:8070/studio/api/remake/adapt/link-preview');
  assert.equal(studioAuthRequired(local, {}), false);
  assert.equal(await isStudioAuthenticated(local, {}), true);

  const publicNoCookie = new Request('http://127.0.0.1:8070/studio/api/remake/adapt/link-preview', {
    headers: { 'x-forwarded-host': 'nightbar.net', host: '127.0.0.1:8070' },
  });
  assert.equal(studioAuthRequired(publicNoCookie, {}), true);
  assert.equal(await isStudioAuthenticated(publicNoCookie, {}), false);

  const publicCookie = new Request('http://127.0.0.1:8070/x', {
    headers: { 'x-forwarded-host': 'nightbar.net', cookie: 'studio_session=abc' },
  });
  const okFetch = async () => new Response('{"authenticated":true}', { status: 200 });
  const noFetch = async () => new Response('{"authenticated":false}', { status: 401 });
  const downFetch = async () => { throw new Error('down'); };
  assert.equal(await isStudioAuthenticated(publicCookie, {}, okFetch as never), true);
  assert.equal(await isStudioAuthenticated(publicCookie, {}, noFetch as never), false);
  assert.equal(await isStudioAuthenticated(publicCookie, {}, downFetch as never), false);
});

test('unauthenticated public link-preview call returns 401', async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'night-tv-preview-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const app = new Hono();
  registerRemakeRoutes(app, {
    store: new ProjectStore(root),
    providers: {} as never,
  });
  const response = await app.request('/api/remake/adapt/link-preview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      host: '127.0.0.1:8070',
      origin: 'https://nightbar.net',
      'x-forwarded-host': 'nightbar.net',
    },
    body: JSON.stringify({ videoUrl: 'https://example.com/video.mp4' }),
  });
  assert.equal(response.status, 401);
  const body = await response.json() as { code?: string };
  assert.equal(body.code, 'LOGIN_REQUIRED');
});
