import { useMemo, useRef, useState } from 'react';
import { buildAssetUrl } from '@shared/asset-urls';
import type { AssetRef, CanvasNode } from '@shared/types';
import { useAppStore } from '../../store/useAppStore';
import { isPreviewProjectId, isStudioAuthenticated } from '../../utils/studioAuth';
import './params.css';

// Night TV 参数版: parameter form auto-derived from the canvas graph.
// Same nodes as canvas mode, two views. Image nodes -> upload slots,
// text/script/audio nodes -> copy fields, video nodes -> shot cards.
const MAX_SLOTS = 12;
const MAX_SHOTS = 60;
const ASPECTS = ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9'];
const DURATIONS = [5, 8, 10, 15];

function slotLabel(node: CanvasNode, index: number): string {
  const label = node.data.label || '';
  if (/角色|人物|主角|脸|三视图|模特|人像/.test(label)) return '人物参考图';
  if (/场景|背景|环境|地点/.test(label)) return '场景参考图';
  if (/产品|商品|包装|logo/i.test(label)) return '产品图';
  if (/风格|氛围|色调/.test(label)) return '风格参考图';
  return `参考图 ${index + 1}`;
}

function statusText(status: string, isZh: boolean): string {
  const map: Record<string, [string, string]> = {
    idle: ['未生成', 'Idle'],
    waiting: ['等待中', 'Waiting'],
    queued: ['排队中', 'Queued'],
    running: ['生成中…', 'Running…'],
    completed: ['已完成', 'Done'],
    error: ['失败', 'Failed'],
  };
  const pair = map[status] ?? [status, status];
  return isZh ? pair[0] : pair[1];
}

