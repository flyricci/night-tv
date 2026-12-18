import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../api/client';
import { buildWorkspacePath } from '../router/paths';
import { useAppStore } from '../store/useAppStore';

// Night TV: unauthenticated visitors land here from a template card.
// Loads the template canvas read-only (no server project is created),
// injects it into the store, then opens the normal canvas workspace.
// Generation/edit writes are intercepted in transport.ts -> login.
export function PreviewPage() {
  const { templateId } = useParams<{ templateId: string }>();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!templateId) return;
    let cancelled = false;
    (async () => {
      try {
        const { project, canvas } = await api.getTemplatePreview(templateId);
        if (cancelled) return;
        const key = `${project.id}:${canvas.id}`;
        useAppStore.setState((state) => ({
          route: 'workspace',
          activeProjectId: project.id,
          activeCanvasId: canvas.id,
          viewMode: 'canvas',
          projects: [project, ...state.projects.filter((p) => p.id !== project.id)],
          canvases: { ...state.canvases, [key]: canvas },
          selectedNodeId: null,
          selectedNodeIds: [],
          selectedEdgeIds: [],
          syncState: 'synced',
          agentDock: 'closed',
        }));
        void navigate(buildWorkspacePath(project.id, 'canvas', canvas.id), { replace: true });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '模板加载失败');
      }
    })();
    return () => { cancelled = true; };
  }, [templateId, navigate]);

  return (
    <div style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <p style={{ color: 'var(--otv-text-secondary, #a8a29e)', fontSize: 14 }}>
        {error ? `演示画布加载失败：${error}` : '正在载入演示画布…'}
      </p>
    </div>
  );
}
export default PreviewPage;
