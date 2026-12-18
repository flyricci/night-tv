/* NightBar 工具箱 sections （办公工具 / 娱乐工具） — planned tools,
 * coming-soon state only, no fake functionality. VI: nightbar-vi.css nb- classes. */

const OFFICE_TOOLS = [
  { name: '去背景', desc: '人物、酒瓶、菜品一键抠图，透明底直接用' },
  { name: '酒水图精修', desc: '酒水照片提亮、去杂、质感拉满' },
  { name: '海报换字', desc: '活动海报日期、文案、价格快速替换' },
  { name: '图片放大修复', desc: '低清素材放大变清晰，老照片修复' },
];

const FUN_TOOLS = [
  { name: '换人跳舞', desc: '上传照片，跟着热门舞蹈动起来' },
  { name: '换装', desc: '一键试穿不同风格造型' },
  { name: '照片动起来', desc: '静态照片变动态短片，朋友圈吸睛' },
];

export default function ToolsPage({ mode }: { mode: 'office' | 'fun' }) {
  const office = mode === 'office';
  const tools = office ? OFFICE_TOOLS : FUN_TOOLS;
  return (
    <div className="nb-tools-page">
      <header className="nb-tools-head">
        <div className="nb-tools-eyebrow">{office ? 'OFFICE TOOLS' : 'FUN TOOLS'}</div>
        <h1 className="nb-tools-title">{office ? '办公工具' : '娱乐工具'}</h1>
        <p className="nb-tools-sub">
          {office
            ? '给店员日常用的小工具，省时间、不求人。'
            : '给客人扫码玩的互动工具，热闹、好传播。'}
        </p>
      </header>
      <div className="nb-tools-grid">
        {tools.map((tool) => (
          <article key={tool.name} className="nb-tool-card">
            <div className="nb-tool-card-top">
              <h2>{tool.name}</h2>
              <span className="nb-tool-soon">筹备中</span>
            </div>
            <p>{tool.desc}</p>
          </article>
        ))}
      </div>
      <p className="nb-tools-note">工具正在筹备中，上线后会在这里开放。需要定制同类工具，可以直接联系 NightBar。</p>
    </div>
  );
}