export function ParamsView() {
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const canvas = useAppStore((s) =>
    s.activeProjectId && s.activeCanvasId
      ? s.canvases[`${s.activeProjectId}:${s.activeCanvasId}`]
      : undefined,
  );
  const project = useAppStore((s) => s.getActiveProject());
  const models = useAppStore((s) => s.models);
  const updateNode = useAppStore((s) => s.updateNode);
  const runNode = useAppStore((s) => s.runNode);
  const runWorkflow = useAppStore((s) => s.runWorkflow);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const pushToast = useAppStore((s) => s.pushToast);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<string | null>(null);

  const isPreview = isPreviewProjectId(activeProjectId);
  // Preview edits stay local; never persist (would bounce visitors to login).
  const persist = !isPreview;

  const derived = useMemo(() => {
    const nodes = [...(canvas?.nodes ?? [])].sort(
      (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
    );
    const shots = nodes.filter((n) => n.type === 'video');
    const imageNodes = nodes.filter((n) => n.type === 'image');
    const textNodes = nodes.filter(
      (n) => n.type === 'text' || n.type === 'script' || n.type === 'audio',
    );
    const upstreamImage = new Map<string, CanvasNode>();
    for (const edge of canvas?.edges ?? []) {
      const src = nodes.find((n) => n.id === edge.source);
      if (src && src.type === 'image' && !upstreamImage.has(edge.target)) {
        upstreamImage.set(edge.target, src);
      }
    }
    return { nodes, shots, imageNodes, textNodes, upstreamImage };
  }, [canvas]);

  if (!canvas || !activeProjectId) {
    return (
      <div className="nbp-root">
        <p className="nbp-note">{isZh ? '正在载入参数…' : 'Loading parameters…'}</p>
      </div>
    );
  }

  const { shots, imageNodes, textNodes, upstreamImage } = derived;
  const runningCount = derived.nodes.filter(
    (n) => n.data.status === 'running' || n.data.status === 'queued',
  ).length;
  const doneCount = shots.filter((n) => n.data.status === 'completed').length;
  const videoModels = models.filter((m) => m.modality === 'video');
  const imageModels = models.filter((m) => m.modality === 'image');
  const currentAspect =
    shots.find((n) => n.data.aspectRatio)?.data.aspectRatio ?? '9:16';
  const currentDuration =
    shots.find((n) => n.data.durationSec)?.data.durationSec ?? 5;

  const goLogin = () => {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(`/studio/login?next=${next}`);
  };

  const requireAuth = async (): Promise<boolean> => {
    if (isPreview) {
      goLogin();
      return false;
    }
    const ok = await isStudioAuthenticated();
    if (!ok) goLogin();
    return ok;
  };

  const draftValue = (key: string, fallback: string) =>
    drafts[key] ?? fallback;

  const commitDraft = (
    node: CanvasNode,
    field: 'prompt' | 'dialogueText' | 'outputText',
    key: string,
  ) => {
    const value = drafts[key];
    if (value === undefined) return;
    if (value !== (node.data[field] ?? '')) {
      updateNode(node.id, { [field]: value }, persist);
    }
  };

  const applyToAll = (patch: Record<string, unknown>, types: string[]) => {
    for (const node of derived.nodes) {
      if (types.includes(node.type)) updateNode(node.id, patch, persist);
    }
  };

  const handleGenerateAll = async () => {
    if (!(await requireAuth())) return;
    setBusy('all');
    try {
      await runWorkflow({ all: true });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '生成失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleRegen = async (node: CanvasNode) => {
    if (!(await requireAuth())) return;
    setBusy(node.id);
    try {
      await runNode(node.id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '生成失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleUploadClick = async (nodeId: string) => {
    if (!(await requireAuth())) return;
    uploadTargetRef.current = nodeId;
    fileRef.current?.click();
  };

  const handleFile = async (file: File | null) => {
    const nodeId = uploadTargetRef.current;
    if (!file || !nodeId || !activeProjectId) return;
    setBusy(nodeId);
    try {
      const asset = await uploadAsset(activeProjectId, file, { role: 'reference' });
      const ref: AssetRef = {
        id: asset.id,
        relativePath: asset.relativePath,
        url: asset.url,
        kind: asset.kind,
        category: asset.category,
        role: asset.role ?? 'reference',
        mimeType: asset.mimeType,
        name: asset.name,
        width: asset.width,
        height: asset.height,
        durationSec: asset.durationSec,
        sizeBytes: asset.sizeBytes,
        createdAt: asset.createdAt,
      };
      updateNode(nodeId, { inputAssets: [ref] }, persist);
      pushToast(isZh ? '已替换参考图' : 'Reference replaced', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const assetUrl = (asset?: AssetRef) =>
    asset ? buildAssetUrl(activeProjectId, asset) : '';

  const shotMedia = (node: CanvasNode) => {
    const out = node.data.outputAssets?.[0];
    if (out?.kind === 'video') {
      return <video src={assetUrl(out)} muted playsInline preload="metadata" controls />;
    }
    if (out?.kind === 'image') return <img src={assetUrl(out)} alt="" loading="lazy" />;
    const up = upstreamImage.get(node.id)?.data.outputAssets?.[0];
    if (up) return <img src={assetUrl(up)} alt="" loading="lazy" />;
    return (
      <div className="nbp-shot-empty">{isZh ? '暂无画面' : 'No frame yet'}</div>
    );
  };

  return (
    <div className="nbp-root" data-testid="params-view">
      <div className="nbp-wrap">
        <div className="nbp-head">
          <h2 className="nbp-title">{project?.name ?? canvas.name}</h2>
          <span className="nbp-sub">
            {isZh
              ? `参数版 · ${shots.length} 个镜头 · ${imageNodes.length} 张参考图${isPreview ? ' · 演示模式，登录后可生成' : ''}`
              : `Parameters · ${shots.length} shots · ${imageNodes.length} references`}
          </span>
          <span className="nbp-spacer" />
          <button
            type="button"
            className="nbp-genall"
            data-testid="params-generate-all"
            disabled={busy === 'all' || runningCount > 0}
            onClick={() => void handleGenerateAll()}
          >
            {runningCount > 0
              ? isZh
                ? `生成中 ${doneCount}/${shots.length}`
                : `Generating ${doneCount}/${shots.length}`
              : isZh
                ? '一键生成全部'
                : 'Generate All'}
          </button>
        </div>
        {shots.length > 6 && (
          <p className="nbp-note" data-testid="params-many-shots-note">
            {isZh
              ? `这个模板有 ${shots.length} 个镜头，属于多镜头短剧，逐镜生成再拼接更适合画布模式；参数版只显示前 ${MAX_SHOTS} 镜供快速调整。`
              : `This template has ${shots.length} shots; canvas mode suits multi-shot dramas better.`}
          </p>
        )}
        {runningCount > 0 && shots.length > 0 && (
          <div className="nbp-progress">
            <i style={{ width: `${Math.round((doneCount / shots.length) * 100)}%` }} />
          </div>
        )}

        <section className="nbp-panel">
          <h3>{isZh ? '全局参数' : 'Global'}</h3>
          <div className="nbp-globals">
            <label className="nbp-field">
              {isZh ? '画面比例' : 'Aspect ratio'}
              <select
                value={String(currentAspect)}
                onChange={(e) =>
                  applyToAll({ aspectRatio: e.target.value }, ['video', 'image'])
                }
              >
                {ASPECTS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>
            <label className="nbp-field">
              {isZh ? '单镜时长（秒）' : 'Shot duration (s)'}
              <select
                value={String(currentDuration)}
                onChange={(e) =>
                  applyToAll({ durationSec: Number(e.target.value) }, ['video'])
                }
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>{d}s</option>
                ))}
              </select>
            </label>
            {videoModels.length > 0 && (
              <label className="nbp-field">
                {isZh ? '视频模型' : 'Video model'}
                <select
                  value={shots.find((n) => n.data.model)?.data.model ?? ''}
                  onChange={(e) => applyToAll({ model: e.target.value }, ['video'])}
                >
                  <option value="">{isZh ? '保持模板默认' : 'Template default'}</option>
                  {videoModels.map((m) => (
                    <option key={`${m.providerId}:${m.id}`} value={m.id}>
                      {m.displayName || m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {imageModels.length > 0 && (
              <label className="nbp-field">
                {isZh ? '图片模型' : 'Image model'}
                <select
                  value={imageNodes.find((n) => n.data.model)?.data.model ?? ''}
                  onChange={(e) => applyToAll({ model: e.target.value }, ['image'])}
                >
                  <option value="">{isZh ? '保持模板默认' : 'Template default'}</option>
                  {imageModels.map((m) => (
                    <option key={`${m.providerId}:${m.id}`} value={m.id}>
                      {m.displayName || m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </section>

        {imageNodes.length > 0 && (
          <section className="nbp-panel">
            <h3>{isZh ? '参考图（换成你的人物 / 场景 / 产品）' : 'Reference images'}</h3>
            <div className="nbp-slots">
              {imageNodes.slice(0, MAX_SLOTS).map((node, i) => {
                const shown =
                  node.data.inputAssets?.[0] ?? node.data.outputAssets?.[0];
                return (
                  <div className="nbp-slot" key={node.id}>
                    {shown ? (
                      <img src={assetUrl(shown)} alt="" loading="lazy" />
                    ) : (
                      <div className="nbp-slot-empty">{isZh ? '未设置' : 'Empty'}</div>
                    )}
                    <div className="nbp-slot-meta">
                      <span className="nbp-slot-label">{slotLabel(node, i)}</span>
                      <span className="nbp-slot-origin" title={node.data.label}>
                        {node.data.label}
                      </span>
                      <button
                        type="button"
                        className="nbp-upload"
                        disabled={busy === node.id}
                        onClick={() => void handleUploadClick(node.id)}
                      >
                        {busy === node.id
                          ? isZh ? '上传中…' : 'Uploading…'
                          : isZh ? '上传替换' : 'Replace'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {imageNodes.length > MAX_SLOTS && (
              <p className="nbp-note">
                {isZh
                  ? `共 ${imageNodes.length} 张参考图，这里显示前 ${MAX_SLOTS} 张，其余在画布里调整。`
                  : `Showing ${MAX_SLOTS} of ${imageNodes.length} references; adjust the rest on canvas.`}
              </p>
            )}
          </section>
        )}

        {textNodes.length > 0 && (
          <section className="nbp-panel">
            <h3>{isZh ? '文案 / 台词' : 'Copy & dialogue'}</h3>
            <div className="nbp-texts">
              {textNodes.map((node) => {
                const field =
                  node.type === 'audio' ? 'dialogueText' : 'prompt';
                const key = `${node.id}:${field}`;
                const fallback =
                  node.data[field] ?? node.data.outputText ?? '';
                return (
                  <label key={node.id}>
                    {node.type === 'audio'
                      ? `${isZh ? '配音台词' : 'Voice line'} · ${node.data.label}`
                      : node.data.label}
                    <textarea
                      rows={3}
                      value={draftValue(key, fallback)}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [key]: e.target.value }))
                      }
                      onBlur={() => commitDraft(node, field, key)}
                    />
                  </label>
                );
              })}
            </div>
          </section>
        )}

        <section>
          <div className="nbp-shots">
            {shots.slice(0, MAX_SHOTS).map((node, i) => {
              const promptKey = `${node.id}:prompt`;
              const dialogueKey = `${node.id}:dialogueText`;
              const running =
                node.data.status === 'running' || node.data.status === 'queued';
              return (
                <article className="nbp-shot" key={node.id}>
                  <div className="nbp-shot-media">
                    {shotMedia(node)}
                    <span className="nbp-shot-no">
                      {isZh ? `镜头 ${i + 1}` : `Shot ${i + 1}`}
                    </span>
                    <span className={`nbp-status ${node.data.status}`}>
                      {statusText(node.data.status, isZh)}
                    </span>
                  </div>
                  <div className="nbp-shot-body">
                    <span className="nbp-shot-label" title={node.data.label}>
                      {node.data.label}
                    </span>
                    <textarea
                      rows={3}
                      placeholder={
                        !(node.data.prompt ?? '').trim() &&
                        (node.data.outputAssets?.length ?? 0) > 0
                          ? isZh
                            ? '原模板未提供提示词，可在此填写…'
                            : 'No prompt in the original template — write one here…'
                          : isZh
                            ? '这个镜头的画面描述…'
                            : 'Shot prompt…'
                      }
                      value={draftValue(promptKey, node.data.prompt ?? '')}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [promptKey]: e.target.value }))
                      }
                      onBlur={() => commitDraft(node, 'prompt', promptKey)}
                    />
                    {(node.data.dialogueText !== undefined ||
                      node.data.generateAudio) && (
                      <textarea
                        rows={2}
                        placeholder={isZh ? '台词…' : 'Dialogue…'}
                        value={draftValue(dialogueKey, node.data.dialogueText ?? '')}
                        onChange={(e) =>
                          setDrafts((d) => ({ ...d, [dialogueKey]: e.target.value }))
                        }
                        onBlur={() => commitDraft(node, 'dialogueText', dialogueKey)}
                      />
                    )}
                    {node.data.errorMessage && (
                      <span className="nbp-err">{node.data.errorMessage}</span>
                    )}
                    <div className="nbp-shot-row">
                      <span>
                        {node.data.aspectRatio ?? ''}{' '}
                        {node.data.durationSec ? `· ${node.data.durationSec}s` : ''}
                      </span>
                      <span title={node.data.model}>{node.data.model ?? ''}</span>
                      <button
                        type="button"
                        className="nbp-regen"
                        disabled={running || busy === node.id}
                        onClick={() => void handleRegen(node)}
                      >
                        {running
                          ? isZh ? '生成中…' : 'Running…'
                          : isZh ? '重生成这一镜' : 'Regenerate shot'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {shots.length === 0 && (
            <p className="nbp-note">
              {isZh
                ? '这个画布里还没有视频镜头节点，去画布里添加后这里会自动出现。'
                : 'No video shot nodes yet; add some on the canvas.'}
            </p>
          )}
          {shots.length > MAX_SHOTS && (
            <p className="nbp-note">
              {isZh
                ? `共 ${shots.length} 个镜头，这里显示前 ${MAX_SHOTS} 个，其余在画布里调整。`
                : `Showing ${MAX_SHOTS} of ${shots.length} shots.`}
            </p>
          )}
        </section>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => void handleFile(e.target.files?.[0] ?? null)}
        />
      </div>
    </div>
  );
}
export default ParamsView;
