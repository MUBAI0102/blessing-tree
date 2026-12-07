// 管理页渲染 v2：列出所有树 + 全量祝福 + 删除操作。
// 硬约束：所有用户输入（树名/祝福/署名）与密钥、id 一律 HTML 转义；不执行任何内联脚本。
import { serializeFull } from './serialize.mjs';

/** 背景枚举 → 中文名（管理页展示用） */
const BACKGROUND_LABELS = { galaxy: '银河', fireplace: '壁炉', forest: '森林', lake: '湖边' };

/** HTML 实体转义（& < > " '） */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

/** 毫秒时间戳 → 上海时间可读文本 */
export function formatShanghai(ms) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function pageShell({ title, body }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;padding:24px;background:#040a16;color:#fffaee;font:14px/1.7 "Songti SC","Noto Serif SC",STSong,SimSun,serif}
h1{margin:0 0 6px;font-size:22px;font-weight:600;letter-spacing:.02em}
h2{margin:26px 0 10px;font-size:16px;font-weight:600;color:#f0d39a}
a{color:#b9dcff}
.meta{display:flex;flex-wrap:wrap;gap:8px 20px;margin:12px 0 18px;color:#a9bad2;font-size:13px}
.meta b{color:#f0d39a;font-weight:600}
.pill{display:inline-block;padding:1px 9px;border:1px solid rgba(185,220,255,.16);border-radius:999px;font-size:12px;color:#b9dcff}
.wrap{overflow-x:auto;border:1px solid rgba(185,220,255,.16);border-radius:10px;background:rgba(10,21,38,.72)}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:8px 10px;text-align:left;border-bottom:1px solid rgba(185,220,255,.10);vertical-align:top}
th{color:#a9bad2;font-weight:600;white-space:nowrap;background:rgba(4,10,22,.6)}
tr:last-child td{border-bottom:0}
td.wish{max-width:460px;white-space:pre-wrap;word-break:break-word}
td.id,td.time,td.num{white-space:nowrap;color:#a9bad2;font-variant-numeric:tabular-nums}
button{font:inherit;font-size:12px;color:#fffaee;background:rgba(255,120,120,.12);border:1px solid rgba(255,120,120,.35);border-radius:6px;padding:3px 9px;cursor:pointer}
button:hover{background:rgba(255,120,120,.22)}
.note{margin-top:16px;color:#a9bad2;font-size:12px}
.warn{color:#f0d39a}
.empty{padding:28px 10px;text-align:center;color:#a9bad2}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

/**
 * 管理页 HTML。
 * @param {{config: any, clock: any, store: any}} ctx
 */
export function renderAdminPage({ config, clock, store }) {
  const now = clock.now();
  const phase = clock.phaseOf(now);
  const adminQuery = `key=${encodeURIComponent(config.adminKey)}`;
  const trees = store.trees();
  const adminKeyQuery = escapeHtml(adminQuery);

  const treeRows = trees.map((tree) => {
    const action = `/api/admin/tree/${encodeURIComponent(tree.id)}?${adminKeyQuery}`;
    return `<tr>
<td class="id"><a href="/t/${encodeURIComponent(tree.id)}">${escapeHtml(tree.id)}</a></td>
<td>${escapeHtml(tree.title)}${tree.creatorCid ? '' : ' <span class="warn">（无主/迁移数据）</span>'}</td>
<td>${escapeHtml(BACKGROUND_LABELS[tree.background] || tree.background)}</td>
<td class="num">${tree.wishes.length}</td>
<td class="num">${tree.witnessCids.length}</td>
<td class="time">${escapeHtml(formatShanghai(tree.createdAt))}</td>
<td><form method="post" action="${action}"><button type="submit">删除整棵树</button></form></td>
</tr>`;
  }).join('\n');

  const wishRows = [];
  for (const tree of trees) {
    for (const item of tree.wishes) {
      const wish = serializeFull(item);
      const action = `/api/admin/tree/${encodeURIComponent(tree.id)}/wish/${encodeURIComponent(wish.id)}?${adminKeyQuery}`;
      wishRows.push(`<tr>
<td class="id"><a href="/t/${encodeURIComponent(tree.id)}">${escapeHtml(tree.id)}</a></td>
<td class="num">#${escapeHtml(wish.slot)}</td>
<td class="id">${escapeHtml(wish.id)}</td>
<td>${escapeHtml(wish.shape)} / ${escapeHtml(wish.color)}</td>
<td>${escapeHtml(wish.name || '—')}</td>
<td class="wish">${escapeHtml(wish.wish)}</td>
<td class="time">${escapeHtml(formatShanghai(wish.at))}</td>
<td><form method="post" action="${action}"><button type="submit">删除</button></form></td>
</tr>`);
    }
  }

  const body = `<h1>圣诞树 · 管理</h1>
<div class="meta">
<span class="pill">${phase === 'lit' ? '已点亮' : '生长中'}</span>
<span>共 <b>${trees.length}</b> 棵树</span>
<span>共 <b>${store.wishCount}</b> 条祝福</span>
<span>点亮时间 <b>${escapeHtml(formatShanghai(config.lightAt))}</b></span>
<span>服务器时间 <b>${escapeHtml(formatShanghai(now))}</b></span>
</div>
<h2>所有树</h2>
${trees.length === 0
    ? '<div class="wrap"><div class="empty">还没有人种树</div></div>'
    : `<div class="wrap"><table>
<thead><tr><th>treeId</th><th>标题</th><th>背景</th><th>祝福数</th><th>见证</th><th>创建时间</th><th>操作</th></tr></thead>
<tbody>
${treeRows}
</tbody>
</table></div>`}
<h2>全部祝福</h2>
${wishRows.length === 0
    ? '<div class="wrap"><div class="empty">还没有祝福</div></div>'
    : `<div class="wrap"><table>
<thead><tr><th>树</th><th>槽位</th><th>wishId</th><th>挂饰</th><th>署名</th><th>祝福</th><th>时间</th><th>操作</th></tr></thead>
<tbody>
${wishRows.join('\n')}
</tbody>
</table></div>`}
<p class="note">JSON 接口：<a href="/api/admin/trees?${adminKeyQuery}">/api/admin/trees</a> ·
删除：<code>DELETE /api/admin/tree/:id?key=…</code> / <code>DELETE /api/admin/tree/:id/wish/:wishId?key=…</code>（本页表单用 POST） ·
${config.allowAfterLight ? '<span class="warn">ALLOW_AFTER_LIGHT=1：点亮后仍可挂祝福</span>' : '点亮后写操作默认锁定'} ·
<a href="/">返回站点</a></p>
<p class="note">删除为不可恢复操作，仅用于处理不当内容。</p>`;
  return pageShell({ title: `管理 · ${config.siteTitle}`, body });
}

/** 管理页错误（不暴露任何祝福内容） */
export function renderAdminError(status, message) {
  const body = `<h1>${status === 404 ? '404' : '401'}</h1>
<p style="color:#a9bad2">${escapeHtml(message)}</p>`;
  return pageShell({ title: `${status} · 管理`, body });
}
