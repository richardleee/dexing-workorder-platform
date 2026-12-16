'use strict';

/**
 * 德行工单管理平台 - REST API 与业务规则
 * 依据《工单管理系统 PRD V1.2》
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  db, DB_DIR, tx, insert,
  WORKORDER_CATEGORIES, ASSIGNEE_KINDS, CARD_SIZES, PERMISSIONS, SIM_STATUS_PERMISSION
} = require('./db');
const U = require('./util');

const SESSION_MINUTES = 8 * 60;
const LOCK_MINUTES = 10;
const MAX_FAILS = 5;
const UPLOAD_DIR = path.join(DB_DIR, 'uploads');

// 运营状况 / 车辆类型 / 设备故障类型的可选值一律以 dicts 表为准，管理员可在页面上维护
const STORAGE_TYPES = ['固态', '机械', 'SD 卡'];
const BSD_OPTIONS = ['是', '否'];
const DICT_TYPES = ['device_type', 'card_type', 'operating_status', 'vehicle_type', 'fault_type'];
// 客户故障描述已按用户要求下线，仅保留历史列，不再写入与展示
const TEXT_EXTRA_FIELDS = [
  'onsite_check_desc', 'used_parts',
  'device_manufacturer', 'device_model', 'main_channels', 'screen_size', 'hdd_capacity',
  'install_date'
];
const ENUM_EXTRA_FIELDS = {
  operating_status: 'operating_status',
  vehicle_type: 'vehicle_type',
  has_bsd: BSD_OPTIONS,
  storage_type: STORAGE_TYPES
};

function dictValues(type) {
  return db.prepare('SELECT value FROM dicts WHERE type = ? ORDER BY id').all(type).map((r) => r.value);
}
const FIELD_LABELS = {
  enterprise: '企业名称', plate_no: '车牌号码', driver_name: '司机姓名',
  driver_phone: '司机联系方式', customer_contact: '客户联系人', device_type: '设备类别',
  requirement: '运维需求', location: '维修地点', remark: '备注', category: '工单类别',
  assignee_id: '处理工程师', operating_status: '运营状况', vehicle_type: '车辆类型',
  fault_types: '设备故障类型', fault_other_remark: '其他故障备注',
  onsite_check_desc: '现场检查描述', used_parts: '使用配件',
  assignee_kind: '派单方式', remote_note: '异地技术备注', card_size: '卡大小',
  accepted_at: '验收时间', acceptor: '验收人',
  device_manufacturer: '设备厂家', device_model: '设备型号', main_channels: '主机路数',
  has_bsd: 'BSD 盲区', screen_size: '显示屏尺寸', hdd_capacity: '硬盘容量',
  storage_type: '存储类型', install_date: '安装日期', sim_iccid: 'SIM 卡号'
};

/** 把新增的车辆 / 故障 / 设备字段规范化为 SQL SET 片段，创建与编辑共用 */
function extraFieldSets(body, current = {}) {
  const sets = [];
  const args = [];
  const changed = [];
  const push = (key, value) => {
    sets.push(`${key} = ?`);
    args.push(value);
    changed.push(FIELD_LABELS[key] || key);
  };

  if ('fault_types' in body) {
    let arr = body.fault_types;
    if (typeof arr === 'string') {
      try {
        const parsed = JSON.parse(arr);
        arr = Array.isArray(parsed) ? parsed : arr.split(/[,，、]/);
      } catch {
        arr = arr.split(/[,，、]/);
      }
    }
    if (!Array.isArray(arr)) bad('设备故障类型格式不正确');
    const allowed = dictValues('fault_type');
    const clean = [];
    for (const item of arr) {
      const value = String(item || '').trim();
      if (!value) continue;
      if (!allowed.includes(value)) bad(`设备故障类型「${value}」不在字典可选范围内`);
      if (!clean.includes(value)) clean.push(value);
    }
    const value = clean.length ? JSON.stringify(clean) : '';
    if (value !== (current.fault_types || '')) push('fault_types', value);
    // 选择「其他」必须填写备注；未选其他时自动清空备注
    const hasOther = clean.includes('其他');
    const remark = hasOther ? String(body.fault_other_remark || '').trim() : '';
    if (hasOther && !remark) bad('设备故障类型选择「其他」时必须填写其他故障备注');
    if (remark !== (current.fault_other_remark || '')) push('fault_other_remark', remark);
  }

  for (const key of TEXT_EXTRA_FIELDS) {
    if (!(key in body)) continue;
    const value = body[key] === null || body[key] === undefined ? '' : String(body[key]).trim();
    if (value !== (current[key] || '')) push(key, value);
  }

  for (const [key, optionsOrType] of Object.entries(ENUM_EXTRA_FIELDS)) {
    if (!(key in body)) continue;
    const value = body[key] === null || body[key] === undefined ? '' : String(body[key]).trim();
    if (!value) continue; // 留空时沿用数据库默认值，不写 NULL
    const options = Array.isArray(optionsOrType) ? optionsOrType : dictValues(optionsOrType);
    if (!options.includes(value)) bad(`${FIELD_LABELS[key]} 只能是：${options.join(' / ')}`);
    if (value !== (current[key] || '')) push(key, value);
  }
  return { sets, args, changed };
}

function parseFaultTypes(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// 登录失败计数放在进程内：容器重启自动清零，避免额外表结构
const loginFails = new Map();

class ApiError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const bad = (msg) => { throw new ApiError(400, msg); };
const forbidden = (msg = '无权限执行此操作') => { throw new ApiError(403, msg); };
const notFound = (msg = '数据不存在') => { throw new ApiError(404, msg); };

function woLog(workorderId, action, actorId, detail) {
  insert('workorder_logs', {
    workorder_id: workorderId, action, actor_id: actorId,
    detail: detail || null, created_at: U.now()
  });
}

function simLog(simId, action, actorId, detail) {
  insert('sim_logs', {
    sim_id: simId, action, actor_id: actorId,
    detail: detail || null, created_at: U.now()
  });
}

function currentUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.*, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  if (!row || !row.active || row.expires_at <= U.now()) return null;
  return row;
}

function requireUser(req) {
  const user = currentUser(req);
  if (!user) throw new ApiError(401, '登录已过期，请重新登录');
  return user;
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) forbidden(`仅 ${roles.join(' / ')} 可执行此操作`);
}

function publicUser(u) {
  return {
    id: u.id, phone: u.phone, name: u.name, role: u.role,
    active: !!u.active, mustChange: !!u.must_change
  };
}

function getWorkorder(id) {
  const row = db.prepare('SELECT * FROM workorders WHERE id = ?').get(id);
  if (!row) notFound('工单不存在');
  return row;
}

function getSim(id) {
  const row = db.prepare('SELECT * FROM sim_cards WHERE id = ?').get(id);
  if (!row) notFound('SIM 卡不存在');
  return row;
}

function nextCode(orderDate) {
  const prefix = `WO-${String(orderDate).replace(/-/g, '')}-`;
  const row = db.prepare('SELECT code FROM workorders WHERE code LIKE ? ORDER BY code DESC LIMIT 1')
    .get(`${prefix}%`);
  const seq = row ? Number(row.code.slice(-4)) + 1 : 1;
  return prefix + String(seq).padStart(4, '0');
}

function isEngineer(user) { return user.role === '安装工程师'; }
function isStaff(user) { return user.role === '客服' || user.role === '系统管理员'; }

// 角色默认权限 + 管理员分配：一旦管理员为账号显式分配过权限，则完全按分配清单生效
// （覆盖角色默认，支持增减）；未分配过的账号使用角色默认权限。系统管理员始终拥有全部权限。
// 哨兵：显式分配了空清单时写入，用于与「从未分配」区分，保证清空权限（如移除操作日志权限）可持久保存。
const PERM_NONE_SENTINEL = '__none__';
const ALL_SIM_PERMISSIONS = [
  'sim.stock', 'sim.issued', 'sim.using', 'sim.used', 'sim.void',
  'sim.issue', 'sim.return', 'sim.cancel', 'sim.create', 'sim.import', 'sim.export',
  'sim.restore', 'sim.delete'
];
const ROLE_DEFAULT_PERMISSIONS = {
  '客服': [
    'workorder.create', 'workorder.edit', 'workorder.cancel', 'workorder.accept',
    'share', ...ALL_SIM_PERMISSIONS, 'profile.manage', 'stats.view', 'log.view'
  ],
  '安装工程师': ['log.view'],
  '系统管理员': PERMISSIONS.map((p) => p.key)
};
function userPermissions(user) {
  const rows = db.prepare('SELECT permission FROM user_permissions WHERE user_id = ?').all(user.id);
  // 区分「从未分配」与「显式分配了空清单」：存在任何 user_permissions 记录（含哨兵行）
  // 即视为显式分配，按清单生效；只有完全没有任何记录时才回退到角色默认。
  // 空清单用哨兵 key 落库，避免“取消全部权限（例如移除操作日志权限）”保存后又被角色默认还原。
  if (rows.length) return rows.map((r) => r.permission).filter((p) => p !== PERM_NONE_SENTINEL);
  return ROLE_DEFAULT_PERMISSIONS[user.role] || [];
}
function can(user, permission) {
  if (user.role === '系统管理员') return true;
  return userPermissions(user).includes(permission);
}
function requirePermission(user, permission) {
  if (!can(user, permission)) {
    const item = PERMISSIONS.find((p) => p.key === permission);
    forbidden(`当前账号没有「${item ? item.label : permission}」权限，请联系管理员分配`);
  }
}

/** 工程师可见范围：指派给我的 + 未指派的公共池待处理单 */
function canSeeWorkorder(user, wo) {
  if (isStaff(user)) return true;
  if (wo.assignee_id === user.id) return true;
  const publicKind = wo.assignee_kind === 'public' || !wo.assignee_kind;
  return publicKind && wo.assignee_id === null && wo.status === '待处理';
}

/** 工单终结时，把绑定的卡置为已使用 */
function finishSimCard(wo, actorId, actionLabel) {
  if (!wo.sim_id) return;
  const card = db.prepare('SELECT * FROM sim_cards WHERE id = ?').get(wo.sim_id);
  if (!card || card.status !== '使用中') return;
  db.prepare("UPDATE sim_cards SET status = '已使用' WHERE id = ?").run(card.id);
  simLog(card.id, actionLabel, actorId, `工单 ${wo.code} 终结，卡自动置为已使用`);
}

/** 工单作废时，把绑定的卡回退为已领用 */
function rollbackSimCard(wo, actorId) {
  if (!wo.sim_id) return;
  const card = db.prepare('SELECT * FROM sim_cards WHERE id = ?').get(wo.sim_id);
  if (!card || card.status !== '使用中') return;
  db.prepare(`UPDATE sim_cards SET status = '已领用', workorder_id = NULL, used_at = NULL WHERE id = ?`)
    .run(card.id);
  simLog(card.id, '工单作废回退', actorId, `工单 ${wo.code} 作废，卡回退为已领用`);
}

/** 工程师视角脱敏：隐藏 detail 中出现的工程师姓名（如「指定工程师：刘工」） */
function maskEngineerNames(text) {
  if (!text) return text;
  return String(text)
    .replace(/(指定工程师|处理工程师)[：:]\s*([^，,；;、\s]+)/g, (m, label) => `${label}：（已隐藏）`);
}

