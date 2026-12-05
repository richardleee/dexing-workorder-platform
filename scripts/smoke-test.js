'use strict';

/**
 * 端到端冒烟测试：覆盖 PRD V1.2 关键业务规则
 * 运行：node scripts/smoke-test.js（需先启动服务，默认 http://127.0.0.1:8080）
 */

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8088';
let passed = 0;
let failed = 0;

function assert(condition, name, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name} ${extra}`);
  }
}

async function call(method, path, body, token) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api/${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}

async function login(phone) {
  const r = await call('POST', 'auth/login', { phone, password: phone.slice(-6) });
  assert(r.status === 200 && r.data.ok, `登录 ${phone}`, JSON.stringify(r.data));
  return r.data.data ? r.data.data.token : null;
}

/**
 * 取一张在库卡；若演示库里的在库卡已被前几轮测试耗尽，则现建一张测试专用卡。
 * 保证冒烟测试可反复运行（幂等），不依赖数据库是全新状态。
 */
async function ensureStockCard(token) {
  const stock = await call('GET', 'simcards?status=在库&pageSize=1', undefined, token);
  const existing = stock.data.data && stock.data.data.list[0];
  if (existing) return existing;
  const iccid = `898600${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 9)}`;
  const created = await call('POST', 'simcards', {
    iccid, card_type: '全网卡', purchase_date: new Date().toISOString().slice(0, 10),
    batch_no: 'SMOKE-TEST'
  }, token);
  if (created.status !== 200 || !created.data.data) {
    throw new Error(`补充测试用 SIM 卡失败：${JSON.stringify(created.data)}`);
  }
  return { id: created.data.data.id, iccid };
}

const TAG = String(Date.now()).slice(-6);
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

(async () => {
  console.log(`\n=== 德行工单管理平台 冒烟测试 @ ${BASE} ===\n`);

  // 1. 健康检查与静态页
  const health = await call('GET', 'health');
  assert(health.status === 200 && health.data.data.db === 'ok', '健康检查 /api/health');
  const html = await fetch(`${BASE}/`).then((r) => r.text());
  assert(html.includes('德行工单管理平台'), '首页静态资源可访问');

  // 2. 三类角色登录
  const cs = await login('13800138001');
  const eng1 = await login('13800138002');
  const eng2 = await login('13800138003');
  const admin = await login('13800138004');
  if (!cs || !eng1 || !eng2 || !admin) throw new Error('登录失败，终止测试');

  // 3. 元数据与字典
  const meta = await call('GET', 'meta', undefined, cs);
  assert(meta.data.data.dicts.deviceType.length >= 1 && meta.data.data.engineers.length >= 2, '元数据 / 字典 / 工程师列表');

  // 4. 创建工单（不指定工程师 → 公共池），同时验证新增业务字段
  const enterpriseName = `冒烟测试企业${TAG}`;
  const woPayload = {
    category: '新装', enterprise: enterpriseName, plate_no: `粤TEST${TAG}`,
    driver_name: '测试司机', driver_phone: '13800138999', customer_contact: '测试客户',
    device_type: '定位终端', requirement: '自动化冒烟测试：验证公共池派单与状态流转',
    location: '深圳测试场',
    operating_status: '正常', vehicle_type: '渣土车',
    fault_types: ['主机故障', '盲区故障'],
    customer_fault_desc: '冒烟测试：客户反馈开机无画面',
    onsite_check_desc: '冒烟测试：现场检查记录',
    used_parts: '主机 x1',
    device_manufacturer: '测试厂家', device_model: 'T-100', main_channels: '8 路',
    has_bsd: '是', screen_size: '10 寸', hdd_capacity: '500', storage_type: '固态'
  };
  const created = await call('POST', 'workorders', woPayload, cs);
  assert(created.status === 200 && /^WO-\d{8}-\d{4}$/.test(created.data.data.code),
    '创建工单并自动生成编号', JSON.stringify(created.data));
  const woId = created.data.data.id;
  const woNewDetail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(woNewDetail.data.data.vehicle_type === '渣土车'
    && woNewDetail.data.data.faultTypeList.length === 2
    && woNewDetail.data.data.device_manufacturer === '测试厂家'
    && woNewDetail.data.data.storage_type === '固态',
  '新增车辆 / 故障 / 设备字段写入并回显', JSON.stringify(woNewDetail.data.data));
  const badVehicle = await call('POST', 'workorders', { ...woPayload, enterprise: `非法车辆${TAG}`, vehicle_type: '飞船' }, cs);
  assert(badVehicle.status === 400, '非法车辆类型被服务端拒绝');

  // 4b. 司机姓名与联系方式为选填
  const noDriver = await call('POST', 'workorders', {
    category: '维护', enterprise: `无司机信息工单${TAG}`, plate_no: '粤TESTNO1',
    device_type: '定位终端', requirement: '验证司机字段选填', customer_contact: '测试客户'
  }, cs);
  assert(noDriver.status === 200, '司机姓名 / 联系方式留空仍可创建工单', JSON.stringify(noDriver.data));
  const noDriverId = noDriver.data.data ? noDriver.data.data.id : null;
  if (noDriverId) {
    const d0 = await call('GET', `workorders/${noDriverId}`, undefined, cs);
    assert(d0.data.data.driver_name === '' && d0.data.data.driver_phone === '', '选填字段以空串入库且详情可正常展示');
    const p1 = await call('PATCH', `workorders/${noDriverId}`, { driver_name: '临时司机', driver_phone: '13800138888' }, cs);
    const p2 = await call('PATCH', `workorders/${noDriverId}`, { driver_name: '', driver_phone: '' }, cs);
    const d1 = await call('GET', `workorders/${noDriverId}`, undefined, cs);
    assert(p1.status === 200 && p2.status === 200 && d1.data.data.driver_name === '',
      '修改工单可填写并再次清空司机字段');
    const patchExtra = await call('PATCH', `workorders/${noDriverId}`, {
      operating_status: '过户', vehicle_type: '危运', fault_types: ['天线故障'],
      has_bsd: '是', hdd_capacity: '1000', used_parts: '天线 x1'
    }, cs);
    const afterExtra = await call('GET', `workorders/${noDriverId}`, undefined, cs);
    assert(patchExtra.status === 200 && afterExtra.data.data.operating_status === '过户'
      && afterExtra.data.data.faultTypeList[0] === '天线故障', '新增字段可通过编辑更新并回显');
    const badFault = await call('PATCH', `workorders/${noDriverId}`, { fault_types: ['不存在的故障'] }, cs);
    assert(badFault.status === 400, '非法设备故障类型被拒绝');
  }

  // 5. 公共池可见性
  const pool = await call('GET', 'workorders?view=public', undefined, eng1);
  assert(pool.data.data.list.some((w) => w.id === woId), '公共待处理池对工程师可见');

  // 6. 并发领取：先到先得（TC-13）
  const [c1, c2] = await Promise.all([
    call('POST', `workorders/${woId}/claim`, {}, eng1),
    call('POST', `workorders/${woId}/claim`, {}, eng2)
  ]);
  const successCount = [c1, c2].filter((r) => r.status === 200).length;
  assert(successCount === 1 && [c1, c2].some((r) => r.status === 409),
    '两人同时领取仅一人成功（先到先得 / 服务端加锁）', `status=${c1.status},${c2.status}`);
  const winner = c1.status === 200 ? eng1 : eng2;

  // 7. 接收工单（需要上门）
  const received = await call('POST', `workorders/${woId}/receive`, { feedback: '已联系司机，确认需要上门安装' }, winner);
  assert(received.status === 200 && received.data.data.status === '已接收任务', '接收工单并写入司机反馈');

  // 8. 客服领用一张在库 SIM 卡给中标工程师
  const card = await ensureStockCard(cs);
  const holderId = c1.status === 200 ? 2 : 3;
  const issued = await call('POST', 'simcards/issue', { ids: [card.id], holderId }, cs);
  assert(issued.status === 200 && issued.data.data.count === 1, 'SIM 卡领用登记');

  // 9. ICCID 后 4 位匹配使用
  const used = await call('POST', `workorders/${woId}/use-sim`, { last4: String(card.iccid).slice(-4) }, winner);
  assert(used.status === 200, 'ICCID 后 4 位匹配并绑定工单', JSON.stringify(used.data));

  // 10. 上传现场照片
  const photo = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, winner);
  assert(photo.status === 200 && photo.data.data.url.startsWith('/uploads/'), '现场照片上传落盘');
  const photoRes = await fetch(`${BASE}${photo.data.data.url}`);
  assert(photoRes.status === 200, '上传照片可通过 /uploads 访问');
  const photo2 = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, winner);
  assert(photo2.status === 200, '可继续上传第二张现场照片');
  const deleted = await call('DELETE', `workorders/${woId}/photos/${photo.data.data.id}`, undefined, winner);
  assert(deleted.status === 200 && deleted.data.data.remaining === 1, '误传照片可删除并更新剩余张数');
  const gone = await fetch(`${BASE}${photo.data.data.url}`);
  assert(gone.status === 404, '已删除照片文件不可再访问');

  // 11. 完成工单 → SIM 自动置为已使用
  const completed = await call('POST', `workorders/${woId}/complete`, { process_note: '安装调试完成' }, winner);
  assert(completed.status === 200 && completed.data.data.status === '已完成', '完成工单');
  const detail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(detail.data.data.sim && detail.data.data.sim.status === '已使用', '工单终结后 SIM 卡联动为「已使用」');
  assert(detail.data.data.logs.length >= 4 && detail.data.data.photos.length === 1, '操作时间轴与照片记录完整');

  // 11b. 分享到技术运维群 + 操作日志
  const share = await call('POST', `workorders/${woId}/share`, {}, cs);
  assert(share.status === 200 && share.data.data.text.includes(created.data.data.code)
    && share.data.data.text.includes('渣土车') && typeof share.data.data.delivered === 'boolean',
  '客服可生成技术运维群派单文案', JSON.stringify(share.data));
  const engShare = await call('POST', `workorders/${woId}/share`, {}, eng1);
  assert(engShare.status === 403, '工程师无权分享工单到运维群');
  const opLogs = await call('GET', `workorder-logs?code=${created.data.data.code}`, undefined, cs);
  assert(opLogs.status === 200 && ['删除现场照片', '分享到技术运维群'].every((a) =>
    opLogs.data.data.list.some((l) => l.action === a)), '操作日志记录照片删除与群分享');
  const logsByAction = await call('GET', `workorder-logs?action=${encodeURIComponent('分享')}`, undefined, cs);
  assert(logsByAction.data.data.list.some((l) => l.workorder_id === woId), '操作日志可按操作类型检索');

  // 12. 不需要上门 → 已关闭
  const wo2 = await call('POST', 'workorders', {
    category: '维护', enterprise: `冒烟测试企业B${TAG}`, plate_no: '粤TEST002',
    driver_name: '司机B', driver_phone: '13800138998', customer_contact: '客户B',
    device_type: '定位终端', requirement: '远程指导类工单', assignee_id: 2
  }, cs);
  const closed = await call('POST', `workorders/${wo2.data.data.id}/close`, { process_note: '电话指导重启后恢复' }, eng1);
  assert(closed.status === 200 && closed.data.data.status === '已关闭', '不需要上门直接结束工单');

  // 13. 作废工单 → SIM 回退为已领用
  const wo3 = await call('POST', 'workorders', {
    category: '新装', enterprise: `冒烟测试企业C${TAG}`, plate_no: '粤TEST003',
    driver_name: '司机C', driver_phone: '13800138997', device_type: '车载视频终端',
    requirement: '验证作废回退', assignee_id: 2
  }, cs);
  await call('POST', `workorders/${wo3.data.data.id}/receive`, { feedback: '测试' }, eng1);
  const card2 = await ensureStockCard(cs);
  await call('POST', 'simcards/issue', { ids: [card2.id], holderId: 2 }, cs);
  await call('POST', `workorders/${wo3.data.data.id}/use-sim`, { iccid: card2.iccid }, eng1);
  await call('POST', `workorders/${wo3.data.data.id}/cancel`, { reason: '冒烟测试作废' }, cs);
  const card2After = await call('GET', `simcards?keyword=${card2.iccid}`, undefined, cs);
  assert(card2After.data.data.list[0] && card2After.data.data.list[0].status === '已领用',
    '工单作废后 SIM 卡回退为「已领用」');

  // 14. 停用工程师 → 待处理工单自动退回公共池（TC-14）
  const wo4 = await call('POST', 'workorders', {
    category: '维护', enterprise: `冒烟测试企业D${TAG}`, plate_no: '粤TEST004',
    driver_name: '司机D', driver_phone: '13800138996', device_type: '定位终端',
    requirement: '验证停用退回', assignee_id: 3
  }, cs);
  const toggled = await call('POST', 'users/3/toggle', { active: false }, admin);
  assert(toggled.status === 200 && toggled.data.data.returnedWorkorders >= 1,
    '停用工程师时名下待处理工单退回公共池', JSON.stringify(toggled.data));
  const wo4After = await call('GET', `workorders/${wo4.data.data.id}`, undefined, cs);
  assert(wo4After.data.data.assignee_id === null, '退回后工单变为未指派（公共池）');
  await call('POST', 'users/3/toggle', { active: true }, admin); // 还原演示数据

  // 15. 统计、筛选与 CSV 导出
  const stats = await call('GET', 'stats', undefined, cs);
  assert(stats.status === 200 && stats.data.data.workorders.total > 0, '统计报表接口');
  const filtered = await call('GET', `workorders?customer=测试客户&doneFrom=${new Date().toISOString().slice(0, 10)}`, undefined, cs);
  assert(filtered.status === 200 && filtered.data.data.list.some((w) => w.id === woId), '按客户姓名 + 完成日期检索');
  const csv = await fetch(`${BASE}/api/workorders/export`, { headers: { Authorization: `Bearer ${cs}` } });
  const csvText = await csv.text();
  assert(csv.status === 200 && csvText.includes('工单编号') && csvText.includes(created.data.data.code), '工单 CSV 导出含表头与数据');
  assert(csvText.includes('运营状况') && csvText.includes('车辆类型') && csvText.includes('设备故障类型'), '工单 CSV 含新增业务字段');

  // 15b. SIM 卡新列、检索、卡商与新卡类别
  const metaCard = await call('GET', 'meta', undefined, cs);
  const requiredCardTypes = ['小卡', '中卡', '大卡', '定向卡', '全网卡', '粤港澳卡'];
  assert(requiredCardTypes.every((t) => metaCard.data.data.dicts.cardType.includes(t)), '卡类别字典为新六类');
  const vendorIccid = `898600${String(Date.now()).slice(-9)}7`;
  const vendorCard = await call('POST', 'simcards', {
    iccid: vendorIccid, card_type: '粤港澳卡', card_vendor: '冒烟测试卡商有限公司',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, cs);
  assert(vendorCard.status === 200, '单张入库支持卡商全称与新卡类别');
  const vendorList = await call('GET', `simcards?keyword=${vendorIccid}`, undefined, cs);
  assert(vendorList.data.data.list[0] && vendorList.data.data.list[0].card_vendor === '冒烟测试卡商有限公司',
    'SIM 卡列表显示卡商全称');
  const simByEnterprise = await call('GET', `simcards?enterprise=${encodeURIComponent(enterpriseName)}`, undefined, cs);
  const bound = simByEnterprise.data.data.list.find((c) => c.id === card.id);
  assert(bound && bound.workorder_plate === `粤TEST${TAG}` && bound.workorder_vehicle_type === '渣土车'
    && bound.workorder_device_type === '定位终端', 'SIM 卡列表显示关联工单的企业 / 车牌 / 车辆 / 设备类型');
  const simByKeyword = await call('GET', `simcards?keyword=${encodeURIComponent(enterpriseName)}`, undefined, cs);
  assert(simByKeyword.data.data.list.some((c) => c.id === card.id), '关键词支持按企业名称检索 SIM 卡');
  const simByPlate = await call('GET', `simcards?plateNo=${encodeURIComponent(`粤TEST${TAG}`)}`, undefined, cs);
  assert(simByPlate.data.data.list.some((c) => c.id === card.id), '可按车牌检索 SIM 卡');
  const simCsv = await fetch(`${BASE}/api/simcards/export`, { headers: { Authorization: `Bearer ${cs}` } });
  const simCsvText = await simCsv.text();
  assert(simCsv.status === 200 && ['卡商全称', '企业名称', '车牌', '车辆类型', '设备类型'].every((h) => simCsvText.includes(h)),
    'SIM 卡 CSV 导出含新增列');

  // 16. 权限隔离
  const forbidden = await call('POST', 'workorders', { category: '新装' }, eng1);
  assert(forbidden.status === 403, '工程师无权创建工单');
  const noToken = await call('GET', 'workorders');
  assert(noToken.status === 401, '未登录访问业务接口返回 401');

  // 17. 字典维护：查询、新增、改名同步历史数据、删除保护
  const dicts = await call('GET', 'dicts', undefined, admin);
  assert(dicts.status === 200 && dicts.data.data.length > 0 && dicts.data.data[0].id,
    '字典台账可查询（带 id）');
  const newDict = await call('POST', 'dicts', { type: 'device_type', value: `测试类别${TAG}` }, admin);
  assert(newDict.status === 200, '新增字典项');
  const dictId = newDict.data.data && newDict.data.data.id;
  if (dictId) {
    const renamed = await call('PATCH', `dicts/${dictId}`, { value: `改名类别${TAG}` }, admin);
    assert(renamed.status === 200 && renamed.data.data.value === `改名类别${TAG}`, '修改字典取值');
    const metaAfter = await call('GET', 'meta', undefined, cs);
    assert(metaAfter.data.data.dicts.deviceType.includes(`改名类别${TAG}`), '改名后下拉选项同步更新');
    const delOk = await call('DELETE', `dicts/${dictId}`, undefined, admin);
    assert(delOk.status === 200, '删除未被引用的字典项');
  }
  const usedDict = (dicts.data.data || []).find((d) => d.type === 'device_type' && d.value === '定位终端');
  if (usedDict) {
    const delUsed = await call('DELETE', `dicts/${usedDict.id}`, undefined, admin);
    assert(delUsed.status === 409, '已被引用的字典项拒绝删除');
    const tmpValue = `定位终端改${TAG}`;
    const renameUsed = await call('PATCH', `dicts/${usedDict.id}`, { value: tmpValue }, admin);
    assert(renameUsed.status === 200 && renameUsed.data.data.updatedRecords > 0,
      '字典改名同步更新历史工单记录数', JSON.stringify(renameUsed.data));
    const wo2Detail = await call('GET', 'workorders/2', undefined, cs);
    assert(wo2Detail.data.data.device_type === tmpValue, '历史工单取值随字典改名同步');
    await call('PATCH', `dicts/${usedDict.id}`, { value: '定位终端' }, admin); // 还原演示数据
  }

  // 17b. 三类业务字典：预设取值、meta 返回、改名同步与引用保护
  const bizDicts = (await call('GET', 'dicts', undefined, admin)).data.data;
  const expectedDicts = {
    operating_status: ['正常', '注销', '过户'],
    vehicle_type: ['客运', '危运', '渣土车', '搅拌车', '普货'],
    fault_type: ['主机故障', '显示屏故障', '录像通道故障', '流量卡故障', '硬盘故障', '司机卡故障', '盲区故障', '天线故障']
  };
  for (const [type, values] of Object.entries(expectedDicts)) {
    assert(values.every((v) => bizDicts.some((d) => d.type === type && d.value === v)),
      `字典 ${type} 含全部预设取值`);
  }
  const metaDict = (await call('GET', 'meta', undefined, cs)).data.data.dicts;
  assert(metaDict.operatingStatus.length === 3 && metaDict.vehicleType.length === 5
    && metaDict.faultType.length === 8, 'meta 返回三类新字典');

  const faultItem = bizDicts.find((d) => d.type === 'fault_type' && d.value === '主机故障');
  if (faultItem) {
    const newFault = `主机故障改${TAG}`;
    const renamed = await call('PATCH', `dicts/${faultItem.id}`, { value: newFault }, admin);
    assert(renamed.status === 200 && renamed.data.data.updatedRecords > 0,
      '故障类型字典改名同步历史工单', JSON.stringify(renamed.data));
    const afterRename = await call('GET', `workorders/${woId}`, undefined, cs);
    assert(afterRename.data.data.faultTypeList.includes(newFault), '历史工单故障类型数组随字典改名同步');
    const delUsed = await call('DELETE', `dicts/${faultItem.id}`, undefined, admin);
    assert(delUsed.status === 409, '被引用的故障类型字典项拒绝删除');
    await call('PATCH', `dicts/${faultItem.id}`, { value: '主机故障' }, admin);
  }
  const statusItem = bizDicts.find((d) => d.type === 'operating_status' && d.value === '过户');
  if (statusItem) {
    const renamed = await call('PATCH', `dicts/${statusItem.id}`, { value: `过户改${TAG}` }, admin);
    assert(renamed.status === 200 && renamed.data.data.updatedRecords > 0, '运营状况字典改名同步历史工单');
    const afterRename = await call('GET', `workorders/${noDriverId}`, undefined, cs);
    assert(afterRename.data.data.operating_status === `过户改${TAG}`, '历史工单运营状况随字典改名同步');
    await call('PATCH', `dicts/${statusItem.id}`, { value: '过户' }, admin);
  }
  const newVehicle = `测试车型${TAG}`;
  const addedDict = await call('POST', 'dicts', { type: 'vehicle_type', value: newVehicle }, admin);
  assert(addedDict.status === 200, '新增车辆类型字典项');
  const customWo = await call('POST', 'workorders', {
    ...woPayload, vehicle_type: newVehicle, enterprise: `字典驱动${TAG}`
  }, cs);
  assert(customWo.status === 200, '新增字典值可用于工单录入（字典驱动校验）');
  const unknownVehicle = await call('POST', 'workorders', {
    ...woPayload, vehicle_type: `未知车型${TAG}`, enterprise: `非法字典${TAG}`
  }, cs);
  assert(unknownVehicle.status === 400, '字典中不存在的值仍被服务端拒绝');
  if (customWo.data.data) await call('PATCH', `workorders/${customWo.data.data.id}`, { vehicle_type: '普货' }, cs);
  if (addedDict.data.data) await call('DELETE', `dicts/${addedDict.data.data.id}`, undefined, admin);

  // 18. 人员账号编辑：姓名 / 角色 / 密码
  const testPhone = `139${String(Date.now()).slice(-8)}`;
  const createdUser = await call('POST', 'users', { phone: testPhone, name: '测试人员', role: '安装工程师' }, admin);
  assert(createdUser.status === 200, '创建测试人员账号');
  const uid = createdUser.data.data && createdUser.data.data.id;
  if (uid) {
    const wo5 = await call('POST', 'workorders', {
      category: '维护', enterprise: `角色变更测试${TAG}`, plate_no: '粤TEST005',
      device_type: '定位终端', requirement: '验证角色变更退回', assignee_id: uid
    }, cs);
    const edited = await call('PATCH', `users/${uid}`, {
      name: '测试人员改', role: '客服', password: 'TestPass123'
    }, admin);
    assert(edited.status === 200 && ['姓名', '角色', '密码'].every((k) => edited.data.data.changed.includes(k)),
      '管理员可同时修改姓名 / 角色 / 密码', JSON.stringify(edited.data));
    assert(edited.data.data.returnedWorkorders >= 1, '角色变更时待处理工单自动退回公共池');
    const wo5After = await call('GET', `workorders/${wo5.data.data.id}`, undefined, cs);
    assert(wo5After.data.data.assignee_id === null, '退回后工单变为未指派');
    const newPwdLogin = await call('POST', 'auth/login', { phone: testPhone, password: 'TestPass123' });
    assert(newPwdLogin.status === 200, '新密码可登录');
    const oldPwdLogin = await call('POST', 'auth/login', { phone: testPhone, password: testPhone.slice(-6) });
    assert(oldPwdLogin.status === 400, '旧初始密码已失效');
    const restored = await call('PATCH', `users/${uid}`, { role: '安装工程师', password: testPhone.slice(-6) }, admin);
    assert(restored.status === 200, '可再次修改角色与密码');
    const listAfter = await call('GET', 'users', undefined, admin);
    const uAfter = listAfter.data.data.find((u) => u.id === uid);
    assert(uAfter && uAfter.name === '测试人员改' && uAfter.role === '安装工程师', '人员列表反映最新姓名与角色');

    // 手机号修改：新号可登录、旧号失效、唯一性与格式校验
    const changedPhone = `137${String(Date.now()).slice(-8)}`;
    const phoneEdit = await call('PATCH', `users/${uid}`, { phone: changedPhone }, admin);
    assert(phoneEdit.status === 200 && phoneEdit.data.data.changed.includes('手机号'),
      '管理员可修改手机号码', JSON.stringify(phoneEdit.data));
    const listPhone = await call('GET', 'users', undefined, admin);
    assert(listPhone.data.data.find((u) => u.id === uid).phone === changedPhone, '人员列表显示新手机号');
    const loginNew = await call('POST', 'auth/login', { phone: changedPhone, password: testPhone.slice(-6) });
    assert(loginNew.status === 200, '可用新手机号配合原密码登录');
    const loginOld = await call('POST', 'auth/login', { phone: testPhone, password: testPhone.slice(-6) });
    assert(loginOld.status === 400, '旧手机号已无法登录');
    const otherPhone = listPhone.data.data.find((u) => u.id !== uid).phone;
    const dupPhone = await call('PATCH', `users/${uid}`, { phone: otherPhone }, admin);
    assert(dupPhone.status === 400, '手机号与其他账号重复被拒绝');
    const badPhone = await call('PATCH', `users/${uid}`, { phone: '123' }, admin);
    assert(badPhone.status === 400, '非法手机号格式被拒绝');
  }
  const selfEdit = await call('PATCH', 'users/4', { role: '客服' }, admin);
  assert(selfEdit.status === 400, '管理员不能修改自己的角色');

  console.log(`\n=== 结果：${passed} 通过 / ${failed} 失败 ===\n`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('\n测试异常：', err);
  process.exit(1);
});
