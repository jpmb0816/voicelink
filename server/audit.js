'use strict';
// Persistent audit log. Context (who/where) flows via AsyncLocalStorage.
const { AsyncLocalStorage } = require('async_hooks');
const { q } = require('./db');
const als = new AsyncLocalStorage();
const SOURCES = ['web', 'discord', 'api', 'schedule', 'system'];

function write(botId, text, meta = {}) {
  const c = { ...(als.getStore() || {}), ...meta };
  q('INSERT INTO audit(ts,bot_id,account_id,actor,source,device,ip,action,detail) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(Date.now(), botId ?? null, c.accountId ?? null, String(c.actor || '').slice(0, 64), SOURCES.includes(c.source) ? c.source : 'system', String(c.device || '').slice(0, 64), String(c.ip || '').slice(0, 64), String(c.action || '').slice(0, 40), String(text).slice(0, 500));
}
function query({ botId, source, text, before, limit = 100 }) {
  const w = [], a = [];
  if (botId) { w.push('a.bot_id=?'); a.push(botId); }
  if (SOURCES.includes(source)) { w.push('a.source=?'); a.push(source); }
  if (text) { w.push("(a.detail LIKE ? ESCAPE '\\' OR a.actor LIKE ? ESCAPE '\\')"); const t = '%' + String(text).slice(0, 100).replace(/[\\%_]/g, '\\$&') + '%'; a.push(t, t); }
  if (before) { w.push('a.id<?'); a.push(Number(before)); }
  return q(`SELECT a.id,a.ts,a.bot_id bot,b.name botName,a.actor,a.source,a.device,a.ip,a.action,a.detail FROM audit a LEFT JOIN bots b ON b.id=a.bot_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${Math.min(5000, Math.max(1, limit | 0))}`).all(...a);
}
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => ['time,bot,source,actor,device,ip,action,detail', ...rows.map((r) => [new Date(r.ts).toISOString(), r.botName, r.source, r.actor, r.device, r.ip, r.action, r.detail].map(csvCell).join(','))].join('\n');
setInterval(() => q('DELETE FROM audit WHERE ts<?').run(Date.now() - 90 * 864e5), 36e5).unref();
module.exports = { als, write, query, csv, SOURCES };
