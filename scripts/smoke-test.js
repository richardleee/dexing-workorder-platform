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

  // 4. 创建工单（不指定工程师 → 公共池）
  const created = await call('POST', 'workorders', {
    category: '新装', enterprise: `冒烟测试企业${TAG}`, plate_no: `粤TEST${TAG}`,
    driver_name: '测试司机', driver_phone: '13800138999', customer_contact: '测试客户',
    device_type: '定位终端', requirement: '自动化冒烟测试：验证公共池派单与状态流转',
    location: '深圳测试场'
  }, cs);
  assert(created.status === 200 && /^WO-\d{8}-\d{4}$/.test(created.data.data.code),
    '创建工单并自动生成编号', JSON.stringify(created.data));
  const woId = created.data.data.id;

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
  const stock = await call('GET', 'simcards?status=在库&pageSize=1', undefined, cs);
  const card = stock.data.data.list[0];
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

  // 11. 完成工单 → SIM 自动置为已使用
  const completed = await call('POST', `workorders/${woId}/complete`, { process_note: '安装调试完成' }, winner);
  assert(completed.status === 200 && completed.data.data.status === '已完成', '完成工单');
  const detail = await call('GET', `workorders/${woId}`, undefined, cs);
  assert(detail.data.data.sim && detail.data.data.sim.status === '已使用', '工单终结后 SIM 卡联动为「已使用」');
  assert(detail.data.data.logs.length >= 4 && detail.data.data.photos.length === 1, '操作时间轴与照片记录完整');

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
  const stock2 = await call('GET', 'simcards?status=在库&pageSize=1', undefined, cs);
  const card2 = stock2.data.data.list[0];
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

  // 16. 权限隔离
  const forbidden = await call('POST', 'workorders', { category: '新装' }, eng1);
  assert(forbidden.status === 403, '工程师无权创建工单');
  const noToken = await call('GET', 'workorders');
  assert(noToken.status === 401, '未登录访问业务接口返回 401');

  console.log(`\n=== 结果：${passed} 通过 / ${failed} 失败 ===\n`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('\n测试异常：', err);
  process.exit(1);
});
