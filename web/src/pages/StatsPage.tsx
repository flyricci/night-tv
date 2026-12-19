import { useEffect, useState } from 'react';

interface Summary {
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

const PAGE_LABELS: Record<string, string> = {
  home: '首页 / 模板',
  remake: '拆解',
  interactive: '互动影游',
  'interactive-workspace': '影游工作区',
  canvas: '画布',
  params: '参数模式',
  storyboard: '分镜',
  projects: '我的项目',
  'template-preview': '模板预览',
  assets: '素材',
  skills: '技能',
  'tools-office': '办公工具',
  'tools-fun': '娱乐工具',
  settings: '设置',
  usage: '用量',
  stats: '访客统计',
  featured: '精选',
  academy: '学院',
  challenge: '挑战',
  mcp: 'MCP',
  plugins: '插件',
  other: '其他',
};

const DEVICE_LABELS: Record<string, string> = {
  mobile: '手机',
  desktop: '电脑',
  bot: '爬虫',
  unknown: '未知',
};

export default function StatsPage() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/studio/api/night-stats/summary?days=14', { credentials: 'same-origin' })
      .then(async (r) => {
        if (r.status === 401) {
          window.location.assign(`/studio/login?next=${encodeURIComponent('/studio/stats')}`);
          return null;
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Summary>;
      })
      .then((d) => { if (alive && d) setData(d); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : '加载失败'); });
    return () => { alive = false; };
  }, []);

  const maxDayPv = Math.max(1, ...(data?.byDay.map((d) => d.pv) ?? [1]));

  return (
    <div style={{ padding: '20px 22px', maxWidth: 920, margin: '0 auto', color: 'var(--otv-text, #f2f2f4)' }}>
      <h1 style={{ fontSize: 20, margin: '0 0 4px' }}>访客统计</h1>
      <p style={{ margin: '0 0 16px', fontSize: 12, opacity: 0.65 }}>
        Night TV 自有统计，数据只存在本服务器，不上报任何第三方。UV 按天粗略去重。
      </p>
      {error && <p style={{ color: '#fa90b0', fontSize: 13 }}>加载失败：{error}</p>}
      {!data && !error && <p style={{ fontSize: 13, opacity: 0.7 }}>加载中…</p>}
      {data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10, marginBottom: 18 }}>
            {[
              ['今日 PV', data.todayPv],
              ['今日 UV', data.todayUv],
              [`近 ${data.days} 天 PV`, data.totalPv],
              [`近 ${data.days} 天 UV`, data.totalUv],
            ].map(([label, value]) => (
              <div key={label} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: 11, opacity: 0.6 }}>{label}</div>
                <div style={{ fontSize: 26, fontWeight: 700, color: '#fa90b0', lineHeight: 1.2 }}>{value}</div>
              </div>
            ))}
          </div>

          <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>近 {data.days} 天趋势</h2>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 90, marginBottom: 4 }}>
            {data.byDay.map((d) => (
              <div key={d.day} title={`${d.day} PV ${d.pv} UV ${d.uv}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0 }}>
                <div style={{ fontSize: 10, opacity: 0.7 }}>{d.pv || ''}</div>
                <div style={{ width: '100%', maxWidth: 34, height: Math.max(2, (d.pv / maxDayPv) * 58), background: '#fa90b0', borderRadius: 3, opacity: d.pv ? 0.9 : 0.18 }} />
                <div style={{ fontSize: 9, opacity: 0.5, whiteSpace: 'nowrap' }}>{d.day.slice(5)}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 18, marginTop: 16 }}>
            <section>
              <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>页面分布</h2>
              {data.byPage.length === 0 && <p style={{ fontSize: 12, opacity: 0.6 }}>暂无数据，访客打开页面后开始记录。</p>}
              {data.byPage.map((p) => (
                <div key={p.page} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: 13 }}>
                  <span>{PAGE_LABELS[p.page] ?? p.page}</span>
                  <span style={{ opacity: 0.8 }}>PV {p.pv} · UV {p.uv}</span>
                </div>
              ))}
            </section>
            <section>
              <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>设备</h2>
              {data.byDevice.map((d) => (
                <div key={d.device} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: 13 }}>
                  <span>{DEVICE_LABELS[d.device] ?? d.device}</span>
                  <span style={{ opacity: 0.8 }}>{d.pv}</span>
                </div>
              ))}
              <h2 style={{ fontSize: 14, margin: '16px 0 8px' }}>来源站</h2>
              {data.referrers.length === 0 && <p style={{ fontSize: 12, opacity: 0.6 }}>暂无外部来源记录。</p>}
              {data.referrers.map((r) => (
                <div key={r.host} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: 13 }}>
                  <span>{r.host}</span>
                  <span style={{ opacity: 0.8 }}>{r.pv}</span>
                </div>
              ))}
            </section>
          </div>
          {data.firstEventAt && (
            <p style={{ fontSize: 11, opacity: 0.45, marginTop: 18 }}>
              统计开始于 {new Date(data.firstEventAt).toLocaleString('zh-CN')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
