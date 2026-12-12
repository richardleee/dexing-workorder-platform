'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const U = require('./util');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'dexing.db');
const DB_DIR = path.dirname(path.resolve(DB_PATH));
fs.mkdirSync(DB_DIR, { recursive: true });
fs.mkdirSync(path.join(DB_DIR, 'uploads'), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  value TEXT NOT NULL,
  UNIQUE(type, value)
);
CREATE TABLE IF NOT EXISTS workorders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  order_date TEXT NOT NULL,
  category TEXT NOT NULL,
  assignee_id INTEGER,
  enterprise TEXT NOT NULL,
  plate_no TEXT NOT NULL,
  driver_name TEXT NOT NULL DEFAULT '',
  driver_phone TEXT NOT NULL DEFAULT '',
  customer_contact TEXT,
  device_type TEXT NOT NULL,
  requirement TEXT NOT NULL,
  location TEXT,
  remark TEXT,
  operating_status TEXT NOT NULL DEFAULT '正常',
  vehicle_type TEXT NOT NULL DEFAULT '普货',
  fault_types TEXT NOT NULL DEFAULT '',
  customer_fault_desc TEXT NOT NULL DEFAULT '',
  onsite_check_desc TEXT NOT NULL DEFAULT '',
  used_parts TEXT NOT NULL DEFAULT '',
  device_manufacturer TEXT NOT NULL DEFAULT '',
  device_model TEXT NOT NULL DEFAULT '',
  main_channels TEXT NOT NULL DEFAULT '',
  has_bsd TEXT NOT NULL DEFAULT '否',
  screen_size TEXT NOT NULL DEFAULT '',
  hdd_capacity TEXT NOT NULL DEFAULT '',
  storage_type TEXT NOT NULL DEFAULT '',
  install_date TEXT NOT NULL DEFAULT '',
  fault_other_remark TEXT NOT NULL DEFAULT '',
  assignee_kind TEXT NOT NULL DEFAULT 'engineer',
  remote_note TEXT NOT NULL DEFAULT '',
  accepted_at TEXT,
  acceptor TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '待处理',
  feedback TEXT,
  process_note TEXT,
  cancel_reason TEXT,
  sim_id INTEGER,
  received_at TEXT,
  completed_at TEXT,
  closed_at TEXT,
  cancelled_at TEXT,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wo_status ON workorders(status);
CREATE INDEX IF NOT EXISTS idx_wo_assignee ON workorders(assignee_id);
CREATE INDEX IF NOT EXISTS idx_wo_date ON workorders(order_date);
CREATE TABLE IF NOT EXISTS workorder_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workorder_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_id INTEGER NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workorder_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  iccid TEXT NOT NULL UNIQUE,
  imei TEXT,
  card_type TEXT NOT NULL,
  card_vendor TEXT NOT NULL DEFAULT '',
  card_size TEXT NOT NULL DEFAULT '',
  carrier TEXT,
  purchase_date TEXT NOT NULL,
  batch_no TEXT,
  remark TEXT,
  status TEXT NOT NULL DEFAULT '在库',
  holder_id INTEGER,
  issued_at TEXT,
  issued_by INTEGER,
  used_at TEXT,
  workorder_id INTEGER,
  pending_return INTEGER NOT NULL DEFAULT 0,
  cancelled_at TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sim_status ON sim_cards(status);
CREATE INDEX IF NOT EXISTS idx_sim_holder ON sim_cards(holder_id);
CREATE TABLE IF NOT EXISTS sim_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sim_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_id INTEGER NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicle_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plate_no TEXT NOT NULL UNIQUE,
  enterprise TEXT NOT NULL DEFAULT '',
  operating_status TEXT NOT NULL DEFAULT '正常',
  vehicle_type TEXT NOT NULL DEFAULT '普货',
  device_type TEXT NOT NULL DEFAULT '',
  device_manufacturer TEXT NOT NULL DEFAULT '',
  device_model TEXT NOT NULL DEFAULT '',
  main_channels TEXT NOT NULL DEFAULT '',
  has_bsd TEXT NOT NULL DEFAULT '否',
  screen_size TEXT NOT NULL DEFAULT '',
  hdd_capacity TEXT NOT NULL DEFAULT '',
  storage_type TEXT NOT NULL DEFAULT '',
  install_date TEXT NOT NULL DEFAULT '',
  sim_iccid TEXT NOT NULL DEFAULT '',
  remark TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id INTEGER NOT NULL,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