function workorderDetail(wo, viewer) {
  const isEngViewer = viewer && viewer.role === '安装工程师';
  let logs = db.prepare(`
    SELECT l.*, u.name AS actor_name, u.role AS actor_role FROM workorder_logs l
    LEFT JOIN users u ON u.id = l.actor_id
    WHERE l.workorder_id = ? ORDER BY l.id ASC
  `).all(wo.id);
  if (isEngViewer) {
    // 工程师仅看与自己相关的操作：客服 / 管理员的操作 + 本人操作；其他工程师的操作整条隐藏
    logs = logs.filter((l) => l.actor_role !== '安装工程师' || l.actor_id === viewer.id)
      .map((l) => ({ ...l, detail: maskEngineerNames(l.detail) }));
  }
  const photos = db.prepare('SELECT id, file_path, created_at FROM photos WHERE workorder_id = ? ORDER BY id ASC')
    .all(wo.id)
    .map((p) => ({ id: p.id, url: `/uploads/${path.basename(p.file_path)}`, createdAt: p.created_at }));
  const sim = wo.sim_id
    ? db.prepare('SELECT id, iccid, card_type, status FROM sim_cards WHERE id = ?').get(wo.sim_id)
    : null;
  const assignee = wo.assignee_id
    ? db.prepare('SELECT id, name, phone FROM users WHERE id = ?').get(wo.assignee_id)
    : null;
  const creator = db.prepare('SELECT id, name FROM users WHERE id = ?').get(wo.created_by);
  return { ...wo, faultTypeList: parseFaultTypes(wo.fault_types), assignee, creator, logs, photos, sim };
}

function workorderWhere(user, url) {
  const clauses = [];
  const args = [];
  const q = url.searchParams;

  if (isEngineer(user)) {
    clauses.push("(w.assignee_id = ? OR (w.assignee_id IS NULL AND w.assignee_kind IN ('public', '') AND w.status = ?))");
    args.push(user.id, '待处理');
  }

  const status = q.get('status');
  if (status) { clauses.push('w.status = ?'); args.push(status); }
  const category = q.get('category');
  if (category) { clauses.push('w.category = ?'); args.push(category); }
  const keyword = (q.get('keyword') || '').trim();
  if (keyword) {
    clauses.push('(w.code LIKE ? OR w.enterprise LIKE ? OR w.plate_no LIKE ? OR w.driver_name LIKE ?)');
    const like = `%${keyword}%`;
    args.push(like, like, like, like);
  }
  const customer = (q.get('customer') || '').trim();
  if (customer) {
    clauses.push('(w.customer_contact LIKE ? OR w.enterprise LIKE ?)');
    args.push(`%${customer}%`, `%${customer}%`);
  }
  const dateFrom = q.get('dateFrom');
  const dateTo = q.get('dateTo');
  if (dateFrom) { clauses.push('w.order_date >= ?'); args.push(dateFrom); }
  if (dateTo) { clauses.push('w.order_date <= ?'); args.push(dateTo); }
  // 按完成日期筛选：completed_at / closed_at 都算完成日，统一折算北京时间
  const doneFrom = q.get('doneFrom');
  const doneTo = q.get('doneTo');
  if (doneFrom || doneTo) {
    const a = doneFrom || '0000-01-01';
    const b = doneTo || '9999-12-31';
    clauses.push(`(date(w.completed_at, '+8 hours') BETWEEN ? AND ? OR date(w.closed_at, '+8 hours') BETWEEN ? AND ?)`);
    args.push(a, b, a, b);
  }
  const assigneeId = q.get('assigneeId');
  if (assigneeId === 'public') clauses.push("w.assignee_id IS NULL AND w.assignee_kind = 'public'");
  else if (assigneeId) { clauses.push('w.assignee_id = ?'); args.push(Number(assigneeId)); }
  const view = q.get('view');
  if (view === 'public') {
    clauses.push("w.assignee_id IS NULL AND w.assignee_kind = 'public' AND w.status = ?");
    args.push('待处理');
  }
  if (view === 'mine' && isEngineer(user)) {
    clauses.push('w.assignee_id = ? AND w.status != ?');
    args.push(user.id, '已完成');
  }
  if (view === 'pending') {
    clauses.push('w.status = ?');
    args.push('待处理');
  }
  if (view === 'done') clauses.push(`w.status IN ('已完成', '已关闭', '已验收')`);

  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', args };
}

function listWorkorders(user, url, withPaging = true) {
  const { sql, args } = workorderWhere(user, url);
  const rows = db.prepare(`
    SELECT w.*, a.name AS assignee_name, c.name AS creator_name,
           s.iccid AS sim_iccid
    FROM workorders w
    LEFT JOIN users a ON a.id = w.assignee_id
    LEFT JOIN users c ON c.id = w.created_by
    LEFT JOIN sim_cards s ON s.id = w.sim_id
    ${sql}
    ORDER BY w.id DESC
  `).all(...args);
  if (!withPaging) return rows;
  const { page, pageSize } = U.pageParams(url);
  return U.paginate(rows, page, pageSize);
}

function exportWorkorders(user, res, url) {
  requireRole(user, ['客服', '系统管理员']);
  const rows = listWorkorders(user, url, false);
  const headers = [
    { key: 'code', label: '工单编号' }, { key: 'order_date', label: '工单日期' },
    { key: 'install_date', label: '安装日期' },
    { key: 'category', label: '类别' }, { key: 'status', label: '状态' },
    { key: 'enterprise', label: '企业名称' }, { key: 'customer_contact', label: '客户联系人' },
    { key: 'plate_no', label: '车牌号码' }, { key: 'driver_name', label: '司机' },
    { key: 'driver_phone', label: '司机联系方式' }, { key: 'device_type', label: '设备类别' },
    { key: 'operating_status', label: '运营状况' }, { key: 'vehicle_type', label: '车辆类型' },
    { key: 'fault_types', label: '设备故障类型' }, { key: 'fault_other_remark', label: '其他故障备注' },
    { key: 'onsite_check_desc', label: '现场检查描述' }, { key: 'used_parts', label: '使用配件' },
    { key: 'device_manufacturer', label: '设备厂家' }, { key: 'device_model', label: '设备型号' },
    { key: 'main_channels', label: '主机路数' }, { key: 'has_bsd', label: '是否配备BSD盲区' },
    { key: 'screen_size', label: '显示屏尺寸' }, { key: 'hdd_capacity', label: '硬盘容量(G)' },
    { key: 'storage_type', label: '存储类型' },
    { key: 'requirement', label: '运维需求' }, { key: 'location', label: '维修地点' },
    { key: 'feedback', label: '司机反馈' }, { key: 'process_note', label: '处理说明' },
    { key: 'assignee_kind', label: '派单方式' }, { key: 'assignee_name', label: '处理工程师' },
    { key: 'remote_note', label: '异地技术备注' }, { key: 'sim_iccid', label: '关联SIM卡' },
    { key: 'completed_at', label: '完成时间' }, { key: 'closed_at', label: '关闭时间' },
    { key: 'accepted_at', label: '验收时间' }, { key: 'acceptor', label: '验收人' },
    { key: 'created_at', label: '创建时间' }
  ];
  U.sendCsv(res, `工单列表_${U.dateInCn()}.csv`, U.toCsv(headers, rows));
}

