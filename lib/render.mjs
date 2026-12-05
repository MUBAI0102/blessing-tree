// 管理页渲染（契约 §6.6）：极简 HTML，点亮前也展示全部文字供发起人审核。
// 硬约束：所有用户输入（wish/name）与密钥、id 一律 HTML 转义后再拼进文档，不执行任何内联脚本。
import { serializeFull } from './serialize.mjs';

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
a{color:#b9dcff}
.meta{display:flex;flex-wrap:wrap;gap:8px 20px;margin:12px 0 20px;color:#a9bad2;font-size:13px}
.meta b{color:#f0d39a;font-weight:600}
.pill{display:inline-block;padding:1px 9px;border:1px solid rgba(185,220,255,.16);border-radius:999px;font-size:12px;color:#b9dcff}
.wrap{overflow-x:auto;border:1px solid rgba(185,220,255,.16);border-radius:10px;background:rgba(10,21,38,.72)}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:8px 10px;text-align:left;border-bottom:1px solid rgba(185,220,255,.10);vertical-align:top}
th{color:#a9bad2;font-weight:600;white-space:nowrap;background:rgba(4,10,22,.6)}
tr:last-child td{border-bottom:0}
td.wish{max-width:520px;white-space:pre-wrap;word-break:break-word}
td.slot,td.id,td.time{white-space:nowrap;color:#a9bad2;font-variant-numeric:tabular-nums}
button{font:inherit;font-size:12px;color:#fffaee;background:rgba(255,120,120,.12);border:1px solid rgba(255,120,120,.35);border-radius:6px;padding:3px 9px;cursor:pointer}
button:hover{background:rgba(255,120,120,.22)}
button.save{background:rgba(185,220,255,.12);border-color:rgba(185,220,255,.40)}
button.save:hover{background:rgba(185,220,255,.22)}
.panel{margin:0 0 22px;padding:14px 16px;border:1px solid rgba(185,220,255,.16);border-radius:10px;background:rgba(10,21,38,.72)}
.panel h2{margin:0 0 6px;font-size:15px;font-weight:600;color:#f0d39a}
.panel .hint{margin:0 0 10px;color:#a9bad2;font-size:12px}
.panel form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.panel label{color:#a9bad2;font-size:13px}
.panel input{font:inherit;font-size:14px;color:#fffaee;background:rgba(4,10,22,.75);border:1px solid rgba(185,220,255,.25);border-radius:6px;padding:5px 10px;min-width:200px}
.panel input:focus{outline:1px solid rgba(185,220,255,.55)}
.ok{color:#b9dcff;font-weight:600}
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
 * @param {{config: any, clock: any, store: any, site?: {title: string, hostName: string}, saved?: boolean}} ctx
 */
export function renderAdminPage({ config, clock, store, site, saved = false }) {
  const now = clock.now();
  const phase = clock.phaseOf(now);
  const currentSite = site || { title: config.siteTitle, hostName: config.hostName };
  const adminQuery = `key=${encodeURIComponent(config.adminKey)}`;
  const actions = `?${escapeHtml(adminQuery)}`;
  const wishes = store.all().map(serializeFull);
  const rows = wishes.map((item) => {
    const action = `/api/admin/wish/${encodeURIComponent(item.id)}?${escapeHtml(adminQuery)}`;
    return `<tr>
<td class="slot">#${escapeHtml(item.slot)}</td>
<td class="id">${escapeHtml(item.id)}</td>
<td>${escapeHtml(item.shape)} / ${escapeHtml(item.color)}</td>
<td>${escapeHtml(item.name || '—')}</td>
<td class="wish">${escapeHtml(item.wish)}</td>
<td class="time">${escapeHtml(formatShanghai(item.at))}</td>
<td><form method="post" action="${action}"><button type="submit">删除</button></form></td>
</tr>`;
  }).join('\n');

  const body = `<h1>${escapeHtml(currentSite.title)} · 管理</h1>
<div class="meta">
<span class="pill">${phase === 'lit' ? '已点亮' : '生长中'}</span>
<span>共 <b>${wishes.length}</b> 个愿望</span>
<span>点亮见证 <b>${store.witnessedCount()}</b> 人</span>
<span>开始 <b>${escapeHtml(formatShanghai(config.startAt))}</b></span>
<span>点亮 <b>${escapeHtml(formatShanghai(config.lightAt))}</b></span>
<span>服务器时间 <b>${escapeHtml(formatShanghai(now))}</b></span>
</div>
<section class="panel">
<h2>这棵树是谁的</h2>
<p class="hint">输入发起人的名字（最多 12 个字），标题会变成「名字的圣诞树」，保存后立即生效、重启不丢；留空保存＝清除名字。</p>
${saved ? '<p class="ok">✓ 已保存</p>' : ''}
<form method="post" action="/api/admin/site${actions}" accept-charset="utf-8">
<label for="admin-host-name">发起人名字</label>
<input id="admin-host-name" name="hostName" type="text" maxlength="12" value="${escapeHtml(currentSite.hostName)}" placeholder="例如：小粉" autocomplete="off" spellcheck="false">
<button type="submit" class="save">保存</button>
</form>
<p class="hint">当前名字：${currentSite.hostName ? `「${escapeHtml(currentSite.hostName)}」` : '未设置'} · 当前标题：${escapeHtml(currentSite.title)}</p>
</section>
${wishes.length === 0
    ? '<div class="wrap"><div class="empty">还没有愿望</div></div>'
    : `<div class="wrap"><table>
<thead><tr><th>槽位</th><th>id</th><th>挂饰</th><th>署名</th><th>愿望</th><th>时间</th><th>操作</th></tr></thead>
<tbody>
${rows}
</tbody>
</table></div>`}
<p class="note">JSON 接口：<a href="/api/admin/wishes${actions}">/api/admin/wishes</a> ·
设置名字：<code>POST /api/admin/site${actions}</code>（JSON 或本页表单） ·
${config.allowAfterLight ? '<span class="warn">ALLOW_AFTER_LIGHT=1：点亮后仍可挂愿望</span>' : '点亮后写操作默认锁定'} ·
<a href="/">返回站点</a></p>
<p class="note">删除为不可恢复操作，仅用于处理不当内容。</p>`;
  return pageShell({ title: `管理 · ${currentSite.title}`, body });
}

/** 管理页错误（不暴露任何愿望内容） */
export function renderAdminError(status, message) {
  const body = `<h1>${status === 404 ? '404' : '401'}</h1>
<p style="color:#a9bad2">${escapeHtml(message)}</p>`;
  return pageShell({ title: `${status} · 管理`, body });
}
