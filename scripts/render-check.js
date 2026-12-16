'use strict';

/**
 * 前端视图模板渲染自检（Node vm 沙箱，无需浏览器）
 * 运行：node scripts/render-check.js
 * 目的：在提交前捕获模板字符串中的未定义变量、缺失字段、占位值残留。
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = { console, Date, Math, Number, String, Object, Array, JSON, RegExp };
sandbox.window = sandbox; // 浏览器中 window.UI 即全局 UI，沙箱中需显式对齐
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views.js'), 'utf8'), sandbox);
const V = sandbox.window.Views;

const ts = new Date().toISOString();
const meta = {
  user: { id: 1, name: '张敏', role: '客服', phone: '13800138001' },
  dicts: {
    deviceType: ['定位终端', '车载视频终端'],
    cardType: ['小卡', '中卡', '大卡', '定向卡', '全网卡', '粤港澳卡'],
    operatingStatus: ['正常', '注销', '过户'],
    vehicleType: ['客运', '危运', '渣土车', '搅拌车', '普货'],
    faultType: ['主机故障', '显示屏故障', '录像通道故障', '流量卡故障', '硬盘故障', '司机卡故障', '盲区故障', '天线故障']
  },
  engineers: [{ id: 2, name: '李工', phone: '13800138002' }, { id: 3, name: '王工', phone: '13800138003' }],
  overview: { myPending: 1, myProcessing: 2, publicPool: 3, totalPending: 4, pendingReturn: 1, simInStock: 5 },
  categories: ['新装', '维护', '拆机', '移机'],
  cardSizes: ['大卡', '中卡', '小卡'],
  myPermissions: ['workorder.create', 'workorder.edit', 'workorder.cancel', 'workorder.accept', 'share',
    'sim.stock', 'sim.issued', 'sim.using', 'sim.used', 'sim.void', 'sim.issue', 'sim.return',
    'sim.cancel', 'sim.create', 'sim.import', 'sim.export', 'sim.restore', 'sim.delete',
    'profile.manage', 'stats.view', 'log.view'],
  simStatusPermissions: {
    '在库': 'sim.stock', '已领用': 'sim.issued', '使用中': 'sim.using',
    '已使用': 'sim.used', '已停用': 'sim.void'
  },
  mySims: []
};
const stats = {
  workorders: {
    total: 5, byStatus: { '待处理': 2, '已完成': 3 }, byCategory: { '新装': 3, '维护': 2 },
    done: 3, completionRate: 60, avgProcessHours: 4.2, pendingPool: 1
  },
  simCards: { total: 10, byStatus: { '在库': 5, '已领用': 3 }, pendingReturn: 1 },
  recent: [{
    code: 'WO-20261204-0001', enterprise: '测试企业', status: '已完成',
    assignee_name: '李工', completed_at: ts, closed_at: null
  }]
};
const state = {
  filters: {
    wo: { tab: '', keyword: '', customer: '', category: '', status: '', doneFrom: '', doneTo: '', assigneeId: '', page: 1, pageSize: 20 },
    sim: { tab: '', keyword: '', enterprise: '', plateNo: '', cardType: '', holderId: '', page: 1, pageSize: 20 },
    profile: { keyword: '', plateNo: '', page: 1, pageSize: 25 },
    logs: { code: '', action: '', actor: '', dateFrom: '', dateTo: '', page: 1, pageSize: 25 }
  }
};
const wo = {
  id: 1, code: 'WO-20261204-0001', order_date: '2026-12-04', category: '新装', assignee_id: 2,
  enterprise: '测试企业', plate_no: '粤BD12345', driver_name: '陈师傅', driver_phone: '13800138101',
  customer_contact: '陈经理', device_type: '定位终端', requirement: '安装调试', location: '深圳', remark: '',
  operating_status: '正常', vehicle_type: '客运', fault_types: '["主机故障"]',
  faultTypeList: ['主机故障'], customer_fault_desc: '客户反馈开机无画面',
  onsite_check_desc: '', used_parts: '', device_manufacturer: '海康威视',
  device_model: 'DS-MP7808', main_channels: '8 路', has_bsd: '否',
  screen_size: '7 寸', hdd_capacity: '500', storage_type: '机械',
  status: '已接收任务', feedback: '司机反馈测试', process_note: '', cancel_reason: null,
  sim_id: 8, received_at: ts, completed_at: null, closed_at: null, cancelled_at: null,
  created_by: 1, created_at: ts,
  assignee: { id: 2, name: '李工', phone: '13800138002' },
  creator: { id: 1, name: '张敏' },
  logs: [{ action: '创建工单', actor_name: '张敏', detail: '未指定工程师', created_at: ts }],
  photos: [{ id: 1, url: '/uploads/a.jpg', createdAt: ts }],
  sim: { id: 8, iccid: '89860012345678900008', card_type: '全网卡', status: '使用中' }
};
const woData = { list: [{ ...wo, assignee_name: '李工', sim_iccid: wo.sim.iccid }], total: 1, page: 1, pageSize: 20 };
const simData = {
  list: [{
    id: 8, iccid: '89860012345678900008', iccidMasked: '898600********0008',
    card_type: '全网卡', card_vendor: '深圳市迅捷通信有限公司', carrier: '移动',
    imei: '86100000000000001', status: '使用中',
    holder_id: 2, holder_name: '李工', issued_at: ts, purchase_date: '2026-12-03',
    batch_no: 'BATCH-001', workorder_code: wo.code, pending_return: 0,
    workorder_enterprise: '测试企业', workorder_plate: '粤BD12345',
    workorder_vehicle_type: '客运', workorder_device_type: '定位终端'
  }, {
    id: 9, iccid: '89860012345678900009', iccidMasked: '898600********0009',
    card_type: '定向卡', card_vendor: '', carrier: '联通', imei: '', status: '已停用',
    holder_id: null, holder_name: '', issued_at: null, purchase_date: '2026-12-05',
    batch_no: 'BATCH-002', workorder_code: '', pending_return: 0,
    workorder_enterprise: '', workorder_plate: '', cancelled_at: ts, cancel_reason: '卡故障',
    workorder_vehicle_type: '', workorder_device_type: ''
  }], total: 2, page: 1, pageSize: 20
};
const logData = {
  list: [{
    workorder_id: wo.id, workorder_code: wo.code, enterprise: '测试企业',
    plate_no: '粤BD12345', action: '分享到技术运维群', actor_name: '张敏',
    detail: '已生成分享文案', created_at: ts
  }], total: 1, page: 1, pageSize: 20
};
const users = [{
  id: 1, name: '张敏', phone: '13800138001', role: '客服',
  active: true, mustChange: true, created_at: ts
}];
const dicts = [
  { id: 1, type: 'device_type', value: '定位终端' },
  { id: 2, type: 'device_type', value: '车载视频终端' },
  { id: 3, type: 'card_type', value: '小流量卡' }
];

const adminMeta = { ...meta, user: { ...meta.user, role: '系统管理员' } };
const cases = [
  ['dashboard', () => V.dashboard(meta, stats)],
  ['workorders', () => V.workorders(state, woData, meta)],
  ['workorderNew', () => V.workorderNew(meta)],
  ['workorderDetail', () => V.workorderDetail(wo, meta)],
  ['simcards', () => V.simcards(state, simData, meta)],
  ['stats', () => V.stats(stats)],
  ['users（管理员视图）', () => V.users(users, dicts, adminMeta)],
  ['users（客服视图）', () => V.users(users, dicts, meta)],
  ['workorderDetail（司机信息留空）', () => V.workorderDetail({ ...wo, driver_name: '', driver_phone: '' }, meta)],
  // 模态框模板，签名与 app.js 中的真实调用保持一致
  ['modal:password', () => V.modals.password()],
  ['modal:simCreate', () => V.modals.simCreate(meta)],
  ['modal:simImport', () => V.modals.simImport()],
  ['modal:issue', () => V.modals.issue(meta, 2)],
  ['modal:cancelSim', () => V.modals.cancelSim(2)],
  ['modal:cancelWo', () => V.modals.cancelWo()],
  ['modal:noVisit', () => V.modals.noVisit()],
  ['modal:userCreate', () => V.modals.userCreate()],
  ['modal:userEdit', () => V.modals.userEdit(users[0])],
  ['modal:userEdit（手机号可编辑）', () => {
    const html = V.modals.userEdit(users[0]);
    if (!html.includes('name="phone"') || !html.includes('maxlength="11"')) {
      throw new Error('手机号输入字段缺失');
    }
    return html;
  }],
  ['modal:dictCreate', () => V.modals.dictCreate()],
  ['modal:dictEdit', () => V.modals.dictEdit({ id: 1, value: '定位终端' })],
  ['modal:editWo', () => V.modals.editWo(wo, meta)],
  ['operationLogs', () => V.operationLogs(state, logData, meta)],
  ['workorders（运营状况 / 车辆类型列）', () => {
    const html = V.workorders(state, woData, meta);
    if (!html.includes('运营 / 车辆') || !html.includes('客运')) throw new Error('运营状况 / 车辆类型列缺失');
    return html;
  }],
  ['workorderDetail（新增字段与照片删除）', () => {
    const html = V.workorderDetail(wo, meta);
    if (!html.includes('故障与运维信息') || !html.includes('delete-photo')) {
      throw new Error('新增区块或照片删除按钮缺失');
    }
    // 字段重排：运营状况 / 车辆类型在车牌后，设备配置字段在设备类别后
    const plateIdx = html.indexOf('车牌号码');
    const opIdx = html.indexOf('运营状况');
    const devIdx = html.indexOf('设备类别');
    const mfrIdx = html.indexOf('设备厂家');
    if (!(plateIdx < opIdx && opIdx < devIdx && devIdx < mfrIdx)) {
      throw new Error('详情页字段顺序不符合要求');
    }
    if (html.includes('客户故障描述')) throw new Error('客户故障描述字段未删除');
    return html;
  }],
  ['workorderDetail（验收信息展示）', () => {
    const html = V.workorderDetail({ ...wo, status: '已验收', accepted_at: ts, acceptor: '张敏' }, meta);
    if (!html.includes('已验收')) throw new Error('验收状态缺失');
    return html;
  }],
  ['vehicleProfiles（档案页）', () => {
    const profileData = { list: [{
      id: 1, plate_no: '粤BD12345', enterprise: '测试企业', operating_status: '正常',
      vehicle_type: '客运', device_type: '定位终端', device_manufacturer: '海康威视',
      device_model: 'DS-MP7808', main_channels: '8 路', has_bsd: '否',
      screen_size: '7 寸', hdd_capacity: '500', storage_type: '机械', updated_at: ts
    }], total: 1, page: 1, pageSize: 25 };
    const html = V.vehicleProfiles(state, profileData, adminMeta);
    for (const s of ['车牌号码', '批量导入', '新增档案', '编辑']) {
      if (!html.includes(s)) throw new Error(`档案页缺失：${s}`);
    }
    return html;
  }],
  ['permissionPanel（权限配置页）', () => {
    const catalog = {
      catalog: [{ key: 'workorder.create', label: '录入工单' }, { key: 'sim.manage', label: 'SIM 卡采购与管理' }],
      users: [{ id: 1, name: '张敏', phone: '13800138001', role: '客服', permissions: ['workorder.create'] }]
    };
    const html = V.permissionPanel(catalog, adminMeta);
    for (const s of ['权限项清单', '账号权限分配', '分配权限']) {
      if (!html.includes(s)) throw new Error(`权限页缺失：${s}`);
    }
    return html;
  }],
  ['modal:acceptWo（验收弹窗）', () => {
    const html = V.modals.acceptWo({ ids: [1, 2], defaultTime: ts.slice(0, 16), defaultAcceptor: '张敏' });
    if (!html.includes('name="accepted_at"') || !html.includes('name="acceptor"')) {
      throw new Error('验收字段缺失');
    }
    return html;
  }],
  ['modal:profileEdit（档案编辑弹窗）', () => {
    const html = V.modals.profileEdit(null, meta);
    if (!html.includes('name="plate_no"') || !html.includes('name="device_model"')) {
      throw new Error('档案字段缺失');
    }
    return html;
  }],
  ['modal:profileImport（档案导入弹窗）', () => V.modals.profileImport()],
  ['modal:permEdit（权限分配弹窗）', () => {
    const html = V.modals.permEdit(
      { id: 1, name: '张敏', role: '客服', permissions: ['workorder.create'] },
      { catalog: [{ key: 'workorder.create', label: '录入工单' }, { key: 'share', label: '分享到技术运维群' }] }
    );
    if (!html.includes('value="workorder.create"') || !html.includes('checked')) {
      throw new Error('权限勾选缺失');
    }
    return html;
  }],
  ['modal:editWo（派单方式与异地备注）', () => {
    const html = V.modals.editWo(wo, meta);
    if (!html.includes('name="assignee_target"') || !html.includes('name="remote_note"') || !html.includes('name="fault_other_remark"')) {
      throw new Error('编辑弹窗缺少派单方式相关字段');
    }
    if (html.includes('name="assignee_id"')) throw new Error('编辑弹窗仍保留旧的 assignee_id 字段');
    return html;
  }],
  ['simcards（企业 / 车牌 / 车辆 / 设备列）', () => {
    const html = V.simcards(state, simData, meta);
    for (const s of ['企业名称 / 车牌', '车辆类型 / 设备类型', '卡商全称']) {
      if (!html.includes(s)) throw new Error(`缺失列：${s}`);
    }
    return html;
  }],
  ['modal:editWo（新增业务字段）', () => {
    const html = V.modals.editWo(wo, meta);
    if (!html.includes('name="fault_types"') || !html.includes('name="operating_status"')) {
      throw new Error('编辑弹窗缺少新字段');
    }
    return html;
  }],
  ['modal:simCreate（卡商全称）', () => {
    const html = V.modals.simCreate(meta);
    if (!html.includes('name="card_vendor"')) throw new Error('卡商全称字段缺失');
    if (!html.includes('name="card_size"')) throw new Error('卡大小字段缺失');
    return html;
  }],
  ['modal:shareWo', () => V.modals.shareWo({
    text: '【德行工单 · 外地技术运维派单】\n工单编号：WO-20261204-0001',
    delivered: false, webhookConfigured: false, error: null
  })],
  ['users（五类字典）', () => {
    const html = V.users(users, dicts, adminMeta);
    for (const s of ['运营状况字典', '车辆类型字典', '设备故障类型字典']) {
      if (!html.includes(s)) throw new Error(`缺失字典区：${s}`);
    }
    return html;
  }],
  ['workorderNew（选项来自字典）', () => {
    const custom = { ...meta, dicts: { ...meta.dicts, vehicleType: ['自定义车型'] } };
    const html = V.workorderNew(custom);
    if (!html.includes('自定义车型') || html.includes('>渣土车<')) {
      throw new Error('车辆类型未从字典读取');
    }
    return html;
  }],
  ['modal:dictCreate（五类字典可选）', () => {
    const html = V.modals.dictCreate();
    for (const t of ['operating_status', 'vehicle_type', 'fault_type']) {
      if (!html.includes(`value="${t}"`)) throw new Error(`字典类型缺少：${t}`);
    }
    return html;
  }],
  ['modal:photoZoom', () => V.modals.photoZoom('/uploads/a.jpg')],
  // 本轮（2026-12-08）改动
  ['vehicleProfiles（备注列与导出按钮）', () => {
    const profileData = { list: [{
      id: 1, plate_no: '粤BD12345', enterprise: '测试企业', operating_status: '正常',
      vehicle_type: '客运', device_type: '定位终端', device_manufacturer: '海康威视',
      device_model: 'DS-MP7808', main_channels: '8 路', has_bsd: '否',
      screen_size: '7 寸', hdd_capacity: '500', storage_type: '机械',
      remark: '停东区停车场', updated_at: ts
    }], total: 1, page: 1, pageSize: 25 };
    const html = V.vehicleProfiles(state, profileData, adminMeta);
    for (const s of ['导出 CSV', '备注', '停东区停车场']) {
      if (!html.includes(s)) throw new Error(`档案页缺失：${s}`);
    }
    return html;
  }],
  ['modal:profileEdit（备注字段）', () => {
    const html = V.modals.profileEdit({ plate_no: '粤BD12345', remark: '测试备注' }, meta);
    if (!html.includes('name="remark"') || !html.includes('测试备注')) throw new Error('档案备注字段缺失');
    return html;
  }],
  ['modal:staffFinish（客服处理结束）', () => {
    const html = V.modals.staffFinish({ ...wo, assignee_kind: 'remote', remote_note: '佛山技术' });
    for (const s of ['name="onsite_check_desc"', 'name="used_parts"', '异地技术']) {
      if (!html.includes(s)) throw new Error(`处理结束弹窗缺失：${s}`);
    }
    return html;
  }],
  ['workorderDetail（客服处理结束按钮）', () => {
    const remoteWo = { ...wo, assignee_id: null, assignee_kind: 'remote', remote_note: '佛山技术', status: '待处理' };
    const html = V.workorderDetail(remoteWo, adminMeta);
    if (!html.includes('data-action="staff-finish"')) throw new Error('客服处理结束按钮缺失');
    return html;
  }],
  ['workorderDetail（接收表单隐藏检查/配件）', () => {
    const engMeta = { ...meta, user: { ...meta.user, id: 2, role: '安装工程师' } };
    const woEng = { ...wo, assignee_id: 2, assignee_kind: 'engineer', status: '待处理' };
    const html = V.workorderDetail(woEng, { ...engMeta, mySims: [] });
    const formIdx = html.indexOf('data-form="wo-feedback"');
    if (formIdx < 0) throw new Error('接收表单未渲染');
    const feedbackForm = html.slice(formIdx, formIdx + 1600);
    if (feedbackForm.includes('name="onsite_check_desc"') || feedbackForm.includes('name="used_parts"')) {
      throw new Error('接收表单仍显示现场检查/配件输入框');
    }
    return html;
  }],
  ['workorderDetail（完成表单含检查/配件必填）', () => {
    const engMeta = { ...meta, user: { ...meta.user, id: 2, role: '安装工程师' } };
    const woEng = { ...wo, assignee_id: 2, assignee_kind: 'engineer', status: '已接收任务' };
    const html = V.workorderDetail(woEng, { ...engMeta, mySims: [] });
    const idx = html.indexOf('data-form="wo-complete"');
    const completeForm = html.slice(idx, idx + 900);
    if (!completeForm.includes('name="onsite_check_desc"') || !completeForm.includes('name="used_parts"')) {
      throw new Error('完成表单缺少现场检查/配件输入框');
    }
    if (completeForm.includes('name="process_note"')) throw new Error('完成表单仍保留处理说明输入框');
    return html;
  }],
  ['simcards（细分权限按钮）', () => {
    const limited = { ...meta, myPermissions: ['workorder.create'] };
    const html = V.simcards(state, simData, limited);
    if (html.includes('data-action="sim-create"') || html.includes('data-action="sim-import"')) {
      throw new Error('无权限仍显示入库按钮');
    }
    return html;
  }],
  ['simcards（状态改名：已停用 + 恢复/删除按钮）', () => {
    const html = V.simcards(state, simData, meta);
    if (!html.includes('>已停用</button>')) throw new Error('状态标签页缺少「已停用」');
    if (!html.includes('data-action="sim-restore"')) throw new Error('缺少恢复启用批量按钮');
    if (!html.includes('data-action="sim-delete"')) throw new Error('缺少删除批量按钮');
    if (!html.includes('data-action="sim-restore-one"') || !html.includes('data-action="sim-delete-one"')) {
      throw new Error('缺少行级恢复/删除按钮');
    }
    if (html.includes('已注销')) throw new Error('仍残留「已注销」字样');
    return html;
  }],
  ['modal:cancelSim（停用登记文案）', () => {
    const html = V.modals.cancelSim(3);
    if (!html.includes('已停用') || !html.includes('停用原因') || html.includes('注销')) {
      throw new Error('停用弹窗文案未更新');
    }
    return html;
  }],
  ['workorderNew（安装日期 + 关联 SIM 卡号带出字段）', () => {
    const html = V.workorderNew(meta);
    if (!html.includes('name="install_date"')) throw new Error('缺少安装日期字段');
    if (!html.includes('name="sim_iccid_display"')) throw new Error('缺少关联 SIM 卡号展示字段');
    return html;
  }],
  ['vehicleProfiles（安装日期 / SIM 卡号列）', () => {
    const profileData = { list: [{
      id: 1, plate_no: '粤BD12345', enterprise: '测试企业', operating_status: '正常',
      vehicle_type: '客运', device_type: '定位终端', install_date: '2026-12-01', sim_iccid: '8986AB78900008',
      updated_at: ts
    }], total: 1, page: 1, pageSize: 25 };
    const html = V.vehicleProfiles(state, profileData, adminMeta);
    if (!html.includes('安装日期 / SIM 卡号')) throw new Error('缺少安装日期/SIM 卡号列');
    if (!html.includes('8986AB78900008')) throw new Error('未显示 SIM 卡号');
    return html;
  }],
  ['modal:profileEdit（安装日期 + SIM 卡号字段）', () => {
    const html = V.modals.profileEdit({ plate_no: '粤BD12345', install_date: '2026-12-01', sim_iccid: '8986AB78900008' }, meta);
    if (!html.includes('name="install_date"') || !html.includes('name="sim_iccid"')) {
      throw new Error('档案编辑缺少安装日期/SIM 卡号字段');
    }
    if (!html.includes('data-action="iccid-lookup"')) throw new Error('SIM 卡号缺少联动校验');
    return html;
  }],
  ['modal:simCreate（卡号允许字母提示）', () => {
    const html = V.modals.simCreate(meta);
    if (!html.includes('数字或字母') || !html.includes('可含字母')) throw new Error('卡号字母提示缺失');
    return html;
  }],
  ['workorders（每页显示行数选择器 20/50/100）', () => {
    const html = V.workorders(state, woData, meta);
    if (!html.includes('data-action="page-size"')) throw new Error('工单列表缺少行数选择器');
    for (const n of [20, 50, 100]) {
      if (!html.includes(`<option value="${n}"`)) throw new Error(`缺少 ${n} 选项`);
    }
    return html;
  }],
  ['simcards（每页显示行数选择器 20/50/100）', () => {
    const html = V.simcards(state, simData, meta);
    if (!html.includes('data-action="page-size"')) throw new Error('SIM 列表缺少行数选择器');
    for (const n of [20, 50, 100]) {
      if (!html.includes(`<option value="${n}"`)) throw new Error(`缺少 ${n} 选项`);
    }
    return html;
  }],
  ['workorderDetail（照片可拍照或从相册选择）', () => {
    const html = V.workorderDetail(wo, meta);
    const inputs = html.match(/<input[^>]*data-action="upload-photo"[^>]*>/g) || [];
    if (inputs.length !== 2) throw new Error(`应有拍照与相册两个入口，实际 ${inputs.length}`);
    if (!inputs.some((i) => i.includes('capture="environment"'))) throw new Error('缺少拍照入口');
    if (!inputs.some((i) => i.includes('multiple') && !i.includes('capture'))) throw new Error('缺少无 capture 的相册入口');
    if (!html.includes('可拍照或从相册选择')) throw new Error('缺少来源提示文案');
    return html;
  }],
  ['workorderDetail（工程师本人亦可拍照或从相册选择）', () => {
    const engMeta = { ...meta, user: { id: 2, name: '李工', role: '安装工程师' } };
    const html = V.workorderDetail(wo, engMeta);
    const inputs = html.match(/<input[^>]*data-action="upload-photo"[^>]*>/g) || [];
    if (inputs.length !== 2) throw new Error(`工程师应有双入口，实际 ${inputs.length}`);
    return html;
  }],
  ['modal:editWo（修改时可在弹窗内拍照或从相册选择）', () => {
    const html = V.modals.editWo(wo, meta);
    const inputs = html.match(/<input[^>]*data-action="upload-photo"[^>]*>/g) || [];
    if (inputs.length !== 2) throw new Error(`修改弹窗应有双入口，实际 ${inputs.length}`);
    if (!html.includes('id="modal-photo-strip"')) throw new Error('修改弹窗缺少照片区容器');
    return html;
  }]
];

let ok = 0;
let bad = 0;
console.log('\n=== 前端视图模板渲染自检 ===\n');
for (const [name, fn] of cases) {
  try {
    const out = fn();
    if (typeof out !== 'string' || out.length < 20) throw new Error('输出为空或过短');
    if (/undefined|\[object Object\]|NaN/.test(out)) throw new Error('输出包含未替换的占位值');
    console.log(`  PASS  ${name} (${out.length} chars)`);
    ok += 1;
  } catch (err) {
    console.log(`  FAIL  ${name}: ${err.message}`);
    bad += 1;
  }
}
console.log(`\n=== 结果：${ok} 通过 / ${bad} 失败 ===\n`);
process.exit(bad ? 1 : 0);