/** 工单录入时把车辆 / 设备信息沉淀到档案，下次同车牌自动带出（只覆盖非空值） */
function upsertProfileFromWorkorder(wo) {
  const fields = [
    'enterprise', 'operating_status', 'vehicle_type', 'device_type',
    'device_manufacturer', 'device_model', 'main_channels',
    'has_bsd', 'screen_size', 'hdd_capacity', 'storage_type',
    'install_date'
  ];
  if (!wo.plate_no || !fields.some((f) => wo[f])) return;
  const existing = db.prepare('SELECT id FROM vehicle_profiles WHERE plate_no = ?').get(wo.plate_no);
  const ts = U.now();
  if (existing) {
    const filled = fields.filter((f) => wo[f]);
    db.prepare(`UPDATE vehicle_profiles SET ${filled.map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...filled.map((f) => wo[f]), ts, existing.id);
  } else {
    const row = { plate_no: wo.plate_no, created_at: ts, updated_at: ts };
    for (const f of fields) row[f] = wo[f] || '';
    insert('vehicle_profiles', row);
  }
}

function createWorkorder(user, body) {
  requirePermission(user, 'workorder.create');
  // 司机姓名与联系方式为选填（PRD 修订）：未填写时以空字符串入库，
  // 避免在已有 SQLite 库上做 NOT NULL 约束迁移，同时保持字段可被检索。
  const required = ['enterprise', 'plate_no', 'device_type', 'requirement', 'category'];
  const miss = U.missing(body, required);
  if (miss.length) bad(`请填写完整：${miss.join('、')}`);
  if (!WORKORDER_CATEGORIES.includes(body.category)) {
    bad(`工单类别只能是：${WORKORDER_CATEGORIES.join(' / ')}`);
  }
  const orderDate = body.order_date || U.dateInCn();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) bad('工单日期格式应为 YYYY-MM-DD');

  let assigneeId = body.assignee_id ? Number(body.assignee_id) : null;
  let assigneeKind = 'public';
  let remoteNote = '';
  const target = String(body.assignee_target || '').trim();
  if (target) {
    if (target === 'self') assigneeKind = 'self';
    else if (target === 'remote') {
      assigneeKind = 'remote';
      remoteNote = String(body.remote_note || '').trim();
      if (!remoteNote) bad('选择「异地技术」时必须填写备注');
    } else if (target.startsWith('engineer:')) {
      assigneeKind = 'engineer';
      assigneeId = Number(target.slice('engineer:'.length));
      if (!assigneeId) bad('请选择具体的工程师');
    } else if (target !== 'public') bad('派单方式不合法');
  } else if (assigneeId) {
    assigneeKind = 'engineer';
  }
  if (assigneeKind === 'engineer') {
    const engineer = db.prepare("SELECT * FROM users WHERE id = ? AND role = '安装工程师' AND active = 1").get(assigneeId);
    if (!engineer) bad('指定的工程师不存在或已停用');
  } else {
    assigneeId = null;
  }
  // 客户自行维护 / 异地技术工单同样先进入待处理，由客服补充处理结果后结束并验收
  const initialStatus = '待处理';

  const extra = extraFieldSets(body);
  return tx(() => {
    const code = nextCode(orderDate);
    const payload = {
      code,
      order_date: orderDate,
      category: body.category,
      assignee_id: assigneeId,
      assignee_kind: assigneeKind,
      remote_note: remoteNote,
      enterprise: String(body.enterprise).trim(),
      plate_no: String(body.plate_no).trim(),
      driver_name: body.driver_name ? String(body.driver_name).trim() : '',
      driver_phone: body.driver_phone ? String(body.driver_phone).trim() : '',
      customer_contact: body.customer_contact ? String(body.customer_contact).trim() : null,
      device_type: String(body.device_type).trim(),
      requirement: String(body.requirement).trim(),
      location: body.location ? String(body.location).trim() : null,
      remark: body.remark ? String(body.remark).trim() : null,
      status: initialStatus,
      closed_at: null,
      process_note: null,
      created_by: user.id,
      created_at: U.now()
    };
    extra.sets.forEach((set, i) => { payload[set.split(' ')[0]] = extra.args[i]; });
    const result = insert('workorders', payload);
    const id = Number(result.lastInsertRowid);
    const assigneeLabel = assigneeKind === 'engineer'
      ? `指定工程师：${db.prepare('SELECT name FROM users WHERE id = ?').get(assigneeId).name}`
      : assigneeKind === 'self' ? '客户自行维护，待客服补充处理结果后结束'
        : assigneeKind === 'remote' ? `异地技术：${remoteNote}`
          : '未指定工程师，进入公共待处理池';
    const detail = [assigneeLabel];
    if (extra.changed.length) detail.push(`填写：${extra.changed.join('、')}`);
    woLog(id, '创建工单', user.id, detail.join('；'));
    upsertProfileFromWorkorder(payload);
    return { id, code, status: initialStatus, assigneeKind };
  });
}

function patchWorkorder(user, wo, body) {
  requirePermission(user, 'workorder.edit');
  if (!['待处理', '已接收任务'].includes(wo.status)) bad('仅待处理或已接收任务的工单可修改');
  const allowed = ['enterprise', 'plate_no', 'driver_name', 'driver_phone', 'customer_contact',
    'device_type', 'requirement', 'location', 'remark', 'category', 'assignee_id'];
  const sets = [];
  const args = [];
  const changed = [];
  for (const key of allowed) {
    if (!(key in body)) continue;
    let value = body[key];
    if (key === 'assignee_id') {
      if (wo.status !== '待处理') bad('工单已被接收，不可再变更处理工程师');
      if (value === '' || value === null) value = null;
      else {
        const engineer = db.prepare("SELECT id FROM users WHERE id = ? AND role = '安装工程师' AND active = 1").get(Number(value));
        if (!engineer) bad('指定的工程师不存在或已停用');
        value = Number(value);
      }
    } else if (key === 'category') {
      if (!WORKORDER_CATEGORIES.includes(value)) bad('工单类别不合法');
    } else if (key === 'driver_name' || key === 'driver_phone') {
      // 选填字段清空时写空串（列保持 NOT NULL），不可写 NULL
      value = value === null || value === undefined ? '' : String(value).trim();
    } else {
      value = value === null || value === '' ? null : String(value).trim();
    }
    sets.push(`${key} = ?`);
    args.push(value);
    changed.push(FIELD_LABELS[key] || key);
  }
  if ('assignee_target' in body) {
    if (wo.status !== '待处理') bad('工单已被接收，不可再变更派单方式');
    const target = String(body.assignee_target || '');
    let kind = 'public';
    let aid = null;
    let note = '';
    if (target === 'self') kind = 'self';
    else if (target === 'remote') {
      kind = 'remote';
      note = String(body.remote_note || '').trim();
      if (!note) bad('选择「异地技术」时必须填写备注');
    } else if (target.startsWith('engineer:')) {
      kind = 'engineer';
      aid = Number(target.slice('engineer:'.length));
      const engineer = db.prepare("SELECT id FROM users WHERE id = ? AND role = '安装工程师' AND active = 1").get(aid);
      if (!engineer) bad('指定的工程师不存在或已停用');
    } else if (target && target !== 'public') bad('派单方式不合法');
    sets.push('assignee_kind = ?', 'assignee_id = ?', 'remote_note = ?');
    args.push(kind, aid, note);
    changed.push('派单方式');
    if (note) changed.push('异地技术备注');
  }
  const extra = extraFieldSets(body, wo);
  sets.push(...extra.sets);
  args.push(...extra.args);
  changed.push(...extra.changed);
  if (!sets.length) bad('没有需要更新的字段');
  return tx(() => {
    db.prepare(`UPDATE workorders SET ${sets.join(', ')} WHERE id = ?`).run(...args, wo.id);
    const merged = { ...wo };
    sets.forEach((s, i) => { merged[s.split(' ')[0]] = args[i]; });
    upsertProfileFromWorkorder(merged);
    woLog(wo.id, '修改工单', user.id, `更新字段：${changed.join('、')}`);
    return { id: wo.id, changed };
  });
}

/** 公共池领取：条件 UPDATE 以影响行数判定，SQLite 单写串行保证先到先得 */
function claimWorkorder(user, wo) {
  if (!isEngineer(user)) forbidden('仅安装工程师可领取工单');
  if (wo.status !== '待处理') throw new ApiError(409, `工单当前状态为「${wo.status}」，不可领取`);
  if (wo.assignee_id !== null) throw new ApiError(409, '该工单已被其他工程师领取，请刷新列表');
  if (wo.assignee_kind && wo.assignee_kind !== 'public') {
    throw new ApiError(409, '该工单为自行维护或异地技术派单，不属于公共池');
  }
  return tx(() => {
    const r = db.prepare(`
      UPDATE workorders SET assignee_id = ?, assignee_kind = 'engineer', received_at = NULL
      WHERE id = ? AND assignee_id IS NULL AND status = '待处理'
    `).run(user.id, wo.id);
    if (Number(r.changes) !== 1) {
      throw new ApiError(409, '手慢了一步，该工单已被其他工程师领取');
    }
    woLog(wo.id, '领取公共池工单', user.id, `工程师 ${user.name} 领取成功`);
    return { id: wo.id, assigneeId: user.id };
  });
}

function assertMine(user, wo) {
  if (!isEngineer(user)) forbidden('仅安装工程师可处理工单');
  if (wo.assignee_id !== user.id) forbidden('该工单未指派给您，请先领取或由客服指派');
}

function receiveWorkorder(user, wo, body) {
  assertMine(user, wo);
  if (wo.status !== '待处理') bad(`仅「待处理」工单可接收，当前为「${wo.status}」`);
  if (U.missing(body, ['feedback']).length) bad('请填写与司机沟通后的反馈');
  // 现场检查描述与本次维护使用配件已移到「处理 / 完成」阶段填写，接收时不再要求。
  // 技术现场检修后可更改设备故障类型（选填，客服已选时也可覆盖）
  const extraInput = {};
  if (body.fault_types !== undefined) extraInput.fault_types = body.fault_types;
  if (body.fault_other_remark !== undefined) extraInput.fault_other_remark = body.fault_other_remark;
  const extra = extraFieldSets(extraInput, wo);
  return tx(() => {
    const sets = ["status = '已接收任务'", 'feedback = ?', 'received_at = ?'];
    const args = [String(body.feedback).trim(), U.now()];
    sets.push(...extra.sets);
    args.push(...extra.args);
    db.prepare(`UPDATE workorders SET ${sets.join(', ')} WHERE id = ? AND status = '待处理'`)
      .run(...args, wo.id);
    woLog(wo.id, '接收工单', user.id,
      `确认需要上门${extra.changed.length ? `；更改：${extra.changed.join('、')}` : ''}（常规维护不强制 SIM 卡）`);
    return { id: wo.id, status: '已接收任务' };
  });
}

/** 客服处理结束：针对「客户自行维护 / 异地技术」这类无工程师上门的工单。
 *  由客服填写现场检查描述与使用配件后直接结束为「已完成」，随后可走验收。 */
function staffFinishWorkorder(user, wo, body) {
  requirePermission(user, 'workorder.edit');
  if (!isStaff(user)) forbidden('仅客服或管理员可处理该类工单');
  if (!['self', 'remote'].includes(wo.assignee_kind)) {
    bad('仅「客户自行维护 / 异地技术」工单可由客服处理结束');
  }
  if (wo.status !== '待处理') bad(`仅「待处理」工单可处理结束，当前为「${wo.status}」`);
  if (U.missing(body, ['onsite_check_desc', 'used_parts']).length) {
    bad('处理结束必须填写「运维人员现场检查描述」和「本次维护使用配件」');
  }
  return tx(() => {
    const mode = wo.assignee_kind === 'self' ? '客户自行维护' : `异地技术${wo.remote_note ? `（${wo.remote_note}）` : ''}`;
    db.prepare(`UPDATE workorders SET status = '已完成', completed_at = ?, process_note = ?,
      onsite_check_desc = ?, used_parts = ?, feedback = COALESCE(feedback, ?)
      WHERE id = ? AND status = '待处理'`)
      .run(U.now(), body.process_note ? String(body.process_note).trim() : `${mode}，客服登记处理结果`,
        String(body.onsite_check_desc).trim(), String(body.used_parts).trim(),
        body.feedback ? String(body.feedback).trim() : '客服登记处理结果', wo.id);
    woLog(wo.id, '客服处理结束', user.id,
      `${mode}；现场检查与使用配件已填写，状态置为已完成，待验收`);
    return { id: wo.id, status: '已完成' };
  });
}

/** 验收完成：客服最终验收，支持单条与批量；仅已完成 / 已关闭可验收 */
function acceptWorkorders(user, body) {
  requirePermission(user, 'workorder.accept');
  const ids = Array.isArray(body.ids) && body.ids.length
    ? body.ids.map(Number)
    : (body.id ? [Number(body.id)] : []);
  if (!ids.length) bad('请选择要验收的工单');
  const acceptedAt = String(body.accepted_at || '').trim();
  const acceptor = String(body.acceptor || '').trim();
  if (!acceptedAt || !acceptor) bad('验收时间和验收人为必填项');
  let accepted = 0;
  const skipped = [];
  return tx(() => {
    for (const id of ids) {
      const wo = db.prepare('SELECT * FROM workorders WHERE id = ?').get(id);
      if (!wo) { skipped.push({ id, reason: '工单不存在' }); continue; }
      if (!['已完成', '已关闭'].includes(wo.status)) {
        skipped.push({ id, code: wo.code, reason: `状态为「${wo.status}」，不可验收` });
        continue;
      }
      db.prepare("UPDATE workorders SET status = '已验收', accepted_at = ?, acceptor = ? WHERE id = ?")
        .run(acceptedAt, acceptor, wo.id);
      woLog(wo.id, '验收完成', user.id, `验收时间：${acceptedAt}；验收人：${acceptor}`);
      accepted += 1;
    }
    return { accepted, skipped, total: ids.length };
  });
}

function closeWorkorder(user, wo, body) {
  assertMine(user, wo);
  if (wo.status !== '待处理') bad(`仅「待处理」工单可结束，当前为「${wo.status}」`);
  const note = body.process_note ? String(body.process_note).trim() : '电话沟通后确认无需上门';
  return tx(() => {
    db.prepare(`UPDATE workorders SET status = '已关闭', closed_at = ?, process_note = ?, feedback = COALESCE(feedback, ?) WHERE id = ?`)
      .run(U.now(), note, body.feedback ? String(body.feedback).trim() : null, wo.id);
    woLog(wo.id, '不需要上门', user.id, `远程处理结束：${note}`);
    finishSimCard(wo, user.id, '工单结束');
    return { id: wo.id, status: '已关闭' };
  });
}

function cancelWorkorder(user, wo, body) {
  requireRole(user, ['客服', '系统管理员']);
  if (['已完成', '已取消'].includes(wo.status)) bad('已完成或已取消的工单不可作废');
  if (U.missing(body, ['reason']).length) bad('请填写作废原因');
  return tx(() => {
    db.prepare(`UPDATE workorders SET status = '已取消', cancel_reason = ?, cancelled_at = ? WHERE id = ?`)
      .run(String(body.reason).trim(), U.now(), wo.id);
    woLog(wo.id, '作废工单', user.id, String(body.reason).trim());
    rollbackSimCard(wo, user.id);
    return { id: wo.id, status: '已取消' };
  });
}

function completeWorkorder(user, wo, body) {
  assertMine(user, wo);
  if (wo.status !== '已接收任务') bad(`仅「已接收任务」工单可完成，当前为「${wo.status}」`);
  const photoCount = db.prepare('SELECT COUNT(*) AS c FROM photos WHERE workorder_id = ?').get(wo.id).c;
  if (photoCount < 1) bad('请先上传至少 1 张现场照片再完成工单');
  // 处理阶段填写现场检查描述与使用配件（原「处理说明」输入位改为这两个字段，必填）
  if (U.missing(body, ['onsite_check_desc', 'used_parts']).length) {
    bad('完成工单时必须填写「运维人员现场检查描述」和「本次维护使用配件」');
  }
  return tx(() => {
    db.prepare(`UPDATE workorders SET status = '已完成', completed_at = ?, process_note = ?,
      onsite_check_desc = ?, used_parts = ? WHERE id = ? AND status = '已接收任务'`)
      .run(U.now(), body.process_note ? String(body.process_note).trim() : '现场处理完成',
        String(body.onsite_check_desc).trim(), String(body.used_parts).trim(), wo.id);
    woLog(wo.id, '完成工单', user.id, `上传照片 ${photoCount} 张，现场检查与使用配件已填写，任务完成`);
    finishSimCard(wo, user.id, '工单完成');
    return { id: wo.id, status: '已完成' };
  });
}

/** 上传现场照片：工程师仅可在自有未终结工单上传；客服 / 管理员修改工单时不受状态与指派限制 */
function addPhoto(user, wo, body) {
  if (isEngineer(user)) {
    assertMine(user, wo);
    if (!['待处理', '已接收任务'].includes(wo.status)) bad('当前工单状态不允许上传照片');
  } else {
    requireRole(user, ['客服', '系统管理员']);
  }
  const count = db.prepare('SELECT COUNT(*) AS c FROM photos WHERE workorder_id = ?').get(wo.id).c;
  if (count >= 9) bad('单个工单最多上传 9 张照片');
  const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
  if (!m) bad('照片格式不正确，仅支持 JPG / PNG');
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > 6 * 1024 * 1024) bad('单张照片不能超过 6MB');
  const ext = m[1] === 'png' ? '.png' : '.jpg';
  const filename = `wo${wo.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  const result = insert('photos', {
    workorder_id: wo.id, file_path: path.join(UPLOAD_DIR, filename), created_at: U.now()
  });
  woLog(wo.id, '上传照片', user.id, `第 ${count + 1} 张现场照片`);
  return { id: Number(result.lastInsertRowid), url: `/uploads/${filename}` };
}

/** 删除误传照片：工程师仅可在自有未终结工单上删除；客服 / 管理员不受状态限制 */
function deletePhoto(user, wo, photoId) {
  if (isEngineer(user)) {
    assertMine(user, wo);
    if (!['待处理', '已接收任务'].includes(wo.status)) bad('当前工单状态不允许删除照片');
  } else {
    requireRole(user, ['客服', '系统管理员']);
  }
  const photo = db.prepare('SELECT * FROM photos WHERE id = ? AND workorder_id = ?')
    .get(Number(photoId), wo.id);
  if (!photo) notFound('照片不存在');
  const remaining = db.prepare('SELECT COUNT(*) AS c FROM photos WHERE workorder_id = ?').get(wo.id).c - 1;
  tx(() => {
    db.prepare('DELETE FROM photos WHERE id = ?').run(photo.id);
    woLog(wo.id, '删除现场照片', user.id, `照片 ID ${photo.id}，剩余 ${remaining} 张`);
  });
  try { fs.unlinkSync(photo.file_path); } catch (_) { /* 文件已被清理时忽略 */ }
  return { id: photo.id, remaining };
}

/** 工单操作日志：工程师仅可查看自己负责工单的记录 */
function listWorkorderLogs(user, url) {
  requirePermission(user, 'log.view');
  const q = url.searchParams;
  const clauses = [];
  const args = [];
  if (isEngineer(user)) { clauses.push('w.assignee_id = ?'); args.push(user.id); }
  const code = (q.get('code') || '').trim();
  if (code) { clauses.push('w.code LIKE ?'); args.push(`%${code}%`); }
  const actorId = q.get('actorId');
  if (actorId) { clauses.push('l.actor_id = ?'); args.push(Number(actorId)); }
  const action = (q.get('action') || '').trim();
  if (action) { clauses.push('l.action LIKE ?'); args.push(`%${action}%`); }
  const dateFrom = q.get('dateFrom');
  const dateTo = q.get('dateTo');
  if (dateFrom) { clauses.push("date(l.created_at, '+8 hours') >= ?"); args.push(dateFrom); }
  if (dateTo) { clauses.push("date(l.created_at, '+8 hours') <= ?"); args.push(dateTo); }
  const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT l.*, u.name AS actor_name, w.code AS workorder_code, w.enterprise, w.plate_no
    FROM workorder_logs l
    JOIN workorders w ON w.id = l.workorder_id
    LEFT JOIN users u ON u.id = l.actor_id
    ${sql} ORDER BY l.id DESC
  `).all(...args);
  const { page, pageSize } = U.pageParams(url);
  return U.paginate(rows, page, pageSize);
}

/** 生成派单文案；未配置 WECOM_WEBHOOK 时只生成文案，由使用人复制到技术运维群 */
function buildShareText(wo) {
  const faults = parseFaultTypes(wo.fault_types);
  if (wo.fault_other_remark) faults.push(`其他：${wo.fault_other_remark}`);
  const assigneeName = wo.assignee_kind === 'self' ? '客户自行维护'
    : wo.assignee_kind === 'remote' ? `异地技术（${wo.remote_note || '未填写备注'}）`
      : wo.assignee_id
        ? ((db.prepare('SELECT name FROM users WHERE id = ?').get(wo.assignee_id) || {}).name || '—')
        : '公共待处理池';
  const contact = `${wo.customer_contact || wo.driver_name || '—'} / ${wo.driver_phone || '—'}`;
  const requirement = wo.requirement || '—';
  return [
    '【德行工单】',
    `指定工程师:${assigneeName}`,
    `工单编号：${wo.code}`,
    `类别：${wo.category}`,
    `企业：${wo.enterprise}`,
    `车牌：${wo.plate_no}`,
    `车辆类型：${wo.vehicle_type || '—'}`,
    `设备厂家：${wo.device_manufacturer || '—'}`,
    `设备型号：${wo.device_model || '—'}`,
    `主机路数：${wo.main_channels || '—'}`,
    `设备故障类型：${faults.length ? faults.join('、') : '—'}`,
    `运维需求：${requirement}`,
    `维修地点：${wo.location || '—'}`,
    `联系方式：${contact}`,
    '请技术运维同事跟进处理，完成后在平台回填结果！'
  ].join('\n');
}

async function shareWorkorder(user, wo) {
  requirePermission(user, 'share');
  const text = buildShareText(wo);
  const webhook = process.env.WECOM_WEBHOOK || '';
  let delivered = false;
  let error = null;
  if (webhook) {
    const content = text.split('\n').map((line, i) => (i === 0 ? `**${line}**` : `> ${line}`)).join('\n');
    try {
      const response = await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'markdown', markdown: { content: content.slice(0, 4000) } })
      });
      delivered = response.ok;
      if (!response.ok) error = `Webhook 返回 HTTP ${response.status}`;
    } catch (err) {
      error = err.message || 'Webhook 推送失败';
    }
  }
  woLog(wo.id, '分享到技术运维群', user.id,
    delivered ? '已通过企业微信群机器人推送' : '已生成分享文案，需手动复制（未配置 Webhook 或推送失败）');
  return { text, delivered, webhookConfigured: !!webhook, error };
}

/** ICCID 后 4 位匹配：仅在本人名下、状态为「已领用」的卡中查找 */
function useSimOnWorkorder(user, wo, body) {
  assertMine(user, wo);
  if (!['待处理', '已接收任务'].includes(wo.status)) bad('当前工单状态不允许使用 SIM 卡');
  if (wo.sim_id) bad('该工单已绑定 SIM 卡，请先解绑再重新选择');

  const list = db.prepare(`
    SELECT * FROM sim_cards
    WHERE holder_id = ? AND status = '已领用' AND pending_return = 0
  `).all(user.id);
  if (!list.length) bad('您名下没有可使用的 SIM 卡，请先由客服登记领用');

  const last4 = body.last4 ? String(body.last4).trim() : '';
  const iccid = body.iccid ? String(body.iccid).trim() : '';
  let matched;
  if (iccid) {
    matched = list.filter((c) => c.iccid === iccid);
  } else {
    if (!/^[0-9A-Za-z]{4}$/.test(last4)) bad('请输入 ICCID 后 4 位数字或字母');
    matched = list.filter((c) => c.iccid.slice(-4).toUpperCase() === last4.toUpperCase());
  }
  if (!matched.length) bad('未找到匹配的 SIM 卡，请核对卡号后 4 位');
  if (matched.length > 1) {
    throw new ApiError(409, '后 4 位匹配到多张卡，请选择具体卡号', {
      candidates: matched.map((c) => ({ id: c.id, iccid: U.maskIccid(c.iccid), fullIccid: c.iccid, cardType: c.card_type }))
    });
  }
  const card = matched[0];
  return tx(() => {
    const r = db.prepare(`
      UPDATE sim_cards SET status = '使用中', workorder_id = ?, used_at = ?
      WHERE id = ? AND status = '已领用' AND holder_id = ?
    `).run(wo.id, U.now(), card.id, user.id);
    if (Number(r.changes) !== 1) throw new ApiError(409, '该卡状态已变化，请刷新后重试');
    db.prepare('UPDATE workorders SET sim_id = ? WHERE id = ?').run(card.id, wo.id);
    woLog(wo.id, '使用 SIM 卡', user.id, `ICCID 后 4 位 ${card.iccid.slice(-4)}`);
    simLog(card.id, '工单使用', user.id, `关联工单 ${wo.code}`);
    return { simId: card.id, iccid: U.maskIccid(card.iccid), last4: card.iccid.slice(-4) };
  });
}

function releaseSimFromWorkorder(user, wo) {
  assertMine(user, wo);
  if (!wo.sim_id) bad('该工单未绑定 SIM 卡');
  if (!['待处理', '已接收任务'].includes(wo.status)) bad('当前工单状态不允许解绑 SIM 卡');
  const card = getSim(wo.sim_id);
  if (card.status !== '使用中') bad('该卡当前状态不允许解绑');
  return tx(() => {
    db.prepare(`UPDATE sim_cards SET status = '已领用', workorder_id = NULL, used_at = NULL WHERE id = ?`)
      .run(card.id);
    db.prepare('UPDATE workorders SET sim_id = NULL WHERE id = ?').run(wo.id);
    woLog(wo.id, '解绑 SIM 卡', user.id, `ICCID 后 4 位 ${card.iccid.slice(-4)}`);
    simLog(card.id, '取消使用', user.id, `从工单 ${wo.code} 解绑`);
    return { id: wo.id };
  });
}

/** ---------------- SIM 卡 ---------------- */

/* ---------------- 车辆设备档案 ---------------- */
const PROFILE_FIELDS = [
  'enterprise', 'operating_status', 'vehicle_type', 'device_type',
  'device_manufacturer', 'device_model', 'main_channels',
  'has_bsd', 'screen_size', 'hdd_capacity', 'storage_type',
  'install_date', 'sim_iccid', 'remark'
];

function listVehicleProfiles(url) {
  const q = url.searchParams;
  const clauses = [];
  const args = [];
  const keyword = (q.get('keyword') || '').trim();
  if (keyword) {
    clauses.push('(plate_no LIKE ? OR enterprise LIKE ? OR device_type LIKE ? OR device_model LIKE ?)');
    const like = `%${keyword}%`;
    args.push(like, like, like, like);
  }
  const plateNo = (q.get('plateNo') || '').trim();
  if (plateNo) { clauses.push('plate_no LIKE ?'); args.push(`%${plateNo}%`); }
  const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM vehicle_profiles ${sql} ORDER BY id DESC`).all(...args);
  const { page, pageSize } = U.pageParams(url);
  return U.paginate(rows, page, pageSize);
}

function exportVehicleProfiles(user, res, url) {
  requirePermission(user, 'profile.manage');
  const rows = db.prepare('SELECT * FROM vehicle_profiles ORDER BY id DESC').all();
  const headers = [
    { key: 'plate_no', label: '车牌号码' }, { key: 'enterprise', label: '企业名称' },
    { key: 'operating_status', label: '运营状况' }, { key: 'vehicle_type', label: '车辆类型' },
    { key: 'device_type', label: '设备类别' }, { key: 'device_manufacturer', label: '设备厂家' },
    { key: 'device_model', label: '设备型号' }, { key: 'main_channels', label: '主机路数' },
    { key: 'has_bsd', label: 'BSD 盲区' }, { key: 'screen_size', label: '显示屏尺寸' },
    { key: 'hdd_capacity', label: '硬盘容量(G)' }, { key: 'storage_type', label: '存储类型' },
    { key: 'install_date', label: '安装日期' }, { key: 'sim_iccid', label: 'SIM 卡号' },
    { key: 'remark', label: '备注' }, { key: 'updated_at', label: '更新时间' }
  ];
  U.sendCsv(res, `车辆设备档案_${U.dateInCn()}.csv`, U.toCsv(headers, rows));
}

function lookupProfile(plateNo) {
  const profile = db.prepare('SELECT * FROM vehicle_profiles WHERE plate_no = ?')
    .get(String(plateNo || '').trim());
  if (!profile) return null;
  // 关联适配：档案里维护了 sim_iccid 时，一并带出该 SIM 卡的台账信息，供录单页展示卡号/类别/状态
  let simCard = null;
  if (profile.sim_iccid) {
    simCard = db.prepare(`SELECT id, iccid, card_type, card_size, card_vendor, carrier, status
      FROM sim_cards WHERE iccid = ?`).get(profile.sim_iccid) || null;
  }
  return { ...profile, simCard };
}

/** 按 ICCID 反查绑定该卡的车辆档案（SIM 卡管理侧关联适配） */
function lookupVehicleByIccid(iccid) {
  const key = String(iccid || '').trim();
  if (!key) return null;
  return db.prepare(`SELECT plate_no, enterprise, install_date, vehicle_type, device_type
    FROM vehicle_profiles WHERE sim_iccid = ?`).get(key) || null;
}

/** 按 ICCID 精确查卡摘要，供档案编辑联动校验（不暴露领用人等敏感信息） */
function lookupSimByIccid(iccid) {
  const key = String(iccid || '').trim();
  if (!key) return null;
  return db.prepare(`SELECT iccid, card_type, card_size, card_vendor, carrier, status
    FROM sim_cards WHERE iccid = ?`).get(key) || null;
}

function saveProfile(user, id, body) {
  requirePermission(user, 'profile.manage');
  const plateNo = String(body.plate_no || '').trim();
  if (!plateNo) bad('车牌号码为必填项');
  const dup = db.prepare('SELECT id FROM vehicle_profiles WHERE plate_no = ? AND id <> ?')
    .get(plateNo, id || 0);
  if (dup) bad('该车牌的档案已存在');
  const ts = U.now();
  if (id) {
    const existing = db.prepare('SELECT * FROM vehicle_profiles WHERE id = ?').get(id);
    if (!existing) notFound('档案不存在');
    const sets = ['plate_no = ?', 'updated_at = ?'];
    const args = [plateNo, ts];
    for (const f of PROFILE_FIELDS) {
      sets.push(`${f} = ?`);
      args.push(body[f] === undefined || body[f] === null ? (existing[f] || '') : String(body[f]).trim());
    }
    db.prepare(`UPDATE vehicle_profiles SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
    return { id };
  }
  const row = { plate_no: plateNo, created_at: ts, updated_at: ts };
  for (const f of PROFILE_FIELDS) row[f] = body[f] ? String(body[f]).trim() : '';
  return { id: Number(insert('vehicle_profiles', row).lastInsertRowid) };
}

function deleteProfile(user, id) {
  requirePermission(user, 'profile.manage');
  const r = db.prepare('DELETE FROM vehicle_profiles WHERE id = ?').run(id);
  if (!Number(r.changes)) notFound('档案不存在');
  return { id, deleted: true };
}

function importProfiles(user, body) {
  requirePermission(user, 'profile.manage');
  const lines = String(body.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) bad('请粘贴要导入的档案数据');
  let imported = 0;
  let updated = 0;
  return tx(() => {
    for (const line of lines) {
      const cols = line.split(/[,\t，]/).map((c) => c.trim());
      if (!cols[0]) continue;
      const row = { plate_no: cols[0] };
      PROFILE_FIELDS.forEach((f, i) => { row[f] = cols[i + 1] || ''; });
      const existing = db.prepare('SELECT id FROM vehicle_profiles WHERE plate_no = ?').get(row.plate_no);
      if (existing) { saveProfile(user, existing.id, row); updated += 1; }
      else { saveProfile(user, null, row); imported += 1; }
    }
    return { imported, updated, total: imported + updated };
  });
}

/* ---------------- 账号权限 ---------------- */
function listPermissionCatalog(user) {
  requireRole(user, ['系统管理员']);
  const rows = db.prepare('SELECT id, name, role FROM users ORDER BY id').all();
  return {
    catalog: PERMISSIONS,
    users: rows.map((u) => ({ ...u, permissions: userPermissions(u) }))
  };
}

function getUserPermissions(user, id) {
  requireRole(user, ['系统管理员']);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) notFound('用户不存在');
  return { id, role: target.role, permissions: userPermissions(target) };
}

function setUserPermissions(user, id, body) {
  requireRole(user, ['系统管理员']);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) notFound('用户不存在');
  if (target.role === '系统管理员') bad('系统管理员默认拥有全部权限，无需单独分配');
  const list = Array.isArray(body.permissions) ? body.permissions : [];
  const valid = PERMISSIONS.map((p) => p.key);
  for (const p of list) if (!valid.includes(p)) bad(`未知权限：${p}`);
  return tx(() => {
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(id);
    if (!list.length) {
      // 显式清空：写入哨兵行，标记该账号已被显式分配（空清单），不再回退角色默认
      db.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (?, ?)').run(id, PERM_NONE_SENTINEL);
    } else {
      for (const p of list) {
        db.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (?, ?)').run(id, p);
      }
    }
    return { id, permissions: list };
  });
}

function listSimCards(user, url, withPaging = true) {
  const q = url.searchParams;
  const clauses = [];
  const args = [];
  if (isEngineer(user)) { clauses.push('s.holder_id = ?'); args.push(user.id); }
  // 客服按细分状态权限过滤可见卡；系统管理员与工程师（仅本人）不受状态权限限制
  const status = q.get('status');
  if (isStaff(user) && user.role !== '系统管理员') {
    const allowed = Object.entries(SIM_STATUS_PERMISSION)
      .filter(([, perm]) => can(user, perm)).map(([s]) => s);
    if (status) {
      if (!allowed.includes(status)) {
        // 无该状态查看权限：返回空结果集
        clauses.push('1 = 0');
      } else {
        clauses.push('s.status = ?'); args.push(status);
      }
    } else if (allowed.length < Object.keys(SIM_STATUS_PERMISSION).length) {
      if (!allowed.length) clauses.push('1 = 0');
      else { clauses.push(`s.status IN (${allowed.map(() => '?').join(',')})`); args.push(...allowed); }
    }
  } else if (status) {
    clauses.push('s.status = ?'); args.push(status);
  }
  const cardType = q.get('cardType');
  if (cardType) { clauses.push('s.card_type = ?'); args.push(cardType); }
  const holderId = q.get('holderId');
  if (holderId) { clauses.push('s.holder_id = ?'); args.push(Number(holderId)); }
  const keyword = (q.get('keyword') || '').trim();
  if (keyword) {
    clauses.push(`(s.iccid LIKE ? OR s.imei LIKE ? OR s.batch_no LIKE ? OR s.card_vendor LIKE ?
      OR w.enterprise LIKE ? OR w.plate_no LIKE ? OR w.code LIKE ?
      OR vp.enterprise LIKE ? OR vp.plate_no LIKE ?)`);
    const like = `%${keyword}%`;
    args.push(like, like, like, like, like, like, like, like, like);
  }
  const enterprise = (q.get('enterprise') || '').trim();
  if (enterprise) { clauses.push('(w.enterprise LIKE ? OR vp.enterprise LIKE ?)'); args.push(`%${enterprise}%`, `%${enterprise}%`); }
  const plateNo = (q.get('plateNo') || '').trim();
  if (plateNo) { clauses.push('(w.plate_no LIKE ? OR vp.plate_no LIKE ?)'); args.push(`%${plateNo}%`, `%${plateNo}%`); }
  const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  // 企业 / 车牌 / 车辆类型 / 设备类型：优先取车辆档案（按 sim_iccid 关联），档案缺失时回退工单关联
  const rows = db.prepare(`
    SELECT s.*, h.name AS holder_name, w.code AS workorder_code,
           COALESCE(NULLIF(vp.enterprise, ''), w.enterprise) AS workorder_enterprise,
           COALESCE(NULLIF(vp.plate_no, ''), w.plate_no) AS workorder_plate,
           COALESCE(NULLIF(vp.vehicle_type, ''), w.vehicle_type) AS workorder_vehicle_type,
           COALESCE(NULLIF(vp.device_type, ''), w.device_type) AS workorder_device_type,
           vp.plate_no AS profile_plate, vp.install_date AS profile_install_date
    FROM sim_cards s
    LEFT JOIN users h ON h.id = s.holder_id
    LEFT JOIN workorders w ON w.id = s.workorder_id
    LEFT JOIN vehicle_profiles vp ON vp.sim_iccid = s.iccid AND s.iccid <> '' AND vp.sim_iccid <> ''
    ${sql} ORDER BY s.id DESC
  `).all(...args).map((r) => ({ ...r, iccidMasked: U.maskIccid(r.iccid) }));
  if (!withPaging) return rows;
  const { page, pageSize } = U.pageParams(url);
  return U.paginate(rows, page, pageSize);
}

function exportSimCards(user, res, url) {
  requirePermission(user, 'sim.export');
  const rows = listSimCards(user, url, false);
  const headers = [
    { key: 'iccid', label: 'ICCID' }, { key: 'imei', label: '关联设备IMEI' },
    { key: 'card_type', label: '卡类别' }, { key: 'card_size', label: '卡大小' },
    { key: 'card_vendor', label: '卡商全称' }, { key: 'carrier', label: '运营商' },
    { key: 'workorder_enterprise', label: '企业名称' }, { key: 'workorder_plate', label: '车牌' },
    { key: 'workorder_vehicle_type', label: '车辆类型' }, { key: 'workorder_device_type', label: '设备类型' },
    { key: 'status', label: '状态' }, { key: 'purchase_date', label: '采购日期' },
    { key: 'batch_no', label: '批次号' }, { key: 'holder_name', label: '领用工程师' },
    { key: 'issued_at', label: '领用时间' }, { key: 'workorder_code', label: '关联工单' },
    { key: 'used_at', label: '使用时间' }, { key: 'cancelled_at', label: '停用时间' },
    { key: 'cancel_reason', label: '停用原因' }, { key: 'remark', label: '备注' }
  ];
  U.sendCsv(res, `SIM卡台账_${U.dateInCn()}.csv`, U.toCsv(headers, rows));
}

function normalizeCard(raw, index) {
  const iccid = String(raw.iccid || '').trim();
  // 卡号允许包含字母（部分运营商卡号带字母），仅限制为 6~22 位字母数字组合
  if (!/^[0-9A-Za-z]{6,22}$/.test(iccid)) bad(`第 ${index + 1} 张卡的 ICCID 不合法（应为 6~22 位数字或字母）`);
  const cardType = String(raw.card_type || raw.cardType || '').trim();
  if (!cardType) bad(`第 ${index + 1} 张卡缺少卡类别`);
  if (!dictValues('card_type').includes(cardType)) {
    bad(`第 ${index + 1} 张卡的卡类别「${cardType}」不在可选范围内（${dictValues('card_type').join(' / ')}）`);
  }
  const purchaseDate = raw.purchase_date || U.dateInCn();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) bad(`第 ${index + 1} 张卡的采购日期格式不正确`);
  return {
    iccid,
    imei: raw.imei ? String(raw.imei).trim() : null,
    card_type: cardType,
    card_vendor: raw.card_vendor || raw.cardVendor ? String(raw.card_vendor || raw.cardVendor).trim() : '',
    card_size: (() => {
      const size = String(raw.card_size || raw.cardSize || '').trim();
      if (size && !CARD_SIZES.includes(size)) bad(`卡大小只能是：${CARD_SIZES.join(' / ')}`);
      return size;
    })(),
    carrier: raw.carrier ? String(raw.carrier).trim() : null,
    purchase_date: purchaseDate,
    batch_no: raw.batch_no ? String(raw.batch_no).trim() : null,
    remark: raw.remark ? String(raw.remark).trim() : null
  };
}

function createSimCard(user, body) {
  requirePermission(user, 'sim.create');
  const card = normalizeCard(body, 0);
  if (db.prepare('SELECT id FROM sim_cards WHERE iccid = ?').get(card.iccid)) bad('该 ICCID 已存在，请勿重复录入');
  return tx(() => {
    const r = insert('sim_cards', { ...card, status: '在库', created_at: U.now() });
    simLog(Number(r.lastInsertRowid), '采购入库', user.id, `卡类别：${card.card_type}`);
    return { id: Number(r.lastInsertRowid) };
  });
}

function importSimCards(user, body) {
  requirePermission(user, 'sim.import');
  const list = Array.isArray(body.cards) ? body.cards : [];
  if (!list.length) bad('请提供至少一张 SIM 卡');
  if (list.length > 500) bad('单次最多导入 500 张');
  const cards = list.map(normalizeCard);
  return tx(() => {
    const seen = new Set();
    for (const c of cards) {
      if (seen.has(c.iccid)) bad(`批次内 ICCID 重复：${c.iccid}`);
      seen.add(c.iccid);
      if (db.prepare('SELECT id FROM sim_cards WHERE iccid = ?').get(c.iccid)) {
        bad(`ICCID 已存在：${c.iccid}（整批已回滚）`);
      }
    }
    const ids = [];
    for (const c of cards) {
      const r = insert('sim_cards', { ...c, status: '在库', created_at: U.now() });
      const id = Number(r.lastInsertRowid);
      ids.push(id);
      simLog(id, '批量采购入库', user.id, `批次：${c.batch_no || '-'}`);
    }
    return { count: ids.length, ids };
  });
}

function issueSimCards(user, body) {
  requirePermission(user, 'sim.issue');
  const ids = (body.ids || []).map(Number).filter(Boolean);
  if (!ids.length) bad('请选择要领用的 SIM 卡');
  const holderId = Number(body.holderId);
  const holder = db.prepare("SELECT * FROM users WHERE id = ? AND role = '安装工程师' AND active = 1").get(holderId);
  if (!holder) bad('请选择在职的安装工程师');
  return tx(() => {
    for (const id of ids) {
      const card = getSim(id);
      if (card.status !== '在库') bad(`ICCID ${U.maskIccid(card.iccid)} 当前为「${card.status}」，不可领用`);
      const r = db.prepare(`UPDATE sim_cards SET status = '已领用', holder_id = ?, issued_at = ?, issued_by = ?, pending_return = 0 WHERE id = ? AND status = '在库'`)
        .run(holderId, U.now(), user.id, id);
      if (Number(r.changes) !== 1) throw new ApiError(409, '领用过程中卡状态发生变化，请重试');
      simLog(id, '领用登记', user.id, `领用给 ${holder.name}`);
    }
    return { count: ids.length, holderName: holder.name };
  });
}

function returnSimCards(user, body) {
  if (!isEngineer(user)) forbidden('仅安装工程师可交回 SIM 卡');
  const ids = (body.ids || []).map(Number).filter(Boolean);
  if (!ids.length) bad('请选择要交回的 SIM 卡');
  return tx(() => {
    for (const id of ids) {
      const card = getSim(id);
      if (card.holder_id !== user.id) forbidden('只能交回本人名下的 SIM 卡');
      if (card.status !== '已领用') bad(`ICCID ${U.maskIccid(card.iccid)} 当前为「${card.status}」，不可交回`);
      db.prepare('UPDATE sim_cards SET pending_return = 1 WHERE id = ?').run(id);
      simLog(id, '申请交回', user.id, '等待客服确认回收');
    }
    return { count: ids.length };
  });
}

function confirmReturnSimCards(user, body) {
  requirePermission(user, 'sim.return');
  const ids = (body.ids || []).map(Number).filter(Boolean);
  if (!ids.length) bad('请选择要确认回收的 SIM 卡');
  return tx(() => {
    for (const id of ids) {
      const card = getSim(id);
      if (!card.pending_return || card.status !== '已领用') bad('该卡不在待回收状态');
      db.prepare(`UPDATE sim_cards SET status = '在库', holder_id = NULL, issued_at = NULL, issued_by = NULL, pending_return = 0 WHERE id = ?`)
        .run(id);
      simLog(id, '回收确认', user.id, `由 ${card.holder_id || '工程师'} 交回，已重新入库`);
    }
    return { count: ids.length };
  });
}

function cancelSimCard(user, body) {
  requirePermission(user, 'sim.cancel');
  const id = Number(body.id);
  if (!id) bad('请选择要停用的 SIM 卡');
  const card = getSim(id);
  if (card.status === '已停用') bad('该卡已停用');
  if (card.status === '使用中') bad('该卡正在工单中使用，需先解绑或等工单终结后再停用');
  return tx(() => {
    db.prepare(`UPDATE sim_cards SET status = '已停用', cancelled_at = ?, cancel_reason = ?, holder_id = NULL, pending_return = 0, workorder_id = NULL WHERE id = ?`)
      .run(U.now(), body.reason ? String(body.reason).trim() : '不再使用', id);
    simLog(id, '停用登记', user.id, body.reason ? String(body.reason).trim() : '不再使用');
    return { id };
  });
}

function restoreSimCard(user, body) {
  requirePermission(user, 'sim.restore');
  const id = Number(body.id);
  if (!id) bad('请选择要恢复的 SIM 卡');
  const card = getSim(id);
  if (card.status !== '已停用') bad(`仅「已停用」的卡可恢复，当前状态为「${card.status}」`);
  return tx(() => {
    db.prepare(`UPDATE sim_cards SET status = '在库', cancelled_at = NULL, cancel_reason = NULL, holder_id = NULL, issued_at = NULL, issued_by = NULL, pending_return = 0, workorder_id = NULL, used_at = NULL WHERE id = ?`)
      .run(id);
    simLog(id, '恢复启用', user.id, `由「已停用」恢复为「在库」${body.reason ? '：' + String(body.reason).trim() : ''}`);
    return { id };
  });
}

function deleteSimCard(user, body) {
  requirePermission(user, 'sim.delete');
  const ids = (body.ids || []).map(Number).filter(Boolean);
  if (!ids.length && body.id) ids.push(Number(body.id));
  if (!ids.length) bad('请选择要删除的 SIM 卡');
  const reason = body.reason ? String(body.reason).trim() : '卡片故障，不再保留台账';
  return tx(() => {
    let count = 0;
    for (const id of ids) {
      const card = db.prepare('SELECT * FROM sim_cards WHERE id = ?').get(id);
      if (!card) continue;
      // 故障卡片删除：解绑工单关联、清理操作日志，再删除卡记录本身（不可恢复）
      db.prepare('UPDATE workorders SET sim_id = NULL WHERE sim_id = ?').run(id);
      db.prepare('DELETE FROM sim_logs WHERE sim_id = ?').run(id);
      db.prepare('DELETE FROM sim_cards WHERE id = ?').run(id);
      count += 1;
    }
    return { count };
  });
}

function myAvailableSims(user) {
  return db.prepare(`
    SELECT id, iccid, card_type, status, pending_return FROM sim_cards
    WHERE holder_id = ? AND status = '已领用'
    ORDER BY id DESC
  `).all(user.id).map((c) => ({ ...c, iccidMasked: U.maskIccid(c.iccid), last4: c.iccid.slice(-4) }));
}

/** ---------------- 用户 / 字典 / 统计 ---------------- */

function listUsers(user) {
  requireRole(user, ['系统管理员', '客服']);
  return db.prepare('SELECT id, phone, name, role, active, must_change, created_at FROM users ORDER BY id')
    .all().map((u) => ({ ...u, active: !!u.active, mustChange: !!u.must_change }));
}

function createUser(user, body) {
  requireRole(user, ['系统管理员']);
  const miss = U.missing(body, ['phone', 'name', 'role']);
  if (miss.length) bad(`请填写完整：${miss.join('、')}`);
  const phone = String(body.phone).trim();
  if (!/^1\d{10}$/.test(phone)) bad('手机号格式不正确');
  if (!['客服', '安装工程师', '系统管理员'].includes(body.role)) bad('角色不合法');
  if (db.prepare('SELECT id FROM users WHERE phone = ?').get(phone)) bad('该手机号已存在');
  const r = insert('users', {
    phone, name: String(body.name).trim(), role: body.role,
    password_hash: U.hashPassword(U.defaultPassword(phone)),
    active: 1, must_change: 1, created_at: U.now()
  });
  return { id: Number(r.lastInsertRowid), defaultPassword: U.defaultPassword(phone) };
}

/** 停用工程师时，名下待处理工单自动退回公共池（PRD 4.2 / TC-14） */
function toggleUser(user, id, body) {
  requireRole(user, ['系统管理员']);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) notFound('用户不存在');
  if (target.id === user.id) bad('不能停用自己的账号');
  const next = body.active === undefined ? (target.active ? 0 : 1) : (body.active ? 1 : 0);
  return tx(() => {
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(next, id);
    let returned = 0;
    if (!next && target.role === '安装工程师') {
      const pending = db.prepare("SELECT id, code FROM workorders WHERE assignee_id = ? AND status = '待处理'").all(id);
      for (const wo of pending) {
        db.prepare("UPDATE workorders SET assignee_id = NULL WHERE id = ? AND status = '待处理'").run(wo.id);
        woLog(wo.id, '退回公共池', user.id, `工程师 ${target.name} 账号停用，工单自动退回公共池`);
      }
      returned = pending.length;
      // 名下已领用但未使用的卡保留，由客服后续处理；会话立即失效
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    return { id, active: !!next, returnedWorkorders: returned };
  });
}

/**
 * 管理员编辑人员：姓名、角色、密码。
 * - 手机号可修改，但需满足 11 位格式且不能与其他账号重复；改号后旧号立即无法登录。
 * - 禁止修改自己的角色，避免误操作导致失去管理权限。
 * - 角色不再是安装工程师时，名下「待处理」工单自动退回公共池（与停用规则一致）；
 *   「已接收任务」工单保留指派，由客服改派给其他工程师。
 * - 手机号、密码或角色变更后失效该用户的其他会话；管理员改自己信息时保留当前会话。
 */
function updateUser(user, id, body, currentToken) {
  requireRole(user, ['系统管理员']);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) notFound('用户不存在');

  const sets = [];
  const args = [];
  const changed = [];
  let nextRole = target.role;
  let passwordChanged = false;

  if ('phone' in body) {
    const phone = String(body.phone || '').trim();
    if (phone !== target.phone) {
      if (!/^1\d{10}$/.test(phone)) bad('手机号格式不正确（需 1 开头的 11 位手机号）');
      if (db.prepare('SELECT id FROM users WHERE phone = ? AND id <> ?').get(phone, id)) {
        bad('该手机号已被其他账号使用');
      }
      sets.push('phone = ?'); args.push(phone); changed.push('手机号');
    }
  }
  if ('name' in body) {
    const name = String(body.name || '').trim();
    if (!name) bad('姓名不能为空');
    if (name !== target.name) {
      sets.push('name = ?'); args.push(name); changed.push('姓名');
    }
  }
  if ('role' in body && body.role !== target.role) {
    if (!['客服', '安装工程师', '系统管理员'].includes(body.role)) bad('角色不合法');
    if (target.id === user.id) bad('不能修改自己的角色，以免失去管理权限');
    nextRole = body.role;
    sets.push('role = ?'); args.push(nextRole); changed.push('角色');
  }
  if ('password' in body) {
    const pwd = String(body.password || '');
    if (pwd) {
      if (!/^.{6,32}$/.test(pwd)) bad('新密码长度需为 6~32 位');
      if (U.verifyPassword(pwd, target.password_hash)) bad('新密码不能与当前密码相同');
      sets.push('password_hash = ?'); args.push(U.hashPassword(pwd));
      sets.push('must_change = 0');
      passwordChanged = true;
      changed.push('密码');
    }
  }
  if (!sets.length) return { id, changed: [], role: nextRole, returnedWorkorders: 0, sessionsCleared: 0 };

  return tx(() => {
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);

    let returned = 0;
    if (target.role === '安装工程师' && nextRole !== '安装工程师') {
      const pending = db.prepare("SELECT id, code FROM workorders WHERE assignee_id = ? AND status = '待处理'").all(id);
      for (const wo of pending) {
        db.prepare("UPDATE workorders SET assignee_id = NULL WHERE id = ? AND status = '待处理'").run(wo.id);
        woLog(wo.id, '退回公共池', user.id, `${target.name} 角色变更为「${nextRole}」，工单自动退回公共池`);
      }
      returned = pending.length;
    }

    let sessionsCleared = 0;
    if (passwordChanged || nextRole !== target.role || changed.includes('手机号')) {
      const keepCurrent = target.id === user.id && currentToken;
      const sql = keepCurrent
        ? 'DELETE FROM sessions WHERE user_id = ? AND token <> ?'
        : 'DELETE FROM sessions WHERE user_id = ?';
      const params = keepCurrent ? [id, currentToken] : [id];
      sessionsCleared = Number(db.prepare(sql).run(...params).changes);
    }
    return { id, changed, role: nextRole, returnedWorkorders: returned, sessionsCleared };
  });
}

function getStats(user) {
  const statusRows = db.prepare('SELECT status, COUNT(*) AS c FROM workorders GROUP BY status').all();
  const byStatus = Object.fromEntries(statusRows.map((r) => [r.status, r.c]));
  const total = statusRows.reduce((s, r) => s + r.c, 0);
  const done = (byStatus['已完成'] || 0) + (byStatus['已关闭'] || 0);
  const duration = db.prepare(`
    SELECT AVG((julianday(completed_at) - julianday(received_at)) * 24) AS hours
    FROM workorders WHERE completed_at IS NOT NULL AND received_at IS NOT NULL
  `).get().hours;
  const simRows = db.prepare('SELECT status, COUNT(*) AS c FROM sim_cards GROUP BY status').all();
  const bySimStatus = Object.fromEntries(simRows.map((r) => [r.status, r.c]));
  const byCategory = Object.fromEntries(
    db.prepare('SELECT category, COUNT(*) AS c FROM workorders GROUP BY category').all().map((r) => [r.category, r.c])
  );
  // 最近工单：工程师仅可见指派给本人的工单（不含其他工程师 / 公共池单），客服与管理员可见全部
  const recentWhere = isEngineer(user) ? 'WHERE w.assignee_id = ?' : '';
  const recentArgs = isEngineer(user) ? [user.id] : [];
  const recent = db.prepare(`
    SELECT w.code, w.enterprise, w.status, w.completed_at, w.closed_at, a.name AS assignee_name
    FROM workorders w LEFT JOIN users a ON a.id = w.assignee_id
    ${recentWhere}
    ORDER BY w.id DESC LIMIT 8
  `).all(...recentArgs);
  return {
    workorders: {
      total, byStatus, byCategory,
      done,
      completionRate: total ? Math.round((done / total) * 1000) / 10 : 0,
      avgProcessHours: duration ? Math.round(duration * 10) / 10 : 0,
      pendingPool: db.prepare("SELECT COUNT(*) AS c FROM workorders WHERE assignee_id IS NULL AND status = '待处理'").get().c
    },
    simCards: {
      total: simRows.reduce((s, r) => s + r.c, 0),
      byStatus: bySimStatus,
      pendingReturn: db.prepare('SELECT COUNT(*) AS c FROM sim_cards WHERE pending_return = 1').get().c
    },
    recent
  };
}

function getMeta(user) {
  const dictRows = db.prepare('SELECT type, value FROM dicts ORDER BY id').all();
  const dicts = { deviceType: [], cardType: [], operatingStatus: [], vehicleType: [], faultType: [] };
  const dictKey = {
    device_type: 'deviceType', card_type: 'cardType',
    operating_status: 'operatingStatus', vehicle_type: 'vehicleType', fault_type: 'faultType'
  };
  for (const d of dictRows) {
    const key = dictKey[d.type];
    if (key) dicts[key].push(d.value);
  }
  const engineers = db.prepare("SELECT id, name, phone, active FROM users WHERE role = '安装工程师' AND active = 1 ORDER BY id").all();
  const overview = {
    myPending: db.prepare("SELECT COUNT(*) AS c FROM workorders WHERE assignee_id = ? AND status = '待处理'").get(user.id).c,
    myProcessing: db.prepare("SELECT COUNT(*) AS c FROM workorders WHERE assignee_id = ? AND status = '已接收任务'").get(user.id).c,
    publicPool: db.prepare("SELECT COUNT(*) AS c FROM workorders WHERE assignee_id IS NULL AND status = '待处理'").get().c,
    totalPending: db.prepare("SELECT COUNT(*) AS c FROM workorders WHERE status = '待处理'").get().c,
    pendingReturn: db.prepare('SELECT COUNT(*) AS c FROM sim_cards WHERE pending_return = 1').get().c,
    simInStock: db.prepare("SELECT COUNT(*) AS c FROM sim_cards WHERE status = '在库'").get().c
  };
  return {
    user: publicUser(user), dicts, engineers, overview,
    categories: WORKORDER_CATEGORIES,
    assigneeKinds: ASSIGNEE_KINDS,
    cardSizes: CARD_SIZES,
    permissions: PERMISSIONS,
    myPermissions: userPermissions(user),
    simStatusPermissions: SIM_STATUS_PERMISSION,
    mySims: isEngineer(user) ? myAvailableSims(user) : []
  };
}

function addDict(user, body) {
  requireRole(user, ['系统管理员']);
  const type = body.type;
  const value = String(body.value || '').trim();
  if (!DICT_TYPES.includes(type) || !value) bad('字典类型或取值不合法');
  if (db.prepare('SELECT id FROM dicts WHERE type = ? AND value = ?').get(type, value)) bad('该取值已存在');
  const r = insert('dicts', { type, value });
  return { id: Number(r.lastInsertRowid) };
}

/** 字典台账：供「人员与字典」页面编辑，返回带 id 的原始记录 */
function listDicts() {
  return db.prepare('SELECT id, type, value FROM dicts ORDER BY type, id').all();
}

/**
 * 修改字典取值：同事务内同步更新已引用该取值的历史数据，
 * 避免下拉选项与工单 / SIM 卡台账出现不一致。
 */
function updateDict(user, id, body) {
  requireRole(user, ['系统管理员']);
  const item = db.prepare('SELECT * FROM dicts WHERE id = ?').get(id);
  if (!item) notFound('字典项不存在');
  const value = String(body.value || '').trim();
  if (!value) bad('取值不能为空');
  if (value === item.value) return { id, value, updatedRecords: 0 };
  if (db.prepare('SELECT id FROM dicts WHERE type = ? AND value = ? AND id <> ?').get(item.type, value, id)) {
    bad('该类型下已存在相同取值');
  }
  return tx(() => {
    db.prepare('UPDATE dicts SET value = ? WHERE id = ?').run(value, id);
    let updatedRecords = 0;
    if (item.type === 'device_type') {
      const r = db.prepare('UPDATE workorders SET device_type = ? WHERE device_type = ?').run(value, item.value);
      updatedRecords += Number(r.changes);
    }
    if (item.type === 'card_type') {
      const r = db.prepare('UPDATE sim_cards SET card_type = ? WHERE card_type = ?').run(value, item.value);
      updatedRecords += Number(r.changes);
    }
    if (item.type === 'operating_status') {
      const r = db.prepare('UPDATE workorders SET operating_status = ? WHERE operating_status = ?').run(value, item.value);
      updatedRecords += Number(r.changes);
    }
    if (item.type === 'vehicle_type') {
      const r = db.prepare('UPDATE workorders SET vehicle_type = ? WHERE vehicle_type = ?').run(value, item.value);
      updatedRecords += Number(r.changes);
    }
    if (item.type === 'fault_type') {
      // fault_types 存的是 JSON 数组字符串，需逐行解析后替换数组内的旧取值
      const rows = db.prepare('SELECT id, fault_types FROM workorders WHERE fault_types LIKE ?')
        .all(`%${item.value}%`);
      for (const row of rows) {
        const next = parseFaultTypes(row.fault_types).map((v) => (v === item.value ? value : v));
        db.prepare('UPDATE workorders SET fault_types = ? WHERE id = ?')
          .run(next.length ? JSON.stringify(next) : '', row.id);
      }
      updatedRecords += rows.length;
    }
    return { id, value, oldValue: item.value, updatedRecords };
  });
}

/** 删除字典项：已被业务数据引用时拒绝删除，且每类至少保留一个取值 */
function deleteDict(user, id) {
  requireRole(user, ['系统管理员']);
  const item = db.prepare('SELECT * FROM dicts WHERE id = ?').get(id);
  if (!item) notFound('字典项不存在');
  let used = 0;
  if (item.type === 'device_type') {
    used = db.prepare('SELECT COUNT(*) AS c FROM workorders WHERE device_type = ?').get(item.value).c;
  } else if (item.type === 'card_type') {
    used = db.prepare('SELECT COUNT(*) AS c FROM sim_cards WHERE card_type = ?').get(item.value).c;
  } else if (item.type === 'operating_status') {
    used = db.prepare('SELECT COUNT(*) AS c FROM workorders WHERE operating_status = ?').get(item.value).c;
  } else if (item.type === 'vehicle_type') {
    used = db.prepare('SELECT COUNT(*) AS c FROM workorders WHERE vehicle_type = ?').get(item.value).c;
  } else if (item.type === 'fault_type') {
    used = db.prepare('SELECT COUNT(*) AS c FROM workorders WHERE fault_types LIKE ?').get(`%${item.value}%`).c;
  }
  if (used) throw new ApiError(409, `「${item.value}」已被 ${used} 条记录使用，不能删除；可先改名或改用其他取值`);
  const count = db.prepare('SELECT COUNT(*) AS c FROM dicts WHERE type = ?').get(item.type).c;
  if (count <= 1) bad('该类型至少需保留一个取值');
  db.prepare('DELETE FROM dicts WHERE id = ?').run(id);
  return { id, deleted: true };
}

/** ---------------- 认证 ---------------- */

function login(req, res, body) {
  const phone = String(body.phone || '').trim();
  const password = String(body.password || '');
  if (!/^1\d{10}$/.test(phone)) bad('请输入正确的手机号');
  const record = loginFails.get(phone);
  if (record && record.until > Date.now()) {
    throw new ApiError(429, `密码连续错误 ${MAX_FAILS} 次，账号已锁定，请 ${Math.ceil((record.until - Date.now()) / 60000)} 分钟后重试`);
  }
  const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
  if (!user || !U.verifyPassword(password, user.password_hash)) {
    const fails = (record && record.until <= Date.now() ? 0 : (record ? record.count : 0)) + 1;
    loginFails.set(phone, { count: fails, until: fails >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : 0 });
    bad(`手机号或密码错误（剩余尝试 ${Math.max(0, MAX_FAILS - fails)} 次）`);
  }
  if (!user.active) forbidden('账号已停用，请联系管理员');
  loginFails.delete(phone);
  const token = U.newToken();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, user.id, U.now(), U.addMinutes(SESSION_MINUTES));
  U.ok(res, { token, user: publicUser(user) });
}

function logout(req, user) {
  const token = (req.headers.authorization || '').slice(7).trim();
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  return { ok: true };
}

function changePassword(user, body) {
  const oldPwd = String(body.oldPassword || '');
  const newPwd = String(body.newPassword || '');
  if (!U.verifyPassword(oldPwd, user.password_hash)) bad('原密码不正确');
  if (!/^.{6,32}$/.test(newPwd)) bad('新密码长度需为 6~32 位');
  if (newPwd === oldPwd) bad('新密码不能与原密码相同');
  db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?')
    .run(U.hashPassword(newPwd), user.id);
  return { changed: true };
}

/** ---------------- 路由分发 ---------------- */

async function handleApi(req, res, url) {
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = req.method.toUpperCase();
  const group = parts[0] || '';

  try {
    if (group === 'health' && method === 'GET') {
      db.prepare('SELECT 1 AS ok').get();
      return U.ok(res, { status: 'ok', service: '德行工单管理平台', time: U.now(), db: 'ok' });
    }

    if (group === 'auth' && parts[1] === 'login' && method === 'POST') {
      return login(req, res, await U.readBody(req));
    }

    const user = requireUser(req);

    if (group === 'auth') {
      if (parts[1] === 'me' && method === 'GET') return U.ok(res, { user: publicUser(user) });
      if (parts[1] === 'logout' && method === 'POST') return U.ok(res, logout(req, user));
      if (parts[1] === 'password' && method === 'POST') return U.ok(res, changePassword(user, await U.readBody(req)));
    }

    if (group === 'meta' && method === 'GET') return U.ok(res, getMeta(user));

    if (group === 'stats' && method === 'GET') return U.ok(res, getStats(user));

    if (group === 'workorder-logs' && method === 'GET') return U.ok(res, listWorkorderLogs(user, url));

    if (group === 'dicts') {
      if (method === 'GET' && !parts[1]) return U.ok(res, listDicts());
      if (method === 'POST' && !parts[1]) return U.ok(res, addDict(user, await U.readBody(req)));
      const dictId = Number(parts[1]);
      if (dictId && method === 'PATCH') return U.ok(res, updateDict(user, dictId, await U.readBody(req)));
      if (dictId && method === 'DELETE') return U.ok(res, deleteDict(user, dictId));
    }

    if (group === 'permissions' && method === 'GET' && !parts[1]) {
      return U.ok(res, listPermissionCatalog(user));
    }

    if (group === 'users') {
      if (parts[2] === 'permissions' && parts[1]) {
        if (method === 'GET') return U.ok(res, getUserPermissions(user, Number(parts[1])));
        if (method === 'PATCH' || method === 'PUT') {
          return U.ok(res, setUserPermissions(user, Number(parts[1]), await U.readBody(req)));
        }
      }
      if (method === 'GET' && !parts[1]) return U.ok(res, listUsers(user));
      if (method === 'POST' && !parts[1]) return U.ok(res, createUser(user, await U.readBody(req)));
      if (method === 'POST' && parts[2] === 'toggle') return U.ok(res, toggleUser(user, Number(parts[1]), await U.readBody(req)));
      if ((method === 'PATCH' || method === 'PUT') && parts[1]) {
        const currentToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        return U.ok(res, updateUser(user, Number(parts[1]), await U.readBody(req), currentToken));
      }
    }

    if (group === 'workorders' && parts[1] === 'accept' && method === 'POST') {
      return U.ok(res, acceptWorkorders(user, await U.readBody(req)));
    }

    if (group === 'vehicle-profiles') {
      if (method === 'GET' && parts[1] === 'lookup-by-iccid') {
        return U.ok(res, lookupVehicleByIccid(url.searchParams.get('iccid')));
      }
      if (method === 'GET' && parts[1] === 'lookup') {
        return U.ok(res, lookupProfile(url.searchParams.get('plateNo')));
      }
      if (method === 'GET' && parts[1] === 'export') return exportVehicleProfiles(user, res, url);
      if (method === 'GET' && !parts[1]) return U.ok(res, listVehicleProfiles(url));
      if (method === 'POST' && parts[1] === 'import') {
        return U.ok(res, importProfiles(user, await U.readBody(req)));
      }
      if (method === 'POST' && !parts[1]) return U.ok(res, saveProfile(user, null, await U.readBody(req)));
      const pid = Number(parts[1]);
      if (pid && method === 'PATCH') return U.ok(res, saveProfile(user, pid, await U.readBody(req)));
      if (pid && method === 'DELETE') return U.ok(res, deleteProfile(user, pid));
    }

    if (group === 'workorders') {
      if (parts[1] === 'export' && method === 'GET') return exportWorkorders(user, res, url);
      if (!parts[1] && method === 'GET') return U.ok(res, listWorkorders(user, url));
      if (!parts[1] && method === 'POST') return U.ok(res, createWorkorder(user, await U.readBody(req)));

      const id = Number(parts[1]);
      if (!id) notFound('工单不存在');
      const wo = getWorkorder(id);
      // 领取动作需走到条件 UPDATE 才能给出「已被他人领取」的准确 409；
      // 此处仅对待处理工单放宽可见性，不返回任何工单内容。
      const claimAttempt = parts[2] === 'claim' && method === 'POST';
      if (!canSeeWorkorder(user, wo) && !(claimAttempt && isEngineer(user) && wo.status === '待处理')) {
        forbidden('无权查看该工单');
      }
      const body = method === 'POST' || method === 'PATCH' || method === 'PUT' ? await U.readBody(req) : {};

      if (!parts[2] && method === 'GET') return U.ok(res, workorderDetail(wo, user));
      if (!parts[2] && method === 'PATCH') return U.ok(res, patchWorkorder(user, wo, body));
      if (method === 'DELETE' && parts[2] === 'photos' && parts[3]) {
        return U.ok(res, deletePhoto(user, wo, Number(parts[3])));
      }

      const action = parts[2];
      if (method === 'POST') {
        if (action === 'claim') return U.ok(res, claimWorkorder(user, wo));
        if (action === 'receive') return U.ok(res, receiveWorkorder(user, wo, body));
        if (action === 'close') return U.ok(res, closeWorkorder(user, wo, body));
        if (action === 'cancel') return U.ok(res, cancelWorkorder(user, wo, body));
        if (action === 'complete') return U.ok(res, completeWorkorder(user, wo, body));
        if (action === 'staff-finish') return U.ok(res, staffFinishWorkorder(user, wo, body));
        if (action === 'photos') return U.ok(res, addPhoto(user, wo, body));
        if (action === 'share') return U.ok(res, await shareWorkorder(user, wo));
        if (action === 'use-sim') return U.ok(res, useSimOnWorkorder(user, wo, body));
        if (action === 'release-sim') return U.ok(res, releaseSimFromWorkorder(user, wo));
      }
    }

    if (group === 'simcards') {
      if (parts[1] === 'export' && method === 'GET') return exportSimCards(user, res, url);
      if (parts[1] === 'mine' && method === 'GET') return U.ok(res, myAvailableSims(user));
      if (parts[1] === 'lookup-by-iccid' && method === 'GET') {
        return U.ok(res, lookupSimByIccid(url.searchParams.get('iccid')));
      }
      if (!parts[1] && method === 'GET') return U.ok(res, listSimCards(user, url));
      if (!parts[1] && method === 'POST') return U.ok(res, createSimCard(user, await U.readBody(req)));
      if (parts[1] === 'import' && method === 'POST') return U.ok(res, importSimCards(user, await U.readBody(req)));
      if (parts[1] === 'issue' && method === 'POST') return U.ok(res, issueSimCards(user, await U.readBody(req)));
      if (parts[1] === 'return' && method === 'POST') return U.ok(res, returnSimCards(user, await U.readBody(req)));
      if (parts[1] === 'confirm-return' && method === 'POST') return U.ok(res, confirmReturnSimCards(user, await U.readBody(req)));
      if (parts[1] === 'cancel' && method === 'POST') return U.ok(res, cancelSimCard(user, await U.readBody(req)));
      if (parts[1] === 'restore' && method === 'POST') return U.ok(res, restoreSimCard(user, await U.readBody(req)));
      if (parts[1] === 'delete' && method === 'POST') return U.ok(res, deleteSimCard(user, await U.readBody(req)));
    }

    throw new ApiError(404, `接口不存在：${method} ${url.pathname}`);
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500;
    if (status === 500) console.error('[api error]', err);
    return U.fail(res, status, err.message || '服务器内部错误', err.extra || {});
  }
}

module.exports = { handleApi };
