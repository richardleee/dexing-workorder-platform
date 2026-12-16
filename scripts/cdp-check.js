'use strict';

/**
 * 无头 Chrome CDP 页面验收（零 npm 依赖，Node 22 内置 WebSocket）
 * 运行：node scripts/cdp-check.js（需先启动服务）
 * 只做渲染与控制台错误检查，不修改任何业务数据。
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8088';
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333;

let passed = 0;
let failed = 0;
function check(name, ok, extra = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; console.log(`  FAIL  ${name} ${extra}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await fn()) return true; } catch (_) { /* 继续等待 */ }
    await sleep(200);
  }
  return false;
}

(async () => {
  console.log(`\n=== 德行工单管理平台 页面验收 @ ${BASE} ===\n`);
  const account = '13800138004';
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: account, password: account.slice(-6) })
  });
  const loginJson = await loginRes.json();
  if (!loginJson.ok) throw new Error(`登录失败：${JSON.stringify(loginJson)}`);
  const token = loginJson.data.token;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-cdp-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`, 'about:blank'
  ], { stdio: 'ignore' });

  let ws;
  try {
    const ready = await waitFor(async () => {
      try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); return r.ok; }
      catch { return false; }
    });
    if (!ready) throw new Error('Chrome CDP 端口未就绪');
    const targets = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
    const page = targets.find((t) => t.type === 'page');
    if (!page) throw new Error('未找到可控制的页面目标');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

    let seq = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
    };
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return out.result && out.result.result ? out.result.result.value : undefined;
    };
    const goto = async (route) => {
      await send('Page.navigate', { url: `${BASE}/#/${route}` });
      await sleep(600);
      await waitFor(async () => (await evaluate("document.querySelector('#page-container')?.innerText || ''")).length > 5);
    };

    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.enable');
    await send('Network.enable');
    // 静态资源带 max-age 缓存头，禁用缓存确保验收读到最新前端代码
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Page.navigate', { url: `${BASE}/` });
    await sleep(700);
    await evaluate(`localStorage.setItem('dexing_token', '${token}')`);
    await send('Page.reload');
    await sleep(1000);
    const loggedIn = await waitFor(async () => await evaluate("!document.querySelector('#app-view')?.hidden"));
    check('登录后进入应用主界面', loggedIn);

    await goto('dashboard');
    const nav = await evaluate("document.querySelector('#app-nav')?.innerText || ''");
    check('导航包含操作日志入口', nav.includes('操作日志'));

    await goto('workorders');
    const woHead = await evaluate("document.querySelector('table.data thead')?.innerText || ''");
    check('工单列表显示运营状况 / 车辆类型列', woHead.includes('运营 / 车辆'), woHead);
    const woToolbar = await evaluate("document.querySelector('.page-head .btn-row')?.innerText || ''");
    check('工单列表显示批量验收按钮', woToolbar.includes('验收完成'), woToolbar);
    const woSizeOpts = await evaluate("Array.from(document.querySelectorAll('[data-action=\"page-size\"] option')).map(o=>o.value)");
    check('工单列表每页行数选择器含 20/50/100',
      ['20', '50', '100'].every((n) => woSizeOpts.includes(n)), JSON.stringify(woSizeOpts));

    await goto('workorders/new');
    const formInfo = await evaluate(`(() => {
      const boxes = document.querySelectorAll('[name="fault_types"]');
      const target = document.querySelector('[name="assignee_target"]');
      return {
        boxes: boxes.length,
        section: document.body.innerText.includes('车辆信息') && document.body.innerText.includes('设备信息'),
        vendor: !!document.querySelector('[name="operating_status"]'),
        assigneeOptions: target ? target.options.length : 0,
        hasSelf: target ? Array.from(target.options).some((o) => o.text.includes('客户自行维护')) : false,
        hasRemote: target ? Array.from(target.options).some((o) => o.text.includes('异地技术')) : false,
        category: Array.from(document.querySelectorAll('[name="category"] option')).map((o) => o.value),
        installDate: !!document.querySelector('[name="install_date"]'),
        simDisplay: !!document.querySelector('[name="sim_iccid_display"]')
      };
    })()`);
    check('录入页含车辆 / 设备分组', formInfo.section && formInfo.vendor, JSON.stringify(formInfo));
    check('录入页含安装日期与关联 SIM 卡号字段',
      formInfo.installDate && formInfo.simDisplay, JSON.stringify(formInfo));
    check('设备故障类型为 9 个可选项（含其他）', formInfo.boxes === 9, JSON.stringify(formInfo));
    check('派单方式含客户自行维护 / 异地技术',
      formInfo.hasSelf && formInfo.hasRemote, JSON.stringify(formInfo));
    check('工单类别含拆机 / 移机',
      ['新装', '维护', '拆机', '移机'].every((c) => formInfo.category.includes(c)), JSON.stringify(formInfo.category));

    await goto('workorders/3');
    const detail = await evaluate("document.querySelector('#page-container')?.innerText || ''");
    check('工单详情显示故障与运维信息分区', detail.includes('故障与运维信息'));
    check('工单详情显示分享到技术运维群按钮', detail.includes('分享到技术运维群'));
    const photoInputs = await evaluate(`Array.from(document.querySelectorAll('#wo-photo-section [data-action="upload-photo"]'))
      .map(i => ({ capture: i.hasAttribute('capture'), multiple: i.multiple }))`);
    check('工单详情现场照片可拍照或从相册选择',
      photoInputs.length === 2
      && photoInputs.some((i) => i.capture)
      && photoInputs.some((i) => !i.capture && i.multiple),
      JSON.stringify(photoInputs));
    // 打开修改弹窗，确认弹窗内同样提供双入口
    const editTrigger = await evaluate(`(() => {
      const b = document.querySelector('[data-action="edit-wo"]');
      if (b) { b.click(); return true; } return false;
    })()`);
    await sleep(300);
    const modalPhotoInputs = await evaluate(`Array.from(document.querySelectorAll('#modal-photo-strip [data-action="upload-photo"]'))
      .map(i => ({ capture: i.hasAttribute('capture'), multiple: i.multiple }))`);
    check('修改工单弹窗内可拍照或从相册选择',
      editTrigger && modalPhotoInputs.length === 2
      && modalPhotoInputs.some((i) => i.capture)
      && modalPhotoInputs.some((i) => !i.capture && i.multiple),
      JSON.stringify({ editTrigger, modalPhotoInputs }));
    await evaluate(`UI.closeModal()`);

    await goto('profiles');
    const profileText = await evaluate("document.querySelector('#page-container')?.innerText || ''");
    const profileRows = await evaluate("document.querySelectorAll('#page-container table.data tbody tr').length");
    check('车辆设备档案页可正常渲染（备注列 / 导出按钮）',
      profileText.includes('车辆设备档案') && profileText.includes('批量导入')
      && profileText.includes('导出 CSV') && profileText.includes('备注'), `rows=${profileRows}`);
    const profileHead = await evaluate("document.querySelector('#page-container table.data thead')?.innerText || ''");
    check('车辆档案表头含安装日期 / SIM 卡号列',
      profileHead.includes('安装日期') && profileHead.includes('SIM'),
      `thead="${profileText}" | thead2="${profileHead}"`);

    await goto('permissions');
    const permText = await evaluate("document.querySelector('#page-container')?.innerText || ''");
    check('权限配置页显示权限清单与分配入口',
      permText.includes('权限项清单') && permText.includes('账号权限分配') && permText.includes('分配权限'),
      permText.slice(0, 140));
    check('权限清单含 SIM 卡细分权限',
      ['在库', '已领用', '使用中', '已使用', '已停用', '登记领用', '确认回收', '停用登记', '单张入库', '批量导入', '导出', '恢复启用', '删除']
        .every((s) => permText.includes(s)), permText.slice(0, 400));

    await goto('workorders/1');
    const finishBtn = await evaluate(`(() => {
      const t = document.querySelector('#page-container')?.innerText || '';
      return { hasShare: t.includes('分享到技术运维群') };
    })()`);
    check('工单详情页可正常渲染', finishBtn.hasShare, JSON.stringify(finishBtn));

    await goto('simcards');
    const simHead = await evaluate("document.querySelector('table.data thead')?.innerText || ''");
    check('SIM 台账显示卡商与新关联列',
      simHead.includes('卡商全称') && simHead.includes('企业名称 / 车牌')
      && simHead.includes('车辆类型 / 设备类型'), simHead);
    const simSizeOpts = await evaluate("Array.from(document.querySelectorAll('[data-action=\"page-size\"] option')).map(o=>o.value)");
    check('SIM 台账每页行数选择器含 20/50/100',
      ['20', '50', '100'].every((n) => simSizeOpts.includes(n)), JSON.stringify(simSizeOpts));
    const simStatusUi = await evaluate(`(() => {
      const tabs = document.querySelector('.tabs')?.innerText || '';
      const bulk = document.querySelector('.bulk-bar')?.innerText || '';
      return { tabs, bulk };
    })()`);
    check('SIM 状态标签改为「已停用」',
      simStatusUi.tabs.includes('已停用') && !simStatusUi.tabs.includes('已注销'), simStatusUi.tabs);
    check('SIM 批量操作含恢复启用 / 停用登记 / 删除',
      simStatusUi.bulk.includes('恢复启用') && simStatusUi.bulk.includes('停用登记') && simStatusUi.bulk.includes('删除'),
      simStatusUi.bulk);
    const cardSizeInfo = await evaluate(`(async () => {
      const btn = document.querySelector('[data-action="sim-create"]');
      if (!btn) return { hasCreateBtn: false };
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const size = document.querySelector('#modal-root [name="card_size"]');
      const sizes = size ? Array.from(size.options).map((o) => o.value) : [];
      const type = document.querySelector('#modal-root [name="card_type"]');
      const types = type ? Array.from(type.options).map((o) => o.value) : [];
      document.querySelector('[data-action="modal-close"]')?.click();
      return { hasCreateBtn: true, sizes, types };
    })()`);
    check('SIM 入库弹窗含卡大小（大卡 / 中卡 / 小卡）',
      cardSizeInfo.hasCreateBtn && ['大卡', '中卡', '小卡'].every((s) => cardSizeInfo.sizes.includes(s)),
      JSON.stringify(cardSizeInfo));
    check('SIM 入库卡类别仅三类（全网卡 / 定向卡 / 粤港澳三地卡）',
      cardSizeInfo.hasCreateBtn && cardSizeInfo.types.length === 3
      && ['全网卡', '定向卡', '粤港澳三地卡'].every((s) => cardSizeInfo.types.includes(s)),
      JSON.stringify(cardSizeInfo.types));

    await goto('logs');
    const logsText = await evaluate("document.querySelector('#page-container')?.innerText || ''");
    const logRows = await evaluate("document.querySelectorAll('#page-container table.data tbody tr').length");
    check('操作日志页可正常渲染', logsText.includes('操作日志') && logRows > 0,
      `rows=${logRows} ${logsText.slice(0, 120)}`);

    await goto('users');
    const dictText = await evaluate("document.querySelector('#page-container')?.innerText || ''");
    check('字典页显示五类业务字典',
      ['设备类别字典', 'SIM 卡类别字典', '运营状况字典', '车辆类型字典', '设备故障类型字典']
        .every((s) => dictText.includes(s)), dictText.slice(0, 160));

    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await goto('workorders/new');
    const mobileOverflow = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
    check('390px 手机视口录入页无横向溢出', mobileOverflow <= 1, `溢出 ${mobileOverflow}px`);
    await goto('simcards');
    const simOverflow = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
    check('390px 手机视口 SIM 页无横向溢出', simOverflow <= 1, `溢出 ${simOverflow}px`);

    check('页面无 JavaScript 运行时错误', errors.length === 0, errors.join(' | '));
  } finally {
    if (ws) ws.close();
    chrome.kill();
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) { /* 忽略清理失败 */ }
  }

  console.log(`\n=== 结果：${passed} 通过 / ${failed} 失败 ===\n`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('\n验收异常：', err);
  process.exit(1);
});
