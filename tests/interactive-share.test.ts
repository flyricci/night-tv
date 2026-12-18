import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { encodeQrMatrix, qrMatrixToSvgPath } from '../shared/qr-encode.ts';
import { ProjectStore } from '../server/projects/store.ts';
import { registerInteractiveRoutes } from '../server/interactive/routes.ts';
import { cloudProjectIdForInteractive } from '../server/interactive/share.ts';

// Night TV local share: publish stages a bundle on this server and the
// public player lives at /studio/play/<token>/ (no upstream account).
test('local share publishes, plays publicly, stops and resumes', async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'night-tv-share-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore(root);
  const { project } = await store.createProject({ name: '分享测试' });
  const app = new Hono();
  const service = registerInteractiveRoutes(app, {
    store,
    env: { NIGHT_TV_PUBLIC_ORIGIN: 'https://nightbar.net' },
    optimizeShareMedia: false,
  });
  const { story } = await service.createStory(project.id, {
    mode: 'template', templateId: 'midnight-station',
  });
  const base = `/studio/studio/api/projects/${project.id}/interactive/${story.id}`;
  const json = async (route: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') => {
    const response = await app.request(route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    assert.ok(response.ok, `${route} ${response.status} ${JSON.stringify(result)}`);
    return result;
  };

  const before = await json(`${base}/share`);
  assert.equal(before.active, null);
  assert.equal(before.accountSignedIn, true);

  const published = await json(`${base}/share`, { allowPlaceholders: true });
  assert.match(published.url, /^https:\/\/nightbar\.net\/studio\/play\/[A-Za-z0-9_-]+\/$/);
  const token = published.publication.slug;
  assert.equal(published.publication.workspaceName, 'Night TV');

  const play = await app.request(`/studio/play/${token}/`);
  assert.equal(play.status, 200);
  assert.match(play.headers.get('content-type') ?? '', /text\/html/);
  const html = await play.text();
  assert.match(html, /Night TV/);
  assert.doesNotMatch(html, /OpenDesign TV/);

  const status = await json(`${base}/share`);
  assert.equal(status.active.status, 'published');
  assert.equal(status.freshness, 'fresh');

  const stopped = await json(`${base}/share`, undefined, 'DELETE');
  assert.equal(stopped.publication.status, 'stopped');
  assert.equal((await app.request(`/studio/play/${token}/`)).status, 404);

  const resumed = await json(`${base}/share`, { mode: 'resume', allowPlaceholders: true });
  assert.equal(resumed.publication.slug, token);
  assert.equal((await app.request(`/studio/play/${token}/`)).status, 200);

  const relinked = await json(`${base}/share`, { mode: 'new_link', allowPlaceholders: true });
  assert.notEqual(relinked.publication.slug, token);
  assert.equal((await app.request(`/studio/play/${token}/`)).status, 404);

  // Path traversal and unknown tokens never serve files.
  assert.equal((await app.request(`/studio/play/${relinked.publication.slug}/..%2Findex.json`)).status, 404);
  assert.equal((await app.request('/studio/play/aaaaaaaaaaaaaaaaaaaaaa/')).status, 404);
});

test('share ids are deterministic and QR encoding works', () => {
  assert.equal(
    cloudProjectIdForInteractive('p1', 's1'),
    cloudProjectIdForInteractive('p1', 's1'),
  );
  const qr = encodeQrMatrix('https://nightbar.net/studio/play/abc/');
  assert.ok(qr && qrMatrixToSvgPath(qr).length > 0);
});
