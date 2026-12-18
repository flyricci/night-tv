import { standaloneApiPrefix } from './api-prefix.ts';
import type { AssetRef, EditorTimelineClip } from './types.ts';

type AssetLocation = Pick<AssetRef, 'relativePath' | 'url' | 'sourceProjectId'>;

// A thumbnail from the exporting machine must never override an owned or archived clip.
export function timelineThumbnailUrl(clip: Pick<EditorTimelineClip, 'sourceProjectId' | 'assetPath' | 'thumbnailUrl'>) {
  if (clip.sourceProjectId || /^assets\/(?:shared|missing)\//.test(clip.assetPath)) return undefined;
  return clip.thumbnailUrl;
}

export function isSubtitlePath(relativePath: string): boolean {
  return /\.(srt|vtt|lrc|ass|ssa)$/i.test(relativePath);
}

export function isExternalAssetUrl(url?: string): boolean {
  return !!url && /^(?:https?:\/\/|data:|blob:)/i.test(url);
}

export function isSafeRelativeAssetPath(value: string): boolean {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0') && !value.includes('\\')
    && !/^[a-z][a-z\d+.-]*:/i.test(value)
    && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

// Match only root-relative file endpoints. Never interpret a query value as an external URL.
export function localAssetLocation(asset: AssetLocation) {
  const value = asset.url || asset.relativePath || '';
  if (typeof value !== 'string') return { relativePath: '' };
  const endpoint = value.split('#', 1)[0];
  const match = /^\/(?:[^/?#]+\/)*projects\/([^/?#]+)\/assets\/file\?(.*)$/.exec(endpoint);
  let sourceProjectId = asset.sourceProjectId;
  let relativePath = asset.relativePath;
  if (match) {
    if (!relativePath || relativePath === value) {
      relativePath = new URLSearchParams(match[2]).get('path') ?? '';
    }
    try {
      sourceProjectId ??= decodeURIComponent(match[1]);
    } catch {
      return { relativePath: '' };
    }
  }
  if (sourceProjectId && (!isSafeRelativeAssetPath(sourceProjectId) || sourceProjectId.includes('/'))) {
    return { relativePath: '' };
  }
  return { relativePath: isSafeRelativeAssetPath(relativePath) ? relativePath : '', sourceProjectId };
}

// NightBar TV: template node assets live on upstream CDNs (tapnow/liblib)
// that many visitor browsers cannot reach directly, so canvas nodes showed
// "无法读取素材". Route those hosts through our own caching proxy instead.
const PROXIED_ASSET_HOSTS = new Set([
  'files.tapnow.media',
  'app.tapnow.media',
  'libtv-res.liblib.art',
  'r.open-design.ai',
]);

export function proxiedAssetUrl(url: string, apiBase = standaloneApiPrefix): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && PROXIED_ASSET_HOSTS.has(parsed.hostname)) {
      return `${apiBase.replace(/\/+$/, '')}/remote-asset?u=${encodeURIComponent(url)}`;
    }
  } catch { /* fall through */ }
  return url;
}

export function buildAssetUrl(
  projectId: string | null | undefined,
  asset: AssetLocation | string,
  apiBase = standaloneApiPrefix,
): string {
  if (typeof asset === 'string' && isExternalAssetUrl(asset)) return proxiedAssetUrl(asset, apiBase);
  const ref = typeof asset === 'string' ? { relativePath: asset } : asset;
  if (ref.url && isExternalAssetUrl(ref.url)) return proxiedAssetUrl(ref.url, apiBase);
  const { relativePath, sourceProjectId } = localAssetLocation(ref);
  const owner = sourceProjectId || projectId;
  if (!owner || !relativePath) return '';
  return `${apiBase.replace(/\/+$/, '')}/projects/${encodeURIComponent(owner)}/assets/file?path=${encodeURIComponent(relativePath)}`;
}
