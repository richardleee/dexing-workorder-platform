'use strict';

const crypto = require('node:crypto');

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

const ok = (res, data = {}) => json(res, 200, { ok: true, data });
const fail = (res, status, message, extra = {}) =>
  json(res, status, { ok: false, message, ...extra });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 12 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

function hashPassword(plain, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(plain), s, 64).toString('hex');
  return `${s}:${h}`;
}

function verifyPassword(plain, stored) {
  try {
    const [s, h] = String(stored).split(':');
    const calc = crypto.scryptSync(String(plain), s, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(calc, 'hex'));
  } catch {
    return false;
  }
}

const defaultPassword = (phone) => String(phone).slice(-6);
const newToken = () => crypto.randomBytes(32).toString('hex');
const now = () => new Date().toISOString();

// 统一按北京时间(UTC+8)归属自然日，避免容器默认 UTC 造成日期错位
function dateInCn(value) {
  const t = value ? new Date(value) : new Date();
  return new Date(t.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function addMinutes(minutes, from) {
  return new Date(new Date(from || now()).getTime() + minutes * 60000).toISOString();
}

function missing(body, fields) {
  return fields.filter((f) => {
    const v = body[f];
    return v === undefined || v === null || String(v).trim() === '';
  });
}

function pageParams(url) {
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') || 20) || 20));
  return { page, pageSize };
}

function paginate(list, page, pageSize) {
  const total = list.length;
  const start = (page - 1) * pageSize;
  return { list: list.slice(start, start + pageSize), total, page, pageSize };
}

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers, rows) {
  const lines = [headers.map((h) => csvCell(h.label)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h.key])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function sendCsv(res, filename, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': body.length
  });
  res.end(body);
}

function maskPhone(phone) {
  const s = String(phone || '');
  return s.length === 11 ? `${s.slice(0, 3)}****${s.slice(7)}` : s;
}

function maskIccid(iccid) {
  const s = String(iccid || '');
  return s.length >= 8 ? `${s.slice(0, 6)}********${s.slice(-4)}` : s;
}

module.exports = {
  json, ok, fail, readBody, hashPassword, verifyPassword, defaultPassword,
  newToken, now, dateInCn, addMinutes, missing, pageParams, paginate,
  toCsv, sendCsv, maskPhone, maskIccid
};