// 卡类别口径（2026-12-08 修订）：全网卡 / 定向卡 / 粤港澳三地卡。
// 历史数据中的旧取值按 CARD_TYPE_MAP 迁移；卡大小（大/中/小卡）为独立维度，仍在 card_size 列。
const NEW_CARD_TYPES = ['全网卡', '定向卡', '粤港澳三地卡'];

// 新增的三类业务字典：运营状况、车辆类型、设备故障类型
const NEW_DICT_SETS = {
  operating_status: ['正常', '注销', '过户'],
  vehicle_type: ['客运', '危运', '渣土车', '搅拌车', '普货'],
  fault_type: [
    '主机故障', '显示屏故障', '录像通道故障', '流量卡故障',
    '硬盘故障', '司机卡故障', '盲区故障', '天线故障', '其他'
  ]
};

// 工单类别、派单方式、卡大小与可分配权限项
const WORKORDER_CATEGORIES = ['新装', '维护', '拆机', '移机'];
const ASSIGNEE_KINDS = ['public', 'engineer', 'self', 'remote'];
const CARD_SIZES = ['大卡', '中卡', '小卡'];
const PERMISSIONS = [
  { key: 'workorder.create', label: '录入工单' },
  { key: 'workorder.edit', label: '修改工单' },
  { key: 'workorder.cancel', label: '作废工单' },
  { key: 'workorder.accept', label: '验收工单' },
  { key: 'share', label: '分享到技术运维群' },
  { key: 'sim.stock', label: 'SIM 卡 · 在库' },
  { key: 'sim.issued', label: 'SIM 卡 · 已领用' },
  { key: 'sim.using', label: 'SIM 卡 · 使用中' },
  { key: 'sim.used', label: 'SIM 卡 · 已使用' },
  { key: 'sim.void', label: 'SIM 卡 · 已停用' },
  { key: 'sim.issue', label: 'SIM 卡 · 登记领用' },
  { key: 'sim.return', label: 'SIM 卡 · 确认回收' },
  { key: 'sim.cancel', label: 'SIM 卡 · 停用登记' },
  { key: 'sim.create', label: 'SIM 卡 · 单张入库' },
  { key: 'sim.import', label: 'SIM 卡 · 批量导入' },
  { key: 'sim.export', label: 'SIM 卡 · 导出' },
  { key: 'sim.restore', label: 'SIM 卡 · 恢复启用' },
  { key: 'sim.delete', label: 'SIM 卡 · 删除' },
  { key: 'profile.manage', label: '车辆设备档案维护' },
  { key: 'stats.view', label: '统计报表' },
  { key: 'log.view', label: '操作日志' },
  { key: 'user.manage', label: '人员与权限管理' },
  { key: 'dict.manage', label: '字典维护' }
];
// 旧卡类别 → 新三类的迁移映射（仅用于历史数据，不参与新录入校验）
const CARD_TYPE_MAP = {
  '小卡': '全网卡', '中卡': '全网卡', '大卡': '全网卡',
  '小流量卡': '定向卡', '两地大流量卡': '粤港澳三地卡', '粤港澳卡': '粤港澳三地卡',
  '其他': '全网卡', '全网卡': '全网卡', '定向卡': '定向卡'
};
// 卡状态 → 查看权限 key（2026-12-09 修订：已注销 → 已停用）
const SIM_STATUS_PERMISSION = {
  '在库': 'sim.stock', '已领用': 'sim.issued', '使用中': 'sim.using',
  '已使用': 'sim.used', '已停用': 'sim.void'
};

