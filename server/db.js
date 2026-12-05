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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id INTEGER NOT NULL,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);
`);

// 卡类别新口径：用户指定六类。历史演示数据中的旧取值按下表迁移；
// 映射规则只影响既有演示数据，如需按真实业务调整可在此处修改。
const NEW_CARD_TYPES = ['小卡', '中卡', '大卡', '定向卡', '全网卡', '粤港澳卡'];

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
  { key: 'sim.manage', label: 'SIM 卡采购与管理' },
  { key: 'sim.issue', label: 'SIM 卡领用登记' },
  { key: 'profile.manage', label: '车辆设备档案维护' },
  { key: 'stats.view', label: '统计报表' },
  { key: 'log.view', label: '操作日志' },
  { key: 'user.manage', label: '人员与权限管理' },
  { key: 'dict.manage', label: '字典维护' }
];
const CARD_TYPE_MAP = {
  '小流量卡': '小卡',
  '两地大流量卡': '大卡',
  '其他': '中卡',
  '全网卡': '全网卡',
  '定向卡': '定向卡'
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

  for (const row of db.prepare("SELECT id, value FROM dicts WHERE type = 'card_type'").all()) {
    if (NEW_CARD_TYPES.includes(row.value)) continue;
    const target = CARD_TYPE_MAP[row.value] || '中卡';
    const exists = db.prepare("SELECT id FROM dicts WHERE type = 'card_type' AND value = ?").get(target);
    db.prepare('UPDATE sim_cards SET card_type = ? WHERE card_type = ?').run(target, row.value);
    if (exists) db.prepare('DELETE FROM dicts WHERE id = ?').run(row.id);
    else db.prepare('UPDATE dicts SET value = ? WHERE id = ?').run(target, row.id);
  }
  for (const value of NEW_CARD_TYPES) {
    if (!db.prepare("SELECT id FROM dicts WHERE type = 'card_type' AND value = ?").get(value)) {
      insert('dicts', { type: 'card_type', value });
    }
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
      received_at: ts, sim_id: 8, created_by: 1, created_at: ts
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
      received_at: ts, completed_at: ts, sim_id: 9, created_by: 1, created_at: ts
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
  insert('workorder_logs', { workorder_id: 3, action: '使用 SIM 卡', actor_id: 2, detail: 'ICCID 后 4 位 0008', created_at: ts });
  insert('workorder_logs', { workorder_id: 4, action: '完成工单', actor_id: 3, detail: '安装调试完成', created_at: ts });
  insert('workorder_logs', { workorder_id: 5, action: '不需要上门', actor_id: 3, detail: '远程指导解决', created_at: ts });

  for (let i = 1; i <= 10; i += 1) {
    const iccid = `898600123456789${String(i).padStart(4, '0')}`;
    const card = {
      iccid,
      imei: i <= 4 ? `86${String(10000000000000 + i)}` : null,
      card_type: NEW_CARD_TYPES[(i - 1) % NEW_CARD_TYPES.length],
      card_vendor: i % 2 ? '深圳市迅捷通信有限公司' : '广州恒信物联科技有限公司',
      card_size: CARD_SIZES[(i - 1) % CARD_SIZES.length],
      carrier: ['移动', '联通', '电信'][i % 3],
      purchase_date: yesterday,
      batch_no: 'BATCH-2026-001',
      status: '在库',
      created_at: ts
    };
    if (i === 6 || i === 7) Object.assign(card, { status: '已领用', holder_id: 2, issued_at: ts, issued_by: 1 });
    if (i === 8) Object.assign(card, { status: '使用中', holder_id: 2, issued_at: ts, issued_by: 1, used_at: ts, workorder_id: 3 });
    if (i === 9) Object.assign(card, { status: '已使用', holder_id: 3, issued_at: ts, issued_by: 1, used_at: ts, workorder_id: 4 });
    if (i === 10) Object.assign(card, { status: '已注销', cancelled_at: ts, cancel_reason: '卡损坏，运营商已回收' });
    insert('sim_cards', card);
  }
  insert('sim_logs', { sim_id: 8, action: '领用登记', actor_id: 1, detail: '领用给李工', created_at: ts });
  insert('sim_logs', { sim_id: 8, action: '工单使用', actor_id: 2, detail: '关联工单 WO-' + prefix + '-0003', created_at: ts });

  console.log('[db] 已写入演示种子数据');
}

tx(migrate);
if (db.prepare('SELECT COUNT(*) AS c FROM users').get().c === 0) {
  tx(seed);
}

module.exports = {
  db, DB_DIR, tx, insert, NEW_CARD_TYPES, NEW_DICT_SETS,
  WORKORDER_CATEGORIES, ASSIGNEE_KINDS, CARD_SIZES, PERMISSIONS
};
