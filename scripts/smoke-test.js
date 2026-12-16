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

  // 7. 接收工单（需要上门）：现场检查描述与使用配件已移到完成阶段，接收仅需司机反馈
  const receiveNoFeedback = await call('POST', `workorders/${woId}/receive`, {}, winner);
  assert(receiveNoFeedback.status === 400, '接收工单缺少司机反馈被拒绝');
  const received = await call('POST', `workorders/${woId}/receive`, {
    feedback: '已联系司机，确认需要上门安装',
    fault_types: ['主机故障', '录像通道故障']
  }, winner);
  assert(received.status === 200 && received.data.data.status === '已接收任务', '接收工单并写入司机反馈');
  const receivedDetailCheck = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(receivedDetailCheck.data.data.onsite_check_desc === '',
    '接收阶段不再写入现场检查描述（移至完成阶段）');
  const receivedDetail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(receivedDetail.data.data.faultTypeList.join('、') === '主机故障、录像通道故障',
    '技术接收时可更改设备故障类型', JSON.stringify(receivedDetail.data.data.faultTypeList));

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
  // 客服在修改工单时可补传现场照片（不再被 assertMine 拒绝）
  const csPhoto = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, cs);
  assert(csPhoto.status === 200 && csPhoto.data.data.url.startsWith('/uploads/'), '客服修改工单时可上传现场照片');
  const adminPhoto = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, admin);
  assert(adminPhoto.status === 200, '管理员可上传现场照片');
  // 相册多选场景：连续上传多张均成功，单张上限与总数上限仍由后端校验
  const multi1 = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, cs);
  const multi2 = await call('POST', `workorders/${woId}/photos`, { image: TINY_PNG }, cs);
  assert(multi1.status === 200 && multi2.status === 200, '相册多张照片可连续入库');
  // 清理本轮额外照片，保持后续「剩余 1 张」断言稳定
  for (const p of [csPhoto, adminPhoto, multi1, multi2]) {
    await call('DELETE', `workorders/${woId}/photos/${p.data.data.id}`, undefined, cs);
  }

  // 11. 完成工单 → SIM 自动置为已使用（现场检查描述与使用配件为必填）
  const completeMissing = await call('POST', `workorders/${woId}/complete`, { process_note: '安装调试完成' }, winner);
  assert(completeMissing.status === 400, '完成工单缺少现场检查描述 / 使用配件被拒绝');
  const completed = await call('POST', `workorders/${woId}/complete`, {
    onsite_check_desc: '冒烟测试：现场检查完成', used_parts: '配件若干', process_note: '安装调试完成'
  }, winner);
  assert(completed.status === 200 && completed.data.data.status === '已完成', '完成工单');
  const completedDetail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(completedDetail.data.data.onsite_check_desc === '冒烟测试：现场检查完成'
    && completedDetail.data.data.used_parts === '配件若干', '完成阶段填写的现场检查 / 配件已入库');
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
  const wo2Id = wo2.data.data.id;
  const closed = await call('POST', `workorders/${wo2Id}/close`, { process_note: '电话指导重启后恢复' }, eng1);
  assert(closed.status === 200 && closed.data.data.status === '已关闭', '不需要上门直接结束工单');

  // 13. 作废工单 → SIM 回退为已领用
  const wo3 = await call('POST', 'workorders', {
    category: '新装', enterprise: `冒烟测试企业C${TAG}`, plate_no: '粤TEST003',
    driver_name: '司机C', driver_phone: '13800138997', device_type: '车载视频终端',
    requirement: '验证作废回退', assignee_id: 2
  }, cs);
  await call('POST', `workorders/${wo3.data.data.id}/receive`, {
    feedback: '测试', onsite_check_desc: '冒烟测试检查', used_parts: '无'
  }, eng1);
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
  const requiredCardTypes = ['全网卡', '定向卡', '粤港澳三地卡'];
  assert(metaCard.data.data.dicts.cardType.length === 3
    && requiredCardTypes.every((t) => metaCard.data.data.dicts.cardType.includes(t)), '卡类别字典为新三类');
  const vendorIccid = `898600${String(Date.now()).slice(-9)}7`;
  const vendorCard = await call('POST', 'simcards', {
    iccid: vendorIccid, card_type: '粤港澳三地卡', card_vendor: '冒烟测试卡商有限公司',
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
    fault_type: ['主机故障', '显示屏故障', '录像通道故障', '流量卡故障', '硬盘故障', '司机卡故障', '盲区故障', '天线故障', '其他']
  };
  for (const [type, values] of Object.entries(expectedDicts)) {
    assert(values.every((v) => bizDicts.some((d) => d.type === type && d.value === v)),
      `字典 ${type} 含全部预设取值`);
  }
  const metaDict = (await call('GET', 'meta', undefined, cs)).data.data.dicts;
  assert(metaDict.operatingStatus.length === 3 && metaDict.vehicleType.length === 5
    && metaDict.faultType.length === 9, 'meta 返回三类新字典');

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

  // 19. 本轮新增需求：类别 / 派单方式 / 其他故障 / 档案 / 卡大小 / 权限 / 派单模板
  // 19a. 新工单类别：拆机 / 移机
  const metaNew = (await call('GET', 'meta', undefined, cs)).data.data;
  assert(['新装', '维护', '拆机', '移机'].every((c) => metaNew.categories.includes(c)),
    '工单类别包含拆机 / 移机');
  assert(JSON.stringify(metaNew.cardSizes) === JSON.stringify(['大卡', '中卡', '小卡']),
    'meta 返回卡大小可选项');
  const chaiWo = await call('POST', 'workorders', {
    category: '移机', enterprise: `移机类别${TAG}`, plate_no: '粤TEST006',
    device_type: '定位终端', requirement: '验证移机类别'
  }, cs);
  assert(chaiWo.status === 200, '移机类别可创建工单');
  const chaiDetail = chaiWo.data.data ? await call('GET', `workorders/${chaiWo.data.data.id}`, undefined, cs) : null;
  assert(chaiDetail && chaiDetail.data.data.category === '移机', '移机类别正确入库');
  const badCat = await call('POST', 'workorders', {
    category: '改装', enterprise: `非法类别${TAG}`, plate_no: '粤TEST60X',
    device_type: '定位终端', requirement: '应被拒绝'
  }, cs);
  assert(badCat.status === 400, '非法工单类别被拒绝');

  // 19b. 客户自行维护：工单进入待处理，由客服处理后验收
  const selfWo = await call('POST', 'workorders', {
    category: '维护', enterprise: `客户自维${TAG}`, plate_no: '粤TEST007',
    device_type: '定位终端', requirement: '客户自行处理', assignee_target: 'self'
  }, cs);
  assert(selfWo.status === 200 && selfWo.data.data.assigneeKind === 'self'
    && selfWo.data.data.status === '待处理', '客户自行维护工单进入待处理', JSON.stringify(selfWo.data));

  // 19c. 异地技术：备注必填
  const remoteNoNote = await call('POST', 'workorders', {
    category: '维护', enterprise: `异地技术${TAG}`, plate_no: '粤TEST008',
    device_type: '定位终端', requirement: '异地派单', assignee_target: 'remote'
  }, cs);
  assert(remoteNoNote.status === 400, '异地技术未填备注被拒绝');
  const remoteWo = await call('POST', 'workorders', {
    category: '维护', enterprise: `异地技术${TAG}`, plate_no: '粤TEST008',
    device_type: '定位终端', requirement: '异地派单', assignee_target: 'remote',
    remote_note: '由佛山技术协助处理'
  }, cs);
  assert(remoteWo.status === 200 && remoteWo.data.data.assigneeKind === 'remote',
    '异地技术带备注创建成功');
  const remoteDetail = await call('GET', `workorders/${remoteWo.data.data.id}`, undefined, cs);
  assert(remoteDetail.data.data.remote_note === '由佛山技术协助处理'
    && remoteDetail.data.data.assignee_id === null, '异地备注入库且不占用公共池');

  // 19d. 设备故障类型「其他」必须填备注
  const otherNoNote = await call('POST', 'workorders', {
    category: '维护', enterprise: `其他故障${TAG}`, plate_no: '粤TEST009',
    device_type: '定位终端', requirement: '其他故障', fault_types: ['其他']
  }, cs);
  assert(otherNoNote.status === 400, '故障类型选「其他」未填备注被拒绝');
  const otherWo = await call('POST', 'workorders', {
    category: '维护', enterprise: `其他故障${TAG}`, plate_no: '粤TEST009',
    device_type: '定位终端', requirement: '其他故障', fault_types: ['其他'],
    fault_other_remark: '指示灯异常闪烁'
  }, cs);
  assert(otherWo.status === 200, '「其他」故障带备注创建成功');
  const otherDetail = await call('GET', `workorders/${otherWo.data.data.id}`, undefined, cs);
  assert(otherDetail.data.data.fault_other_remark === '指示灯异常闪烁', '其他故障备注正确入库');

  // 19e. 车辆设备档案：创建工单自动沉淀 + lookup 自动带出 + CRUD + 批量导入
  const lookup = await call('GET', `vehicle-profiles/lookup?plateNo=${encodeURIComponent(`粤TEST${TAG}`)}`, undefined, cs);
  assert(lookup.status === 200 && lookup.data.data && lookup.data.data.device_manufacturer === '测试厂家',
    '录入工单后车牌档案自动沉淀并可查询带出', JSON.stringify(lookup.data));
  const engLookup = await call('GET', `vehicle-profiles/lookup?plateNo=${encodeURIComponent(`粤TEST${TAG}`)}`, undefined, eng1);
  assert(engLookup.status === 200, '工程师录入时可查询档案带出');
  const pPlate1 = `粤PR${TAG}A`;
  const pPlate2 = `粤PR${TAG}B`;
  const profileSave = await call('POST', 'vehicle-profiles', {
    plate_no: pPlate1, enterprise: '档案测试企业', operating_status: '正常',
    vehicle_type: '普货', device_type: '定位终端', device_manufacturer: '档案厂家',
    device_model: 'P-1', main_channels: '4 路', has_bsd: '否'
  }, cs);
  assert(profileSave.status === 200, '新增车辆设备档案');
  const profileId = profileSave.data.data && profileSave.data.data.id;
  if (profileId) {
    const profilePatch = await call('PATCH', `vehicle-profiles/${profileId}`, { plate_no: pPlate1, main_channels: '8 路' }, cs);
    assert(profilePatch.status === 200, '更新车辆设备档案');
    const profileDup = await call('POST', 'vehicle-profiles', { plate_no: pPlate1 }, cs);
    assert(profileDup.status === 400, '同车牌档案重复创建被拒绝');
  }
  const profileImport = await call('POST', 'vehicle-profiles/import', {
    text: [
      `${pPlate2},导入企业A,正常,客运,录像机,导入厂家,I-2,8路,是,7寸,500,固态`,
      `${pPlate1},导入企业B,正常,普货,录像机,导入厂家,I-1,16路,否,10寸,1000,机械`
    ].join('\n')
  }, cs);
  assert(profileImport.status === 200 && profileImport.data.data.imported === 1 && profileImport.data.data.updated === 1,
    '批量导入档案：新牌照新增、已有牌照覆盖更新', JSON.stringify(profileImport.data));
  const importedList = await call('GET', `vehicle-profiles?plateNo=${encodeURIComponent(pPlate1)}`, undefined, cs);
  const importedProfile = importedList.data.data.list.find((p) => p.plate_no === pPlate1);
  assert(importedProfile && importedProfile.enterprise === '导入企业B' && importedProfile.main_channels === '16路',
    '导入覆盖后档案为最新值');
  const profileForbidden = await call('POST', 'vehicle-profiles', { plate_no: '粤ENG1' }, eng1);
  assert(profileForbidden.status === 403, '工程师无权维护档案（默认权限）');

  // 19f. SIM 卡大小
  const sizeIccid = `898600${String(Date.now()).slice(-9)}5`;
  const sizeCard = await call('POST', 'simcards', {
    iccid: sizeIccid, card_type: '全网卡', card_size: '大卡',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, cs);
  assert(sizeCard.status === 200, 'SIM 卡入库支持卡大小');
  const sizeList = await call('GET', `simcards?keyword=${sizeIccid}`, undefined, cs);
  assert(sizeList.data.data.list[0] && sizeList.data.data.list[0].card_size === '大卡', 'SIM 卡列表回显卡大小');
  const badSize = await call('POST', 'simcards', {
    iccid: `898600${String(Date.now()).slice(-9)}4`, card_type: '全网卡', card_size: '特大卡',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, cs);
  assert(badSize.status === 400, '非法卡大小被拒绝');

  // 19g. 权限分配：管理员分配账号权限，权限生效
  const permForbidden = await call('GET', 'permissions', undefined, cs);
  assert(permForbidden.status === 403, '非管理员无法访问权限配置接口');
  const permPhone = `136${String(Date.now()).slice(-8)}`;
  const permUser = await call('POST', 'users', { phone: permPhone, name: '权限测试员', role: '客服' }, admin);
  const permUid = permUser.data.data && permUser.data.data.id;
  if (permUid) {
    const catalog = await call('GET', 'permissions', undefined, admin);
    assert(catalog.status === 200 && catalog.data.data.catalog.length >= 10
      && catalog.data.data.users.length >= 1, '管理员可查询权限项清单与各账号权限');
    const setPerms = await call('PATCH', `users/${permUid}/permissions`, { permissions: ['share'] }, admin);
    assert(setPerms.status === 200 && setPerms.data.data.permissions.join(',') === 'share',
      '管理员可为账号分配指定权限');
    const getPerms = await call('GET', `users/${permUid}/permissions`, undefined, admin);
    assert(getPerms.status === 200 && getPerms.data.data.permissions.join(',') === 'share',
      '分配后的权限可回读');
    const permLogin = await call('POST', 'auth/login', { phone: permPhone, password: permPhone.slice(-6) });
    const permToken = permLogin.data.data ? permLogin.data.data.token : null;
    const permShare = permToken ? await call('POST', `workorders/${woId}/share`, {}, permToken) : null;
    assert(permShare && permShare.status === 200, '仅分配 share 权限的账号可分享派单文案');
    const permCreate = permToken ? await call('POST', 'workorders', {
      category: '维护', enterprise: '权限隔离测试', plate_no: '粤PERM01',
      device_type: '定位终端', requirement: '无录入权限'
    }, permToken) : null;
    assert(permCreate && permCreate.status === 403, '未分配录入权限的账号无法创建工单');
    const adminPerms = await call('PATCH', `users/4/permissions`, { permissions: ['share'] }, admin);
    assert(adminPerms.status === 400, '系统管理员权限不可单独分配');
  }

  // 19h. 批量验收（客服最终验收，记录验收时间与验收人）
  const acceptMissing = await call('POST', 'workorders/accept', { ids: [woId] }, cs);
  assert(acceptMissing.status === 400, '验收缺少验收时间 / 验收人被拒绝');
  const acceptTime = `${new Date().toISOString().slice(0, 10)} 12:00`;
  const batchAccept = await call('POST', 'workorders/accept', {
    ids: [woId, wo2Id], accepted_at: acceptTime, acceptor: '张敏'
  }, cs);
  assert(batchAccept.status === 200 && batchAccept.data.data.accepted === 2
    && batchAccept.data.data.skipped.length === 0, '批量验收两条已完成 / 已关闭工单', JSON.stringify(batchAccept.data));
  const acceptedDetail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(acceptedDetail.data.data.status === '已验收'
    && acceptedDetail.data.data.accepted_at === acceptTime
    && acceptedDetail.data.data.acceptor === '张敏', '验收后状态与验收时间 / 验收人正确入库');
  const engAccept = await call('POST', 'workorders/accept', {
    ids: [woId], accepted_at: acceptTime, acceptor: '李工'
  }, eng1);
  assert(engAccept.status === 403, '工程师无权验收工单');
  const acceptCancel = await call('POST', 'workorders/accept', {
    ids: [wo3.data.data.id], accepted_at: acceptTime, acceptor: '张敏'
  }, cs);
  assert(acceptCancel.status === 200 && acceptCancel.data.data.accepted === 0
    && acceptCancel.data.data.skipped.length === 1, '非已完成状态工单验收时自动跳过');

  // 19i. 新版群派单模板
  const shareNew = await call('POST', `workorders/${woId}/share`, {}, cs);
  const shareText = shareNew.data.data ? shareNew.data.data.text : '';
  const shareLines = ['【德行工单】', '指定工程师:', `工单编号：${created.data.data.code}`,
    `类别：新装`, `企业：${enterpriseName}`, `车牌：粤TEST${TAG}`, '车辆类型：渣土车',
    '设备厂家：测试厂家', '设备型号：T-100', '主机路数：8 路',
    '设备故障类型：主机故障、录像通道故障', '运维需求：自动化冒烟测试：验证公共池派单与状态流转',
    '维修地点：深圳测试场', '联系方式：', '请技术运维同事跟进处理，完成后在平台回填结果！'
  ];
  assert(shareLines.every((s) => shareText.includes(s)), '群派单文案符合新版模板格式', shareText);
  assert(!shareText.includes('故障描述：'), '派单文案不再出现「故障描述」字样');

  // 20. 本轮（2026-12-08）六项改动
  // 20a. 车辆档案备注 + 导出
  const remarkProfile = await call('POST', 'vehicle-profiles', {
    plate_no: `粤RM${TAG}`, enterprise: '备注测试企业', remark: '停东区停车场 A 位'
  }, cs);
  assert(remarkProfile.status === 200, '车辆档案可保存备注');
  const remarkLookup = await call('GET', `vehicle-profiles/lookup?plateNo=${encodeURIComponent(`粤RM${TAG}`)}`, undefined, cs);
  assert(remarkLookup.data.data && remarkLookup.data.data.remark === '停东区停车场 A 位', '车辆档案备注可回读');
  const profileCsv = await fetch(`${BASE}/api/vehicle-profiles/export`, { headers: { Authorization: `Bearer ${cs}` } });
  const profileCsvText = await profileCsv.text();
  assert(profileCsv.status === 200 && profileCsvText.includes('备注') && profileCsvText.includes('停东区停车场 A 位'),
    '车辆档案 CSV 导出含备注列与数据');
  const engExport = await fetch(`${BASE}/api/vehicle-profiles/export`, { headers: { Authorization: `Bearer ${eng1}` } });
  assert(engExport.status === 403, '工程师无权导出车辆档案');

  // 20b. 接收阶段不再强制现场检查/配件（已在 19 节验证）+ 完成阶段必填（已在 11 节验证）

  // 20c. 异地 / 客户自行维护工单可由客服处理结束后验收
  const remoteFinishWo = await call('POST', 'workorders', {
    category: '维护', enterprise: `异地处理${TAG}`, plate_no: '粤TEST020',
    device_type: '定位终端', requirement: '异地处理验证', assignee_target: 'remote',
    remote_note: '佛山技术协助'
  }, cs);
  assert(remoteFinishWo.status === 200 && remoteFinishWo.data.data.status === '待处理', '异地工单创建为待处理状态');
  const remoteId = remoteFinishWo.data.data.id;
  const engSeeRemote = await call('GET', `workorders/${remoteId}`, undefined, eng1);
  assert(engSeeRemote.status === 403, '异地工单不对普通工程师开放');
  const finishMissing = await call('POST', `workorders/${remoteId}/staff-finish`, { process_note: '缺字段' }, cs);
  assert(finishMissing.status === 400, '客服处理结束缺少现场检查/配件被拒绝');
  const finishOk = await call('POST', `workorders/${remoteId}/staff-finish`, {
    onsite_check_desc: '异地现场检查完成', used_parts: '配件 A x1'
  }, cs);
  assert(finishOk.status === 200 && finishOk.data.data.status === '已完成', '客服处理结束异地工单置为已完成');
  const remoteAccept = await call('POST', 'workorders/accept', {
    ids: [remoteId], accepted_at: `${new Date().toISOString().slice(0, 10)} 15:00`, acceptor: '张敏'
  }, cs);
  assert(remoteAccept.status === 200 && remoteAccept.data.data.accepted === 1, '客服处理结束后可正常验收');
  const selfFinishWo = await call('POST', 'workorders', {
    category: '维护', enterprise: `自维处理${TAG}`, plate_no: '粤TEST021',
    device_type: '定位终端', requirement: '自维验证', assignee_target: 'self'
  }, cs);
  assert(selfFinishWo.status === 200 && selfFinishWo.data.data.status === '待处理', '客户自行维护工单创建为待处理状态');
  const selfFinish = await call('POST', `workorders/${selfFinishWo.data.data.id}/staff-finish`, {
    onsite_check_desc: '客户自行维护检查', used_parts: '无'
  }, cs);
  assert(selfFinish.status === 200 && selfFinish.data.data.status === '已完成', '客户自行维护工单可由客服处理结束');
  const engFinish = await call('POST', `workorders/${remoteId}/staff-finish`, {
    onsite_check_desc: 'x', used_parts: 'y'
  }, eng1);
  assert(engFinish.status === 403, '工程师无权执行客服处理结束');

  // 20d. 卡类别三类与测试数据清理
  const metaCard2 = (await call('GET', 'meta', undefined, cs)).data.data;
  assert(metaCard2.dicts.cardType.length === 3
    && metaCard2.dicts.cardType.every((t) => ['全网卡', '定向卡', '粤港澳三地卡'].includes(t)),
  '卡类别字典仅新三类');
  const legacyCard = await call('POST', 'simcards', {
    iccid: `898600${String(Date.now()).slice(-9)}3`, card_type: '小卡',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, cs);
  assert(legacyCard.status === 400, '旧卡类别被拒绝');

  // 20e. SIM 细分权限：分配部分权限后按权限控制
  const simPermPhone = `135${String(Date.now()).slice(-8)}`;
  const simPermUser = await call('POST', 'users', { phone: simPermPhone, name: 'SIM权限测试', role: '客服' }, admin);
  const simPermUid = simPermUser.data.data && simPermUser.data.data.id;
  if (simPermUid) {
    await call('PATCH', `users/${simPermUid}/permissions`, { permissions: ['sim.stock', 'sim.issue'] }, admin);
    const permLogin = await call('POST', 'auth/login', { phone: simPermPhone, password: simPermPhone.slice(-6) });
    const permToken = permLogin.data.data ? permLogin.data.data.token : null;
    const stockView = await call('GET', 'simcards?status=在库', undefined, permToken);
    assert(stockView.status === 200, '有在库权限可查在库卡');
    const usedView = await call('GET', 'simcards?status=已使用', undefined, permToken);
    assert(usedView.status === 200 && usedView.data.data.list.length === 0, '无已使用权限则看不到已使用卡');
    const noCreate = await call('POST', 'simcards', {
      iccid: `898600${String(Date.now()).slice(-9)}2`, card_type: '全网卡',
      purchase_date: new Date().toISOString().slice(0, 10)
    }, permToken);
    assert(noCreate.status === 403, '无单张入库权限的单张入库被拒绝');
    const noExport = await fetch(`${BASE}/api/simcards/export`, { headers: { Authorization: `Bearer ${permToken}` } });
    assert(noExport.status === 403, '无导出权限的 SIM 导出被拒绝');
  }

  // 21. 本轮变更：状态改名（已注销→已停用）、恢复启用、删除、权限空清单保存
  const newCardIccid = `898600${String(Date.now()).slice(-9)}4`;
  const newCard = await call('POST', 'simcards', {
    iccid: newCardIccid, card_type: '全网卡', card_size: '中卡',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, cs);
  assert(newCard.status === 200, '新 SIM 卡可入库');
  const newCardId = newCard.data.data.id;

  // 权限修复：显式清空（如移除操作日志权限）后回读应为空，不再回退角色默认
  const emptyPermPhone = `134${String(Date.now()).slice(-8)}`;
  const emptyPermUser = await call('POST', 'users', { phone: emptyPermPhone, name: '空权限测试', role: '安装工程师' }, admin);
  const emptyPermUid = emptyPermUser.data.data && emptyPermUser.data.data.id;
  if (emptyPermUid) {
    const setEmpty = await call('PATCH', `users/${emptyPermUid}/permissions`, { permissions: [] }, admin);
    assert(setEmpty.status === 200 && setEmpty.data.data.permissions.length === 0, '显式清空权限保存返回空清单');
    const readEmpty = await call('GET', `users/${emptyPermUid}/permissions`, undefined, admin);
    assert(readEmpty.status === 200 && readEmpty.data.data.permissions.length === 0,
      '清空权限（含操作日志）后回读保持为空，未被角色默认还原');
    // 非空清单仍按清单生效
    const setOne = await call('PATCH', `users/${emptyPermUid}/permissions`, { permissions: ['log.view'] }, admin);
    const readOne = await call('GET', `users/${emptyPermUid}/permissions`, undefined, admin);
    assert(setOne.status === 200 && readOne.data.data.permissions.join(',') === 'log.view',
      '重新分配操作日志权限后按清单生效');
  }

  // 权限生效性：取消 log.view 后操作日志接口真正拒绝（用户反馈"保存不成功"的根因）
  const logEffPhone = `135${String(Date.now()).slice(-8)}`;
  const logEffUser = await call('POST', 'users', { phone: logEffPhone, name: '日志生效测试', role: '安装工程师' }, admin);
  const logEffUid = logEffUser.data.data && logEffUser.data.data.id;
  if (logEffUid) {
    // 先分配 log.view：可访问操作日志
    await call('PATCH', `users/${logEffUid}/permissions`, { permissions: ['log.view'] }, admin);
    const withLogin = await call('POST', 'auth/login', { phone: logEffPhone, password: logEffPhone.slice(-6) });
    const withToken = withLogin.data.data ? withLogin.data.data.token : null;
    const logsAllowed = await call('GET', 'workorder-logs?pageSize=1', undefined, withToken);
    assert(logsAllowed.status === 200, '分配 log.view 后可访问操作日志');
    // 取消 log.view：同一账号再次登录后被拒绝
    await call('PATCH', `users/${logEffUid}/permissions`, { permissions: [] }, admin);
    const withoutLogin = await call('POST', 'auth/login', { phone: logEffPhone, password: logEffPhone.slice(-6) });
    const withoutToken = withoutLogin.data.data ? withoutLogin.data.data.token : null;
    const withoutMeta = await call('GET', 'meta', undefined, withoutToken);
    assert(Array.isArray(withoutMeta.data.data.myPermissions) && !withoutMeta.data.data.myPermissions.includes('log.view'),
      '取消 log.view 后 meta.myPermissions 不再包含该权限');
    const logsDenied = await call('GET', 'workorder-logs?pageSize=1', undefined, withoutToken);
    assert(logsDenied.status === 403, '取消 log.view 后访问操作日志被 403 拒绝（权限真正生效）');
  }

  // 停用登记：状态改为「已停用」，CSV 表头改「停用时间/停用原因」
  const cancelRes = await call('POST', 'simcards/cancel', { id: newCardId, reason: '卡故障测试' }, cs);
  assert(cancelRes.status === 200, 'SIM 卡可停用登记');
  const canceledCard = (await call('GET', `simcards?keyword=${newCardIccid}`, undefined, cs)).data.data.list[0];
  assert(canceledCard && canceledCard.status === '已停用', '停用后状态为「已停用」');
  const voidTab = await call('GET', 'simcards?status=已停用', undefined, cs);
  assert(voidTab.status === 200 && voidTab.data.data.list.some((c) => c.id === newCardId),
    '按「已停用」状态可筛出停用的卡');

  // 恢复启用：已停用 → 在库，清空停用信息与关联（用管理员，避免受演示账号显式权限清单影响）
  const restoreRes = await call('POST', 'simcards/restore', { id: newCardId }, admin);
  assert(restoreRes.status === 200, '已停用 SIM 卡可恢复启用');
  const restored = (await call('GET', `simcards?keyword=${newCardIccid}`, undefined, admin)).data.data.list[0];
  assert(restored && restored.status === '在库' && !restored.cancelled_at && !restored.cancel_reason,
    '恢复后状态为「在库」且清空停用信息');
  const restoreAgain = await call('POST', 'simcards/restore', { id: newCardId }, admin);
  assert(restoreAgain.status === 400, '非停用状态不可重复恢复');

  // 再停用后删除：台账记录移除、工单关联解绑
  await call('POST', 'simcards/cancel', { id: newCardId, reason: '删除测试' }, admin);
  const delRes = await call('POST', 'simcards/delete', { ids: [newCardId] }, admin);
  assert(delRes.status === 200 && delRes.data.data.count === 1, '故障 SIM 卡可从台账删除');
  const afterDel = await call('GET', `simcards?keyword=${newCardIccid}`, undefined, cs);
  assert(afterDel.data.data.list.length === 0, '删除后台账不再返回该卡');

  // 权限隔离：无恢复/删除权限时接口被拒绝
  const opPermPhone = `133${String(Date.now()).slice(-8)}`;
  const opPermUser = await call('POST', 'users', { phone: opPermPhone, name: 'SIM操作权限测试', role: '客服' }, admin);
  const opPermUid = opPermUser.data.data && opPermUser.data.data.id;
  if (opPermUid) {
    await call('PATCH', `users/${opPermUid}/permissions`, { permissions: ['sim.stock'] }, admin);
    const opLogin = await call('POST', 'auth/login', { phone: opPermPhone, password: opPermPhone.slice(-6) });
    const opToken = opLogin.data.data ? opLogin.data.data.token : null;
    const noRestore = await call('POST', 'simcards/restore', { id: 99999 }, opToken);
    assert(noRestore.status === 403, '无恢复权限的账号调用恢复接口被拒绝');
    const noDelete = await call('POST', 'simcards/delete', { ids: [99999] }, opToken);
    assert(noDelete.status === 403, '无删除权限的账号调用删除接口被拒绝');
  }

  // ===== 2026-12-12：安装日期 + SIM 卡号关联 + 字母卡号 =====
  const letterIccid = `AB12CD${TAG}XY`; // 含字母的卡号
  const letterCard = await call('POST', 'simcards', {
    iccid: letterIccid, card_type: '全网卡', card_size: '中卡',
    purchase_date: new Date().toISOString().slice(0, 10)
  }, admin);
  assert(letterCard.status === 200, '含字母的 ICCID 可正常入库');

  // 档案保存安装日期 + SIM 卡号
  const relPlate = `粤LD${TAG}`;
  const savedProfile = await call('POST', 'vehicle-profiles', {
    plate_no: relPlate, enterprise: '关联测试企业',
    install_date: '2026-11-15', sim_iccid: letterIccid,
    device_type: '定位终端', vehicle_type: '客运'
  }, admin);
  assert(savedProfile.status === 200, '车辆档案可保存安装日期与 SIM 卡号');

  // 按车牌 lookup 带出关联 SIM 卡信息（关联适配核心）
  const profileLookup = await call('GET', `vehicle-profiles/lookup?plateNo=${encodeURIComponent(relPlate)}`, undefined, cs);
  assert(profileLookup.status === 200 && profileLookup.data.data.install_date === '2026-11-15',
    '车牌 lookup 带出安装日期');
  assert(profileLookup.data.data.sim_iccid === letterIccid && profileLookup.data.data.simCard
    && profileLookup.data.data.simCard.card_type === '全网卡',
    '车牌 lookup 带出关联 SIM 卡号与卡类别');

  // 按 ICCID 反查绑定车辆（SIM 侧关联适配）
  const vehicleLookup = await call('GET', `vehicle-profiles/lookup-by-iccid?iccid=${letterIccid}`, undefined, cs);
  assert(vehicleLookup.status === 200 && vehicleLookup.data.data.plate_no === relPlate,
    '按卡号可反查绑定车辆车牌');
  const simLookup = await call('GET', `simcards/lookup-by-iccid?iccid=${letterIccid}`, undefined, cs);
  assert(simLookup.status === 200 && simLookup.data.data.status === '在库',
    '按卡号可查卡类别与状态摘要');

  // 工单录入带安装日期并沉淀档案（指派给领取卡片的工程师，便于后续绑卡）
  const winnerToken = c1.status === 200 ? eng1 : eng2;
  const woWithInstall = await call('POST', 'workorders', {
    order_date: new Date().toISOString().slice(0, 10), install_date: '2026-11-20',
    category: '新装', enterprise: '关联测试企业', plate_no: relPlate,
    device_type: '定位终端', requirement: '安装日期沉淀测试',
    assignee_target: `engineer:${holderId}`
  }, cs);
  assert(woWithInstall.status === 200, '工单录入可保存安装日期');
  const woDetail = await call('GET', `workorders/${woWithInstall.data.data.id}`, undefined, cs);
  assert(woDetail.data.data.install_date === '2026-11-20', '工单详情回显安装日期');
  const lookupAfterWo = await call('GET', `vehicle-profiles/lookup?plateNo=${encodeURIComponent(relPlate)}`, undefined, cs);
  assert(lookupAfterWo.data.data.install_date === '2026-11-20', '工单安装日期沉淀到车辆档案');

  // SIM 列表：企业/车牌/车辆类型/设备类型 从车辆档案带出（卡尚未走工单时的关键场景）
  const simList = await call('GET', `simcards?keyword=${letterIccid}`, undefined, admin);
  const simRow = simList.data.data.list.find((c) => c.iccid === letterIccid);
  assert(simRow && simRow.workorder_enterprise === '关联测试企业'
    && simRow.workorder_plate === relPlate
    && simRow.workorder_vehicle_type === '客运'
    && simRow.workorder_device_type === '定位终端',
    'SIM 列表四字段从车辆档案带出', JSON.stringify(simRow));
  const simByProfileEnterprise = await call('GET', `simcards?enterprise=${encodeURIComponent('关联测试企业')}`, undefined, admin);
  assert(simByProfileEnterprise.data.data.list.some((c) => c.iccid === letterIccid),
    '按企业名称可筛出档案关联的卡');
  const simByProfilePlate = await call('GET', `simcards?plateNo=${encodeURIComponent(relPlate)}`, undefined, admin);
  assert(simByProfilePlate.data.data.list.some((c) => c.iccid === letterIccid),
    '按车牌可筛出档案关联的卡');

  // 字母卡号后 4 位匹配（工程师领用后使用）
  await call('POST', 'simcards/issue', { ids: [letterCard.data.data.id], holderId }, admin);
  const letterLast4 = letterIccid.slice(-4).toLowerCase();
  const useByLetter = await call('POST', `workorders/${woWithInstall.data.data.id}/use-sim`, { last4: letterLast4 }, winnerToken);
  assert(useByLetter.status === 200, '字母卡号可用后 4 位（忽略大小写）匹配绑卡');

  // 清理：解绑并删除字母测试卡
  await call('POST', `workorders/${woWithInstall.data.data.id}/release-sim`, undefined, winnerToken);
  await call('POST', 'simcards/cancel', { id: letterCard.data.data.id, reason: '测试清理' }, admin);
  await call('POST', 'simcards/delete', { ids: [letterCard.data.data.id] }, admin);

  // ===== 2026-12-16：分页行数 + 工作台/时间轴工程师可见性 =====
  // 1) 每页显示行数：pageSize 20/50/100 生效并回显
  for (const size of [20, 50, 100]) {
    const paged = await call('GET', `workorders?pageSize=${size}`, undefined, cs);
    assert(paged.status === 200 && paged.data.data.pageSize === size
      && paged.data.data.list.length <= size, `工单列表 pageSize=${size} 生效`);
  }
  const simPaged = await call('GET', `simcards?pageSize=50`, undefined, admin);
  assert(simPaged.status === 200 && simPaged.data.data.pageSize === 50, 'SIM 列表 pageSize=50 生效');

  // 2) 工作台最近工单：工程师仅看到指派给自己的工单
  const engStats = await call('GET', 'stats', undefined, eng1);
  const engName = (await call('GET', 'auth/me', undefined, eng1)).data.data.user.name;
  assert(engStats.status === 200 && Array.isArray(engStats.data.data.recent)
    && engStats.data.data.recent.every((r) => r.assignee_name === engName || !r.assignee_name),
    '工程师工作台最近工单仅含本人负责的工单', JSON.stringify(engStats.data.data.recent));
  const csStats = await call('GET', 'stats', undefined, cs);
  assert(csStats.status === 200 && csStats.data.data.recent.length > 0
    && csStats.data.data.workorders.total >= engStats.data.data.workorders.total,
    '客服工作台最近工单/统计不受工程师可见性过滤影响');

  // 3) 操作时间轴：工程师查看指派给自己的工单，detail 中工程师姓名被脱敏
  const myWoDetail = await call('GET', `workorders/${woWithInstall.data.data.id}`, undefined, winnerToken);
  const allDetails = JSON.stringify((myWoDetail.data.data.logs || []).map((l) => l.detail));
  assert(myWoDetail.status === 200 && Array.isArray(myWoDetail.data.data.logs),
    '工程师可查看自己工单详情');
  assert(!/指定工程师：(李工|王工|刘工|陈工)/.test(allDetails),
    '工程师视角时间轴脱敏：不显示指定工程师姓名', allDetails.slice(0, 200));
  // 客服视角仍可见原始指派信息
  const csWoDetail = await call('GET', `workorders/${woWithInstall.data.data.id}`, undefined, cs);
  assert(csWoDetail.data.data.logs.some((l) => /指定工程师/.test(l.detail || '')),
    '客服视角时间轴保留指派信息');

  console.log(`\n=== 结果：${passed} 通过 / ${failed} 失败 ===\n`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('\n测试异常：', err);
  process.exit(1);
});