function columnExists(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

/** 兼容已在运行的数据卷：缺列才 ADD COLUMN，不重建表、不丢历史数据 */
function migrate() {
  const workorderColumns = [
    ['operating_status', "TEXT NOT NULL DEFAULT '正常'"],
    ['vehicle_type', "TEXT NOT NULL DEFAULT '普货'"],
    ['fault_types', "TEXT NOT NULL DEFAULT ''"],
    ['customer_fault_desc', "TEXT NOT NULL DEFAULT ''"],
    ['onsite_check_desc', "TEXT NOT NULL DEFAULT ''"],
    ['used_parts', "TEXT NOT NULL DEFAULT ''"],
    ['device_manufacturer', "TEXT NOT NULL DEFAULT ''"],
    ['device_model', "TEXT NOT NULL DEFAULT ''"],
    ['main_channels', "TEXT NOT NULL DEFAULT ''"],
    ['has_bsd', "TEXT NOT NULL DEFAULT '否'"],
    ['screen_size', "TEXT NOT NULL DEFAULT ''"],
    ['hdd_capacity', "TEXT NOT NULL DEFAULT ''"],
    ['storage_type', "TEXT NOT NULL DEFAULT ''"],
    ['fault_other_remark', "TEXT NOT NULL DEFAULT ''"],
    ['remote_note', "TEXT NOT NULL DEFAULT ''"],
    ['accepted_at', 'TEXT'],
    ['acceptor', "TEXT NOT NULL DEFAULT ''"]
  ];
  for (const [name, ddl] of workorderColumns) {
    if (!columnExists('workorders', name)) db.exec(`ALTER TABLE workorders ADD COLUMN ${name} ${ddl}`);
  }
  if (!columnExists('workorders', 'assignee_kind')) {
    db.exec("ALTER TABLE workorders ADD COLUMN assignee_kind TEXT NOT NULL DEFAULT 'engineer'");
    // 仅首次加列时按原 assignee_id 回填，避免每次启动覆盖 self / remote
    db.exec("UPDATE workorders SET assignee_kind = 'public' WHERE assignee_id IS NULL");
  }
  if (!columnExists('sim_cards', 'card_vendor')) {
    db.exec("ALTER TABLE sim_cards ADD COLUMN card_vendor TEXT NOT NULL DEFAULT ''");
  }
  if (!columnExists('sim_cards', 'card_size')) {
    db.exec("ALTER TABLE sim_cards ADD COLUMN card_size TEXT NOT NULL DEFAULT ''");
  }
  if (!columnExists('vehicle_profiles', 'remark')) {
    db.exec("ALTER TABLE vehicle_profiles ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
  }

  // 安装日期 + 车辆绑定 SIM 卡 ICCID（2026-12-12）
  // 工单侧只在 workorders 加 install_date；车辆档案侧同时加 install_date 与 sim_iccid。
  // 幂等：仅当列不存在时 ALTER，历史数据保持为空，不丢数据。
  if (!columnExists('workorders', 'install_date')) {
    db.exec("ALTER TABLE workorders ADD COLUMN install_date TEXT NOT NULL DEFAULT ''");
  }
  if (!columnExists('vehicle_profiles', 'install_date')) {
    db.exec("ALTER TABLE vehicle_profiles ADD COLUMN install_date TEXT NOT NULL DEFAULT ''");
  }
  if (!columnExists('vehicle_profiles', 'sim_iccid')) {
    db.exec("ALTER TABLE vehicle_profiles ADD COLUMN sim_iccid TEXT NOT NULL DEFAULT ''");
  }

  // 卡类别改为新三类：历史卡按映射迁移到新口径，字典只保留三类。
  for (const row of db.prepare("SELECT id, value FROM dicts WHERE type = 'card_type'").all()) {
    if (NEW_CARD_TYPES.includes(row.value)) continue;
    const target = CARD_TYPE_MAP[row.value] || '全网卡';
    const exists = db.prepare("SELECT id FROM dicts WHERE type = 'card_type' AND value = ?").get(target);
    db.prepare('UPDATE sim_cards SET card_type = ? WHERE card_type = ?').run(target, row.value);
    if (exists) db.prepare('DELETE FROM dicts WHERE id = ?').run(row.id);
    else db.prepare('UPDATE dicts SET value = ? WHERE id = ?').run(target, row.id);
  }
  // 清理卡类别非新三类的残留（幂等：仅在存在旧值时执行）
  const legacyCards = db.prepare(`SELECT id FROM sim_cards WHERE card_type NOT IN ('全网卡','定向卡','粤港澳三地卡')`).all();
  if (legacyCards.length) {
    db.prepare(`UPDATE sim_cards SET card_type = '全网卡' WHERE card_type NOT IN ('全网卡','定向卡','粤港澳三地卡')`).run();
  }
  for (const value of NEW_CARD_TYPES) {
    if (!db.prepare("SELECT id FROM dicts WHERE type = 'card_type' AND value = ?").get(value)) {
      insert('dicts', { type: 'card_type', value });
    }
  }
  // 字典只保留三类：删除多余的卡类别字典项（若有）
  db.prepare(`DELETE FROM dicts WHERE type = 'card_type' AND value NOT IN ('全网卡','定向卡','粤港澳三地卡')`).run();

  // SIM 状态口径调整（2026-12-09）：历史「已注销」统一改为「已停用」，语义不变。
  // 幂等：UPDATE 只会命中旧值，重复执行无副作用。
  db.exec("UPDATE sim_cards SET status = '已停用' WHERE status = '已注销'");

  // 卡类别口径调整后清理旧测试数据：一次性执行，解绑工单的 SIM 关联并清空 SIM 卡与日志。
  // 通过 meta 标记保证幂等，不重复执行；如需再次清理可删除该标记。
  if (!db.prepare("SELECT value FROM meta WHERE key = 'sim_test_data_cleared_20261208'").get()) {
    db.exec('UPDATE workorders SET sim_id = NULL WHERE sim_id IS NOT NULL');
    db.exec('DELETE FROM sim_logs');
    db.exec('DELETE FROM sim_cards');
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
      .run('sim_test_data_cleared_20261208', U.now());
  }
  for (const [type, values] of Object.entries(NEW_DICT_SETS)) {
    for (const value of values) {
      if (!db.prepare('SELECT id FROM dicts WHERE type = ? AND value = ?').get(type, value)) {
        insert('dicts', { type, value });
      }
    }
  }
}

function insert(table, obj) {
  const keys = Object.keys(obj);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return db.prepare(sql).run(...keys.map((k) => obj[k]));
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function seed() {
  const ts = U.now();
  const today = U.dateInCn();
  const yesterday = U.dateInCn(Date.now() - 86400000);

  const seedUsers = [
    { phone: '13800138001', name: '张敏', role: '客服' },
    { phone: '13800138002', name: '李工', role: '安装工程师' },
    { phone: '13800138003', name: '王工', role: '安装工程师' },
    { phone: '13800138004', name: '系统管理员', role: '系统管理员' }
  ];
  for (const u of seedUsers) {
    insert('users', {
      phone: u.phone, name: u.name, role: u.role,
      password_hash: U.hashPassword(U.defaultPassword(u.phone)),
      active: 1, must_change: 1, created_at: ts
    });
  }

  for (const value of ['定位终端', '车载视频终端', '驾驶辅助设备', '行驶记录仪', '其他']) {
    insert('dicts', { type: 'device_type', value });
  }
  // 卡类别字典由 migrate() 统一创建，避免新库初始化时重复插入
  for (const value of NEW_CARD_TYPES) {
    if (!db.prepare("SELECT id FROM dicts WHERE type = 'card_type' AND value = ?").get(value)) {
      insert('dicts', { type: 'card_type', value });
    }
  }

  const prefix = today.replace(/-/g, '');
  const yPrefix = yesterday.replace(/-/g, '');
  const orders = [
    {
      code: `WO-${prefix}-0001`, order_date: today, category: '新装', assignee_id: null, assignee_kind: 'public',
      enterprise: '深圳市德行物流有限公司', plate_no: '粤BD12345', driver_name: '陈师傅',
      driver_phone: '13800138101', customer_contact: '陈经理', device_type: '车载视频终端',
      requirement: '新车安装车载视频终端并完成调试', location: '深圳宝安停车场',
      operating_status: '正常', vehicle_type: '客运',
      fault_types: JSON.stringify(['主机故障']), customer_fault_desc: '客户反馈开机后无画面',
      device_manufacturer: '海康威视', device_model: 'DS-MP7808', main_channels: '8 路',
      has_bsd: '否', screen_size: '7 寸', hdd_capacity: '500', storage_type: '机械',
      status: '待处理', created_by: 1, created_at: ts
    },
    {
      code: `WO-${prefix}-0002`, order_date: today, category: '维护', assignee_id: 2,
      enterprise: '广州顺达运输有限公司', plate_no: '粤A88866', driver_name: '刘司机',
      driver_phone: '13800138102', customer_contact: '刘经理', device_type: '定位终端',
      requirement: '定位终端离线，需上门检查并更换', location: '广州白云物流园',
      operating_status: '正常', vehicle_type: '危运',
      fault_types: JSON.stringify(['流量卡故障']), customer_fault_desc: '平台显示设备离线 3 天',
      device_manufacturer: '北斗星通', device_model: 'BD-G06', main_channels: '1 路',
      has_bsd: '否', storage_type: 'SD 卡',
      status: '待处理', created_by: 1, created_at: ts
    },
    {
      code: `WO-${prefix}-0003`, order_date: today, category: '维护', assignee_id: 2,
      enterprise: '东莞宏运车队', plate_no: '粤S55678', driver_name: '赵师傅',
      driver_phone: '13800138103', customer_contact: '赵队长', device_type: '驾驶辅助设备',
      requirement: 'ADAS 设备报警频繁，需现场校准', location: '东莞寮步车场',
      operating_status: '正常', vehicle_type: '渣土车',
      fault_types: JSON.stringify(['盲区故障', '天线故障']), customer_fault_desc: '右侧盲区误报警频繁',
      device_manufacturer: 'emin', device_model: 'V8-BSD', main_channels: '4 路',
      has_bsd: '是', screen_size: '10 寸', hdd_capacity: '256', storage_type: '固态',
      status: '已接收任务', feedback: '司机反馈：设备偶发误报，周三上午在场',
      received_at: ts, created_by: 1, created_at: ts
    },
    {
      code: `WO-${yPrefix}-0001`, order_date: yesterday, category: '新装', assignee_id: 3,
      enterprise: '深圳市德行物流有限公司', plate_no: '粤BD12346', driver_name: '周师傅',
      driver_phone: '13800138104', customer_contact: '周经理', device_type: '行驶记录仪',
      requirement: '新购车辆安装行驶记录仪', location: '深圳龙岗 depot',
      operating_status: '正常', vehicle_type: '搅拌车',
      fault_types: JSON.stringify(['硬盘故障']), customer_fault_desc: '录像回放提示硬盘异常',
      device_manufacturer: '锐明技术', device_model: 'C6D', main_channels: '4 路',
      hdd_capacity: '1000', storage_type: '机械',
      status: '已完成', process_note: '已完成安装并联网测试，运行正常',
      received_at: ts, completed_at: ts, created_by: 1, created_at: ts
    },
    {
      code: `WO-${yPrefix}-0002`, order_date: yesterday, category: '维护', assignee_id: 3,
      enterprise: '佛山联运有限公司', plate_no: '粤E22334', driver_name: '吴司机',
      driver_phone: '13800138105', customer_contact: '吴主管', device_type: '定位终端',
      requirement: '定位不上线', location: null,
      operating_status: '过户', vehicle_type: '普货',
      fault_types: JSON.stringify(['显示屏故障']), customer_fault_desc: '显示屏黑屏无显示',
      screen_size: '7 寸',
      status: '已关闭', process_note: '电话指导司机重启设备后恢复，无需上门',
      closed_at: ts, created_by: 1, created_at: ts
    }
  ];
  for (const o of orders) insert('workorders', o);

  // 车辆设备档案演示数据：录入同车牌工单时自动带出
  const profiles = [
    {
      plate_no: '粤BD12345', enterprise: '深圳市德行物流有限公司',
      operating_status: '正常', vehicle_type: '客运', device_type: '车载视频终端',
      device_manufacturer: '海康威视', device_model: 'DS-MP7808', main_channels: '8 路',
      has_bsd: '否', screen_size: '7 寸', hdd_capacity: '500', storage_type: '机械',
      created_at: ts, updated_at: ts
    },
    {
      plate_no: '粤A88866', enterprise: '广州顺达运输有限公司',
      operating_status: '正常', vehicle_type: '危运', device_type: '定位终端',
      device_manufacturer: '北斗星通', device_model: 'BD-G06', main_channels: '1 路',
      has_bsd: '否', storage_type: 'SD 卡',
      created_at: ts, updated_at: ts
    },
    {
      plate_no: '粤S55678', enterprise: '东莞宏运车队',
      operating_status: '正常', vehicle_type: '渣土车', device_type: '驾驶辅助设备',
      device_manufacturer: 'emin', device_model: 'V8-BSD', main_channels: '4 路',
      has_bsd: '是', screen_size: '10 寸', hdd_capacity: '256', storage_type: '固态',
      created_at: ts, updated_at: ts
    }
  ];
  for (const p of profiles) insert('vehicle_profiles', p);

  insert('workorder_logs', { workorder_id: 1, action: '创建工单', actor_id: 1, detail: '未指定工程师，进入公共待处理池', created_at: ts });
  insert('workorder_logs', { workorder_id: 2, action: '创建工单', actor_id: 1, detail: '指定工程师：李工', created_at: ts });
  insert('workorder_logs', { workorder_id: 3, action: '创建工单', actor_id: 1, detail: '指定工程师：李工', created_at: ts });
  insert('workorder_logs', { workorder_id: 3, action: '接收工单', actor_id: 2, detail: '已与司机沟通，确认上门', created_at: ts });
  insert('workorder_logs', { workorder_id: 4, action: '完成工单', actor_id: 3, detail: '安装调试完成', created_at: ts });
  insert('workorder_logs', { workorder_id: 5, action: '不需要上门', actor_id: 3, detail: '远程指导解决', created_at: ts });

  // 卡类别口径调整后不再生成旧演示卡；SIM 卡数据由客服在页面按需采购入库。
  console.log('[db] 已写入演示种子数据（SIM 卡测试数据已清空）');
}

tx(migrate);
if (db.prepare('SELECT COUNT(*) AS c FROM users').get().c === 0) {
  tx(seed);
}

module.exports = {
  db, DB_DIR, tx, insert, NEW_CARD_TYPES, NEW_DICT_SETS,
  WORKORDER_CATEGORIES, ASSIGNEE_KINDS, CARD_SIZES, PERMISSIONS, SIM_STATUS_PERMISSION
};
