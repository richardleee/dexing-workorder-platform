/* 应用入口：hash 路由、登录态、事件委托与全部交互 */
(function () {
  'use strict';

  const DEMO = [
    { phone: '13800138001', label: '客服 · 张敏' },
    { phone: '13800138002', label: '工程师 · 李工' },
    { phone: '13800138003', label: '工程师 · 王工' },
    { phone: '13800138004', label: '管理员' }
  ];
  const NAV = [
    { route: 'dashboard', label: '工作台', icon: '▦', roles: ['客服', '安装工程师', '系统管理员'] },
    { route: 'workorders', label: '工单管理', icon: '▤', roles: ['客服', '安装工程师', '系统管理员'] },
    { route: 'simcards', label: 'SIM 卡管理', icon: '▣', roles: ['客服', '安装工程师', '系统管理员'] },
    { route: 'profiles', label: '车辆设备档案', icon: '▣', roles: ['客服', '系统管理员'] },
    { route: 'stats', label: '统计报表', icon: '◫', roles: ['客服', '系统管理员'] },
    { route: 'logs', label: '操作日志', icon: '◷', roles: ['客服', '安装工程师', '系统管理员'], perm: 'log.view' },
    { route: 'users', label: '人员与字典', icon: '⚙', roles: ['系统管理员'] },
    { route: 'permissions', label: '权限配置', icon: '♙', roles: ['系统管理员'] }
  ];

  const state = {
    meta: null,
    route: 'dashboard',
    filters: {
      wo: { tab: '', keyword: '', customer: '', category: '', status: '', doneFrom: '', doneTo: '', assigneeId: '', page: 1, pageSize: 20 },
      sim: { tab: '', keyword: '', enterprise: '', plateNo: '', cardType: '', holderId: '', page: 1, pageSize: 20 },
      profile: { keyword: '', plateNo: '', page: 1, pageSize: 25 },
      logs: { code: '', action: '', actor: '', dateFrom: '', dateTo: '', page: 1, pageSize: 25 }
    },
    selectedSims: new Set(),
    simList: [],
    modalContext: null
  };

  const $ = (sel) => document.querySelector(sel);
  const pageEl = () => $('#page-container');

  /* ---------------- 启动 ---------------- */
  function boot() {
    $('#demo-accounts').innerHTML = DEMO.map((d) =>
      `<button type="button" data-action="demo" data-phone="${d.phone}">${UI.esc(d.phone)} <b>${UI.esc(d.label)}</b></button>`).join('');

    bindEvents();

    if (Api.getToken()) {
      refreshMeta().then(() => { showApp(); render(); }).catch(() => showLogin());
    } else {
      showLogin();
    }
  }

  function showLogin() {
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    Api.clearToken();
  }

  function showApp() {
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    const u = state.meta.user;
    $('#header-role').textContent = u.role;
    $('#header-user').textContent = `${u.name} · ${u.phone}`;
    $('#header-sub').textContent = u.role === '安装工程师'
      ? '待处理工单 / 现场处理 / 我的 SIM 卡' : '工单与 SIM 卡全生命周期管理';
    renderNav();
  }

  async function refreshMeta() {
    state.meta = await Api.meta();
    return state.meta;
  }

  function renderNav() {
    const role = state.meta.user.role;
    const myPerms = state.meta.myPermissions || [];
    const o = state.meta.overview;
    const counts = {
      workorders: role === '安装工程师' ? o.myPending + o.myProcessing : o.totalPending,
      simcards: o.pendingReturn
    };
    // 带 perm 的菜单（如操作日志）按实际权限显隐；系统管理员默认拥有全部权限
    const allowed = (n) => n.roles.includes(role)
      && (!n.perm || role === '系统管理员' || myPerms.includes(n.perm));
    $('#app-nav').innerHTML = NAV.filter(allowed).map((n) => {
      const label = role === '安装工程师' && n.route === 'simcards' ? '我的 SIM 卡'
        : role === '安装工程师' && n.route === 'workorders' ? '我的工单' : n.label;
      const badge = counts[n.route] ? `<span class="nav-count">${counts[n.route]}</span>` : '';
      return `<button class="nav-item ${state.route === n.route ? 'active' : ''}" data-action="nav" data-route="${n.route}">
        <span class="nav-icon">${n.icon}</span>${UI.esc(label)}${badge}</button>`;
    }).join('');
  }

  /* ---------------- 路由 ---------------- */
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
    const [path] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    return { name: parts[0] || 'dashboard', sub: parts[1] || null };
  }

  function navigate(route) {
    const target = `#/${route}`;
    if (location.hash === target) render();
    else location.hash = target;
  }

  function buildWoParams() {
    const f = state.filters.wo;
    const p = {
      page: f.page, pageSize: f.pageSize,
      keyword: f.keyword, customer: f.customer, category: f.category,
      status: f.status, doneFrom: f.doneFrom, doneTo: f.doneTo, assigneeId: f.assigneeId
    };
    if (f.tab === 'pending') p.view = 'pending';
    if (f.tab === 'public') p.view = 'public';
    if (f.tab === 'mine') p.view = 'mine';
    if (f.tab === 'done') p.view = 'done';
    return p;
  }

  function buildSimParams() {
    const f = state.filters.sim;
    return {
      page: f.page, pageSize: f.pageSize, status: f.tab,
      keyword: f.keyword, enterprise: f.enterprise, plateNo: f.plateNo,
      cardType: f.cardType, holderId: f.holderId
    };
  }

  function buildLogParams() {
    const f = state.filters.logs;
    return {
      page: f.page, pageSize: f.pageSize,
      code: f.code, action: f.action, actor: f.actor,
      dateFrom: f.dateFrom, dateTo: f.dateTo
    };
  }

  function buildProfileParams() {
    const f = state.filters.profile;
    return { page: f.page, pageSize: f.pageSize, keyword: f.keyword, plateNo: f.plateNo };
  }

  async function render() {
    if (!state.meta) return;
    const r = parseHash();
    state.route = r.name;
    renderNav();
    pageEl().innerHTML = '<div class="empty">加载中…</div>';
    try {
      await refreshMeta();
      renderNav();
      switch (r.name) {
        case 'workorders': {
          if (r.sub === 'new') {
            pageEl().innerHTML = Views.workorderNew(state.meta);
          } else if (r.sub && /^\d+$/.test(r.sub)) {
            const d = await Api.get(`workorders/${r.sub}`);
            pageEl().innerHTML = Views.workorderDetail(d, state.meta);
          } else {
            const data = await Api.get('workorders', buildWoParams());
            pageEl().innerHTML = Views.workorders(state, data, state.meta);
          }
          break;
        }
        case 'simcards': {
          const data = await Api.get('simcards', buildSimParams());
          state.simList = data.list;
          state.selectedSims.clear();
          pageEl().innerHTML = Views.simcards(state, data, state.meta);
          break;
        }
        case 'profiles': {
          const data = await Api.get('vehicle-profiles', buildProfileParams());
          state.profileList = data.list;
          pageEl().innerHTML = Views.vehicleProfiles(state, data, state.meta); break;
        }
        case 'stats': pageEl().innerHTML = Views.stats(await Api.stats()); break;
        case 'logs': {
          const data = await Api.get('workorder-logs', buildLogParams());
          pageEl().innerHTML = Views.operationLogs(state, data, state.meta); break;
        }
        case 'users': {
          const [userList, dictList] = await Promise.all([Api.get('users'), Api.get('dicts')]);
          state.userList = userList;
          pageEl().innerHTML = Views.users(userList, dictList, state.meta); break;
        }
        case 'permissions': {
          const catalog = await Api.get('permissions');
          state.permCatalog = catalog;
          pageEl().innerHTML = Views.permissionPanel(catalog, state.meta); break;
        }
        default: {
          const [m, s] = await Promise.all([Promise.resolve(state.meta), Api.stats()]);
          pageEl().innerHTML = Views.dashboard(m, s);
        }
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      pageEl().innerHTML = `<div class="card"><div class="card-body"><div class="form-error">${UI.esc(err.message)}</div>
        <button class="btn btn-outline" data-action="nav" data-route="dashboard">返回工作台</button></div></div>`;
    }
  }

  /* ---------------- 辅助 ---------------- */
  function confirmModal(title, text, action, extra = {}) {
    state.modalContext = extra;
    UI.modal({
      title,
      body: `<div class="notice">${text}</div>`,
      footer: `<button class="btn btn-outline" data-action="modal-close">取消</button>
               <button class="btn btn-primary" data-action="${action}">确认</button>`
    });
  }

  function formObject(form) {
    const data = {};
    new FormData(form).forEach((v, k) => { data[k] = typeof v === 'string' ? v.trim() : v; });
    // FormData 对同名 checkbox 只保留最后一个，多选项需单独收集
    form.querySelectorAll('input[type="checkbox"][name]').forEach((cb) => {
      if (!cb.name) return;
      if (!Array.isArray(data[cb.name])) data[cb.name] = [];
      if (cb.checked && !data[cb.name].includes(cb.value)) data[cb.name].push(cb.value);
    });
    return data;
  }

  function selectedIds() { return Array.from(state.selectedSims); }

  function openAcceptModal(ids) {
    const now = new Date(Date.now() + 8 * 3600000);
    const defaultTime = now.toISOString().slice(0, 16);
    state.acceptIds = ids;
    UI.modal({
      title: '验收完成登记',
      body: Views.modals.acceptWo({
        ids,
        defaultTime,
        defaultAcceptor: state.meta.user.name || ''
      })
    });
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取照片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('照片解析失败'));
        img.onload = () => {
          const max = 1280;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function voiceInput(name) {
    const ta = document.querySelector(`[name="${name}"]`);
    const hint = document.getElementById('voice-hint');
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      UI.toast('当前浏览器不支持语音识别，请手动输入', 'error');
      if (hint) hint.textContent = '已降级为手动输入，转写内容不会自动提交';
      if (ta) ta.focus();
      return;
    }
    const rec = new SR();
    rec.lang = 'zh-CN';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onstart = () => { if (hint) hint.textContent = '正在聆听…请说出司机反馈'; };
    rec.onresult = (e) => {
      const text = Array.from(e.results).map((r) => r[0].transcript).join('');
      if (ta) ta.value = ta.value ? `${ta.value.trim()}\n${text}` : text;
      if (hint) hint.textContent = '识别完成，内容可继续编辑';
      UI.toast('语音转写完成，请核对后提交', 'success');
    };
    rec.onerror = (e) => {
      if (hint) hint.textContent = '语音不可用，可直接手动输入';
      UI.toast(`语音识别失败（${e.error || '未知'}），请手动输入`, 'error');
    };
    rec.onend = () => { if (hint && hint.textContent.indexOf('正在') === 0) hint.textContent = '已结束聆听，可重试或手动输入'; };
    try { rec.start(); } catch (_) { UI.toast('无法启动语音识别，请手动输入', 'error'); }
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    window.addEventListener('hashchange', render);

    document.addEventListener('click', async (e) => {
      const el = e.target.closest('[data-action]');
      if (!el) return;
      const a = el.dataset.action;

      if (a === 'modal-mask') { if (e.target === el) UI.closeModal(); return; }
      if (a === 'modal-close') { UI.closeModal(); return; }
      if (a === 'upload-photo' || a === 'receive-submit') return;
      if (a === 'demo') {
        $('#login-phone').value = el.dataset.phone;
        $('#login-password').value = el.dataset.phone.slice(-6);
        $('#login-error').hidden = true;
        return;
      }
      if (a === 'nav') { navigate(el.dataset.route); return; }
      if (a === 'open-wo') { navigate(`workorders/${el.dataset.id}`); return; }
      if (a === 'new-wo') { navigate('workorders/new'); return; }
      if (a === 'zoom-photo') { UI.modal({ title: '现场照片', body: Views.modals.photoZoom(el.dataset.src), wide: true }); return; }
      if (a === 'page') {
        const key = state.route === 'simcards' ? 'sim' : state.route === 'profiles' ? 'profile' : 'wo';
        state.filters[key].page = Math.max(1, Number(el.dataset.page));
        render(); return;
      }
      if (a === 'wo-tab') { state.filters.wo.tab = el.dataset.tab; state.filters.wo.page = 1; render(); return; }
      if (a === 'sim-tab') { state.filters.sim.tab = el.dataset.tab; state.filters.sim.page = 1; render(); return; }
      if (a === 'wo-reset') {
        Object.assign(state.filters.wo, { tab: '', keyword: '', customer: '', category: '', status: '', doneFrom: '', doneTo: '', assigneeId: '', page: 1 });
        render(); return;
      }
      if (a === 'sim-reset') {
        Object.assign(state.filters.sim, { tab: '', keyword: '', enterprise: '', plateNo: '', cardType: '', holderId: '', page: 1 });
        render(); return;
      }
      if (a === 'logs-reset') {
        Object.assign(state.filters.logs, { code: '', action: '', actor: '', dateFrom: '', dateTo: '', page: 1 });
        render(); return;
      }
      if (a === 'change-password') {
        UI.modal({ title: '修改密码', body: Views.modals.password() }); return;
      }
      if (a === 'logout') {
        try { await Api.logout(); } catch (_) { /* ignore */ }
        Api.clearToken(); state.meta = null; location.hash = '#/dashboard'; showLogin(); return;
      }
      if (a === 'voice-input') { voiceInput(el.dataset.target); return; }
      if (a === 'fill-default-password') {
        const form = document.querySelector('[data-form="user-edit"]');
        if (form) {
          const phoneInput = form.querySelector('[name="phone"]');
          const phone = phoneInput && phoneInput.value.trim()
            ? phoneInput.value.trim() : String(el.dataset.phone);
          if (!/^1\d{10}$/.test(phone)) {
            UI.toast('请先填写正确的 11 位手机号', 'error');
            return;
          }
          const pwd = phone.slice(-6);
          form.querySelector('[name="password"]').value = pwd;
          form.querySelector('[name="confirmPassword"]').value = pwd;
          UI.toast('已按当前手机号填入初始密码（后 6 位），保存后生效', 'info');
        }
        return;
      }
      if (a === 'toggle-timeline') {
        const tl = document.getElementById('wo-timeline');
        if (tl) {
          const collapsed = tl.classList.toggle('collapsed');
          el.textContent = collapsed ? `展开全部 ${el.dataset.count} 条` : '收起';
        }
        return;
      }

      // 以下动作均需请求后端
      try {
        await handleAction(a, el);
      } catch (err) {
        UI.toast(err.message || '操作失败', 'error');
      }
    });

    document.addEventListener('change', async (e) => {
      const t = e.target;
      // 每页显示行数切换（工单管理 / SIM 卡管理）
      if (t.matches('[data-action="page-size"]')) {
        const key = state.route === 'simcards' ? 'sim' : 'wo';
        state.filters[key].pageSize = Math.min(100, Math.max(1, Number(t.value) || 20));
        state.filters[key].page = 1;
        render(); return;
      }
      if (t.matches('[data-action="upload-photo"]') && t.files && t.files.length) {
        const files = Array.from(t.files);
        const inModal = !!t.closest('#modal-root');
        try {
          UI.toast(`正在压缩并上传 ${files.length} 张照片…`);
          for (const file of files) {
            const image = await compressImage(file);
            await Api.post(`workorders/${t.dataset.id}/photos`, { image });
          }
          UI.toast(`成功上传 ${files.length} 张照片`, 'success');
          if (inModal) {
            // 修改弹窗内上传：只刷新照片区，保留弹窗里尚未保存的表单编辑
            const d = await Api.get(`workorders/${t.dataset.id}`);
            const strip = document.getElementById('modal-photo-strip');
            if (strip) strip.outerHTML = Views.photoStrip(d.id, d.photos, true, false, true);
          } else {
            await render();
          }
        } catch (err) { UI.toast(err.message || '照片上传失败', 'error'); }
        t.value = '';
        return;
      }
      if (t.matches('[data-action="sim-select-all"]')) {
        document.querySelectorAll('[data-sim-id]').forEach((cb) => {
          if (cb.disabled) return;
          cb.checked = t.checked;
          if (t.checked) state.selectedSims.add(Number(cb.dataset.simId));
          else state.selectedSims.delete(Number(cb.dataset.simId));
        });
        const counter = $('#sim-selected-count');
        if (counter) counter.textContent = selectedIds().length;
        return;
      }
      if (t.matches('[data-sim-id]')) {
        const id = Number(t.dataset.simId);
        if (t.checked) state.selectedSims.add(id); else state.selectedSims.delete(id);
        const counter = $('#sim-selected-count');
        if (counter) counter.textContent = selectedIds().length;
      }
      // 车牌失焦 / 值变化时自动带出车辆设备档案
      if (t.matches('[data-action="profile-lookup"]') && t.name === 'plate_no') {
        const plate = t.value.trim();
        if (!plate) return;
        try {
          const p = await Api.get(`vehicle-profiles/lookup${Api.qs({ plateNo: plate })}`);
          if (!p) { UI.toast('档案中没有该车牌，可手动填写，保存后自动沉淀为档案', 'info'); return; }
          const form = t.closest('form');
          if (!form) return;
          ['enterprise', 'operating_status', 'vehicle_type', 'device_type',
            'device_manufacturer', 'device_model', 'main_channels',
            'has_bsd', 'screen_size', 'hdd_capacity', 'storage_type', 'install_date'
          ].forEach((k) => {
            const input = form.querySelector(`[name="${k}"]`);
            if (input && p[k]) input.value = p[k];
          });
          // 关联适配：档案维护了 SIM 卡号时，带出卡号并提示卡类别 / 状态
          const simDisplay = form.querySelector('[name="sim_iccid_display"]');
          if (simDisplay) simDisplay.value = p.sim_iccid || '';
          if (p.simCard) {
            UI.toast(`已带出「${plate}」档案信息；关联 SIM ${p.simCard.iccid}（${p.simCard.card_type} · ${p.simCard.status}）`, 'success');
          } else if (p.sim_iccid) {
            UI.toast(`已带出「${plate}」档案信息；SIM 卡号 ${p.sim_iccid}（台账中未找到该卡）`, 'info');
          } else {
            UI.toast(`已带出「${plate}」的车辆与设备档案信息`, 'success');
          }
        } catch (err) { UI.toast(err.message || '档案查询失败', 'error'); }
      }
      // 档案编辑弹窗输入 SIM 卡号时，反查台账校验卡类别 / 状态，并反查是否已绑定其他车辆
      if (t.matches('[data-action="iccid-lookup"]')) {
        const iccid = t.value.trim();
        const form = t.closest('form');
        const hint = form ? form.querySelector('#iccid-lookup-hint') : null;
        if (!iccid) { if (hint) hint.textContent = ''; return; }
        try {
          const card = await Api.get(`simcards/lookup-by-iccid${Api.qs({ iccid })}`);
          const vehicle = await Api.get(`vehicle-profiles/lookup-by-iccid${Api.qs({ iccid })}`);
          if (!hint) return;
          if (card) {
            const bound = vehicle && vehicle.plate_no
              ? `，已绑定车辆 ${vehicle.plate_no}` : '，尚未绑定车辆';
            hint.style.color = '#067647';
            hint.textContent = `✓ 台账中存在该卡：${card.card_type}${card.card_size ? ' · ' + card.card_size : ''} · ${card.status}${bound}`;
          } else {
            hint.style.color = '#b54708';
            hint.textContent = `台账中暂无此卡号，保存档案不会自动建卡；请先在 SIM 卡管理入库。`;
          }
        } catch (err) { if (hint) { hint.style.color = '#b54708'; hint.textContent = err.message || '卡号校验失败'; } }
      }
    });

    document.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-form]');
      if (!form) return;
      e.preventDefault();
      const name = form.dataset.form;
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        await handleForm(name, form);
      } catch (err) {
        UI.toast(err.message || '提交失败', 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  /* ---------------- 点击动作 ---------------- */
  async function handleAction(a, el) {
    const id = el.dataset.id;
    switch (a) {
      case 'export-wo':
        await Api.downloadCsv(`workorders/export${Api.qs(buildWoParams())}`, `工单列表_${new Date().toISOString().slice(0, 10)}.csv`);
        UI.toast('工单列表已导出', 'success'); return;

      case 'export-sim':
        await Api.downloadCsv(`simcards/export${Api.qs(buildSimParams())}`, `SIM卡台账_${new Date().toISOString().slice(0, 10)}.csv`);
        UI.toast('SIM 卡台账已导出', 'success'); return;

      case 'claim': {
        await Api.post(`workorders/${id}/claim`);
        UI.toast('领取成功，工单已指派给您', 'success');
        await render(); return;
      }

      case 'share-wo': {
        const share = await Api.post(`workorders/${id}/share`);
        UI.modal({ title: '分享到技术运维群', body: Views.modals.shareWo(share), wide: true });
        return;
      }

      case 'delete-photo':
        confirmModal('删除现场照片', '删除后不可恢复，此操作会记入工单操作日志。', 'delete-photo-do',
          { woId: Number(id), photoId: Number(el.dataset.photoId) });
        return;

      case 'delete-photo-do': {
        const { woId, photoId } = state.modalContext;
        await Api.del(`workorders/${woId}/photos/${photoId}`);
        UI.closeModal(); UI.toast('照片已删除', 'success'); await render(); return;
      }

      case 'copy-share': {
        const box = document.getElementById('share-text');
        if (!box) return;
        try {
          await navigator.clipboard.writeText(box.value);
          UI.toast('派单文案已复制，可直接粘贴到技术运维群', 'success');
        } catch (_) {
          box.select();
          document.execCommand('copy');
          UI.toast('派单文案已复制', 'success');
        }
        return;
      }

      case 'edit-wo': {
        const d = await Api.get(`workorders/${id}`);
        UI.modal({ title: `修改工单 ${d.code}`, body: Views.modals.editWo(d, state.meta), wide: true }); return;
      }

      case 'cancel-wo':
        state.modalContext = { woId: Number(id) };
        UI.modal({ title: '作废工单', body: Views.modals.cancelWo() }); return;

      case 'no-visit':
        state.modalContext = { woId: Number(id) };
        UI.modal({ title: '不需要上门 · 结束工单', body: Views.modals.noVisit() }); return;

      case 'release-sim':
        confirmModal('解绑 SIM 卡', '解绑后该卡将回退为「已领用」，可重新用于本工单或其他工单。', 'release-sim-confirm', { woId: Number(id) }); return;

      case 'release-sim-confirm': {
        await Api.post(`workorders/${state.modalContext.woId}/release-sim`);
        UI.closeModal(); UI.toast('SIM 卡已解绑', 'success'); await render(); return;
      }

      case 'use-sim': {
        const input = $('#sim-last4');
        const last4 = input ? input.value.trim() : '';
        if (!/^[0-9A-Za-z]{4}$/.test(last4)) throw new Error('请输入 ICCID 后 4 位数字或字母');
        try {
          await Api.post(`workorders/${id}/use-sim`, { last4 });
          UI.toast('SIM 卡已绑定本工单', 'success');
          await render();
        } catch (err) {
          if (err.data && err.data.candidates) {
            const box = $('#sim-candidates');
            if (box) {
              box.innerHTML = `<div class="help-text">匹配到多张卡，请选定具体卡号：</div>` + err.data.candidates.map((c) =>
                `<button class="btn btn-outline btn-sm" data-action="use-sim-exact" data-id="${id}" data-iccid="${UI.esc(c.fullIccid)}">
                  ${UI.esc(c.iccid)} · ${UI.esc(c.cardType)}</button>`).join('');
            }
            UI.toast('后 4 位匹配到多张卡，请选择', 'error');
            return;
          }
          throw err;
        }
        return;
      }

      case 'use-sim-exact': {
        await Api.post(`workorders/${id}/use-sim`, { iccid: el.dataset.iccid });
        UI.toast('SIM 卡已绑定本工单', 'success'); await render(); return;
      }

      case 'sim-create': UI.modal({ title: 'SIM 卡采购入库', body: Views.modals.simCreate(state.meta), wide: true }); return;
      case 'sim-import': UI.modal({ title: '批量导入 SIM 卡', body: Views.modals.simImport(), wide: true }); return;

      case 'sim-issue': {
        const ids = selectedIds();
        if (!ids.length) throw new Error('请先勾选要领用的 SIM 卡');
        state.modalContext = { ids };
        UI.modal({ title: '登记领用', body: Views.modals.issue(state.meta, ids.length) }); return;
      }

      case 'sim-confirm-return': {
        let ids = selectedIds();
        if (!ids.length) ids = state.simList.filter((c) => c.pending_return).map((c) => c.id);
        if (!ids.length) throw new Error('当前没有待确认回收的 SIM 卡');
        state.modalContext = { ids };
        confirmModal('确认回收', `将把 ${ids.length} 张卡重新置为「在库」并清空领用人。`, 'sim-confirm-return-do', { ids }); return;
      }

      case 'sim-confirm-return-do': {
        const r = await Api.post('simcards/confirm-return', { ids: state.modalContext.ids });
        UI.closeModal(); UI.toast(`已确认回收 ${r.count} 张卡`, 'success'); await render(); return;
      }

      case 'sim-cancel': {
        let ids = selectedIds();
        if (!ids.length) ids = state.simList.filter((c) => c.status === '在库' || c.status === '已领用').map((c) => c.id);
        if (!ids.length) throw new Error('请先勾选要停用的 SIM 卡');
        state.modalContext = { ids };
        UI.modal({ title: '停用登记', body: Views.modals.cancelSim(ids.length) }); return;
      }

      case 'sim-cancel-one':
        state.modalContext = { ids: [Number(id)] };
        UI.modal({ title: '停用登记', body: Views.modals.cancelSim(1) }); return;

      case 'sim-restore': {
        let ids = selectedIds();
        if (!ids.length) ids = state.simList.filter((c) => c.status === '已停用').map((c) => c.id);
        if (!ids.length) throw new Error('请先勾选要恢复的「已停用」SIM 卡');
        confirmModal('恢复启用', `将把选中的 ${ids.length} 张「已停用」卡重新启用为「在库」。`, 'sim-restore-do', { ids }); return;
      }

      case 'sim-restore-one':
        confirmModal('恢复启用', '将该「已停用」的卡重新启用为「在库」。', 'sim-restore-do', { ids: [Number(id)] }); return;

      case 'sim-restore-do': {
        let done = 0;
        for (const sid of state.modalContext.ids) {
          try { await Api.post('simcards/restore', { id: sid }); done += 1; }
          catch (err) { UI.toast(`卡 ${sid}：${err.message}`, 'error'); }
        }
        UI.closeModal(); UI.toast(`已恢复 ${done} 张 SIM 卡`, 'success'); await render(); return;
      }

      case 'sim-delete': {
        let ids = selectedIds();
        if (!ids.length) throw new Error('请先勾选要删除的 SIM 卡');
        confirmModal('删除 SIM 卡', `将永久删除选中的 ${ids.length} 张卡及其台账记录（用于卡片故障、不再保留台账的场景），此操作不可恢复。`, 'sim-delete-do', { ids }); return;
      }

      case 'sim-delete-one':
        confirmModal('删除 SIM 卡', '将永久删除该卡及其台账记录（卡片故障时使用），此操作不可恢复。', 'sim-delete-do', { ids: [Number(id)] }); return;

      case 'sim-delete-do': {
        const r = await Api.post('simcards/delete', { ids: state.modalContext.ids });
        UI.closeModal(); UI.toast(`已删除 ${r.count} 张 SIM 卡`, 'success'); await render(); return;
      }

      case 'sim-return': {
        const ids = state.simList.filter((c) => c.status === '已领用' && c.holder_id === state.meta.user.id && !c.pending_return).map((c) => c.id);
        if (!ids.length) throw new Error('您当前没有可交回的未使用 SIM 卡');
        confirmModal('交回 SIM 卡', `将把 ${ids.length} 张未使用的卡标记为「待确认回收」，客服确认后重新入库。`, 'sim-return-do', { ids }); return;
      }

      case 'sim-return-one':
        confirmModal('交回 SIM 卡', '交回后需由客服确认回收，卡片才会重新入库。', 'sim-return-do', { ids: [Number(id)] }); return;

      case 'sim-return-do': {
        const r = await Api.post('simcards/return', { ids: state.modalContext.ids });
        UI.closeModal(); UI.toast(`已提交交回 ${r.count} 张卡`, 'success'); await render(); return;
      }

      case 'user-create': UI.modal({ title: '新增人员', body: Views.modals.userCreate(), wide: true }); return;

      case 'user-edit': {
        const target = (state.userList || []).find((u) => u.id === Number(id));
        if (!target) throw new Error('未找到该人员信息，请刷新页面后重试');
        UI.modal({ title: `编辑人员 · ${target.name}`, body: Views.modals.userEdit(target), wide: true }); return;
      }
      case 'dict-create': UI.modal({ title: '新增字典项', body: Views.modals.dictCreate(), wide: true }); return;

      case 'dict-edit':
        UI.modal({
          title: '修改字典取值',
          body: Views.modals.dictEdit({ id: Number(id), value: el.dataset.value })
        }); return;

      case 'dict-delete':
        confirmModal('删除字典项',
          `确定删除「${UI.esc(el.dataset.value)}」吗？若该取值已被工单或 SIM 卡使用，系统会拒绝删除，可改用「改名」。`,
          'dict-delete-do', { dictId: Number(id) }); return;

      case 'dict-delete-do': {
        await Api.del(`dicts/${state.modalContext.dictId}`);
        UI.closeModal(); UI.toast('字典项已删除', 'success'); await render(); return;
      }

      case 'user-toggle': {
        const active = el.dataset.active === '1';
        confirmModal(active ? '停用账号' : '启用账号',
          active ? '停用后该账号立即无法登录；若其为安装工程师，名下待处理工单将自动退回公共待处理池。' : '启用后该账号可重新登录。',
          'user-toggle-do', { userId: Number(id), active: !active }); return;
      }

      case 'user-toggle-do': {
        const r = await Api.post(`users/${state.modalContext.userId}/toggle`, { active: state.modalContext.active });
        UI.closeModal();
        UI.toast(r.returnedWorkorders ? `操作成功，${r.returnedWorkorders} 张待处理工单已退回公共池` : '操作成功', 'success');
        await render(); return;
      }

      /* ---------- 批量 / 单条验收 ---------- */
      case 'batch-accept': {
        const ids = Array.from(document.querySelectorAll('input[data-wo-id]:checked')).map((cb) => Number(cb.dataset.woId));
        if (!ids.length) throw new Error('请先勾选要验收的工单（仅已完成 / 已关闭可勾选）');
        openAcceptModal(ids);
        return;
      }

      case 'accept-wo': {
        openAcceptModal([Number(id)]);
        return;
      }

      /* ---------- 车辆设备档案 ---------- */
      case 'profile-create':
        UI.modal({ title: '新增车辆设备档案', body: Views.modals.profileEdit(null, state.meta), wide: true }); return;

      case 'profile-edit': {
        const target = (state.profileList || []).find((p) => p.id === Number(id));
        if (!target) throw new Error('未找到该档案，请刷新页面后重试');
        UI.modal({ title: `编辑档案 · ${target.plate_no}`, body: Views.modals.profileEdit(target, state.meta), wide: true }); return;
      }

      case 'profile-delete':
        confirmModal('删除车辆档案',
          `确定删除「${UI.esc(el.dataset.plate)}」的档案吗？删除后录入工单时不再自动带出，历史工单不受影响。`,
          'profile-delete-do', { profileId: Number(id) }); return;

      case 'profile-delete-do': {
        await Api.del(`vehicle-profiles/${state.modalContext.profileId}`);
        UI.closeModal(); UI.toast('档案已删除', 'success'); await render(); return;
      }

      case 'profile-import':
        UI.modal({ title: '批量导入车辆设备档案', body: Views.modals.profileImport(), wide: true }); return;

      case 'profile-export':
        await Api.downloadCsv('vehicle-profiles/export', `车辆设备档案_${new Date().toISOString().slice(0, 10)}.csv`);
        UI.toast('车辆设备档案已导出', 'success'); return;

      case 'staff-finish': {
        const d = await Api.get(`workorders/${id}`);
        UI.modal({ title: `处理结束 · ${d.code}`, body: Views.modals.staffFinish(d), wide: true }); return;
      }

      /* ---------- 权限分配 ---------- */
      case 'perm-edit': {
        const catalog = state.permCatalog;
        const target = catalog && catalog.users.find((u) => u.id === Number(id));
        if (!target) throw new Error('未找到该账号，请刷新页面后重试');
        state.modalPermName = target.name;
        UI.modal({ title: `分配权限 · ${target.name}`, body: Views.modals.permEdit(target, catalog), wide: true }); return;
      }

      default: return;
    }
  }

  /* ---------------- 表单提交 ---------------- */
  async function handleForm(name, form) {
    const data = formObject(form);
    switch (name) {
      case 'login': {
        const errBox = $('#login-error');
        errBox.hidden = true;
        try {
          const r = await Api.login(data.phone, data.password);
          Api.setToken(r.token);
          await refreshMeta();
          showApp();
          location.hash = '#/dashboard';
          await render();
          if (r.user.mustChange) {
            UI.modal({
              title: '安全提示',
              body: `<div class="notice">当前使用的是初始密码（手机号后 6 位），建议立即修改。</div>`,
              footer: `<button class="btn btn-outline" data-action="modal-close">稍后再说</button>
                       <button class="btn btn-primary" data-action="modal-change-password">立即修改</button>`
            });
          }
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
        return;
      }

      case 'modal-change-password':
        UI.modal({ title: '修改密码', body: Views.modals.password() }); return;

      case 'password': {
        if (data.newPassword !== data.confirmPassword) throw new Error('两次输入的新密码不一致');
        await Api.post('auth/password', { oldPassword: data.oldPassword, newPassword: data.newPassword });
        UI.closeModal(); UI.toast('密码修改成功', 'success'); await refreshMeta(); return;
      }

      case 'wo-filter':
        Object.assign(state.filters.wo, data, { page: 1 });
        await render(); return;

      case 'wo-create': {
        const r = await Api.post('workorders', data);
        UI.toast(`工单 ${r.code} 创建成功`, 'success');
        navigate(`workorders/${r.id}`);
        if (['客服', '系统管理员'].includes(state.meta.user.role)) {
          try {
            const share = await Api.post(`workorders/${r.id}/share`);
            UI.modal({ title: '分享到技术运维群', body: Views.modals.shareWo(share), wide: true });
          } catch (err) {
            UI.toast('工单已创建，分享文案可稍后在详情页生成', 'info');
          }
        }
        return;
      }

      case 'wo-edit': {
        await Api.patch(`workorders/${form.dataset.id}`, data);
        UI.closeModal(); UI.toast('工单已更新', 'success'); await render(); return;
      }

      case 'wo-cancel': {
        await Api.post(`workorders/${state.modalContext.woId}/cancel`, { reason: data.reason });
        UI.closeModal(); UI.toast('工单已作废', 'success'); await render(); return;
      }

      case 'wo-feedback': {
        const payload = { feedback: data.feedback };
        if (data.fault_types) payload.fault_types = data.fault_types;
        if (data.fault_other_remark !== undefined) payload.fault_other_remark = data.fault_other_remark;
        await Api.post(`workorders/${form.dataset.id}/receive`, payload);
        UI.toast('已接收工单，状态：已接收任务', 'success'); await render(); return;
      }

      case 'wo-accept': {
        const r = await Api.post('workorders/accept', {
          ids: state.acceptIds,
          accepted_at: data.accepted_at,
          acceptor: data.acceptor
        });
        UI.closeModal();
        const skippedNote = r.skipped && r.skipped.length ? `，${r.skipped.length} 条跳过（${r.skipped.map((s) => s.reason).join('、')}）` : '';
        UI.toast(`已验收 ${r.accepted} 条工单${skippedNote}`, r.accepted ? 'success' : 'error');
        await render(); return;
      }

      case 'wo-novisit': {
        await Api.post(`workorders/${state.modalContext.woId}/close`, { process_note: data.process_note });
        UI.closeModal(); UI.toast('工单已结束（无需上门）', 'success'); await render(); return;
      }

      case 'wo-complete': {
        await Api.post(`workorders/${form.dataset.id}/complete`, {
          onsite_check_desc: data.onsite_check_desc,
          used_parts: data.used_parts,
          process_note: data.process_note
        });
        UI.toast('工单已完成', 'success'); await render(); return;
      }

      case 'staff-finish': {
        await Api.post(`workorders/${form.dataset.id}/staff-finish`, {
          onsite_check_desc: data.onsite_check_desc,
          used_parts: data.used_parts,
          process_note: data.process_note
        });
        UI.closeModal(); UI.toast('工单已处理结束，可进行验收', 'success'); await render(); return;
      }

      case 'sim-filter':
        Object.assign(state.filters.sim, data, { page: 1 });
        await render(); return;

      case 'logs-filter':
        Object.assign(state.filters.logs, data, { page: 1 });
        await render(); return;

      case 'sim-create': {
        await Api.post('simcards', data);
        UI.closeModal(); UI.toast('SIM 卡已入库', 'success'); await render(); return;
      }

      case 'sim-import': {
        const lines = String(data.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (!lines.length) throw new Error('请粘贴要导入的卡数据');
        const cards = lines.map((line) => {
          const cols = line.split(/[,\t，]/).map((c) => c.trim());
          return {
            iccid: cols[0], card_type: cols[1], imei: cols[2] || null,
            carrier: cols[3] || null, batch_no: cols[4] || null,
            card_vendor: cols[5] || null,
            card_size: cols[6] || null,
            purchase_date: data.purchase_date || undefined
          };
        });
        const r = await Api.post('simcards/import', { cards });
        UI.closeModal(); UI.toast(`成功导入 ${r.count} 张 SIM 卡`, 'success'); await render(); return;
      }

      case 'sim-issue': {
        const r = await Api.post('simcards/issue', { ids: state.modalContext.ids, holderId: Number(data.holderId) });
        UI.closeModal(); UI.toast(`已登记 ${r.count} 张卡领用给 ${r.holderName}`, 'success'); await render(); return;
      }

      case 'sim-cancel': {
        let done = 0;
        for (const sid of state.modalContext.ids) {
          try { await Api.post('simcards/cancel', { id: sid, reason: data.reason }); done += 1; }
          catch (err) { UI.toast(`卡 ${sid}：${err.message}`, 'error'); }
        }
        UI.closeModal(); UI.toast(`已停用 ${done} 张 SIM 卡`, 'success'); await render(); return;
      }

      case 'user-create': {
        await Api.post('users', data);
        UI.closeModal(); UI.toast('账号已创建，初始密码为手机号后 6 位', 'success'); await render(); return;
      }

      case 'user-edit': {
        if (data.password && data.password !== data.confirmPassword) throw new Error('两次输入的新密码不一致');
        const payload = { phone: data.phone, name: data.name, role: data.role };
        if (data.password) payload.password = data.password;
        const r = await Api.patch(`users/${form.dataset.id}`, payload);
        UI.closeModal();
        const what = r.changed.length ? `已更新：${r.changed.join('、')}` : '没有需要更新的字段';
        const extra = r.sessionsCleared ? ` · 已失效 ${r.sessionsCleared} 个旧会话` : '';
        const returned = r.returnedWorkorders ? ` · ${r.returnedWorkorders} 张待处理工单退回公共池` : '';
        UI.toast(`${what}${extra}${returned}`, 'success');
        await render(); return;
      }

      case 'dict-create': {
        await Api.post('dicts', data);
        UI.closeModal(); UI.toast('字典项已新增', 'success'); await render(); return;
      }

      case 'dict-edit': {
        const r = await Api.patch(`dicts/${form.dataset.id}`, { value: data.value });
        UI.closeModal();
        UI.toast(r.updatedRecords ? `已改名，并同步更新 ${r.updatedRecords} 条历史记录` : '字典取值已更新', 'success');
        await render(); return;
      }

      case 'profile-filter':
        Object.assign(state.filters.profile, data, { page: 1 });
        await render(); return;

      case 'profile-save': {
        const payload = { ...data };
        const r = form.dataset.id
          ? await Api.patch(`vehicle-profiles/${form.dataset.id}`, payload)
          : await Api.post('vehicle-profiles', payload);
        UI.closeModal();
        UI.toast(form.dataset.id ? '档案已更新' : '档案已新增', 'success');
        await render(); return;
      }

      case 'profile-import': {
        const lines = String(data.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (!lines.length) throw new Error('请粘贴要导入的档案数据');
        const r = await Api.post('vehicle-profiles/import', { text: lines.join('\n') });
        UI.closeModal();
        UI.toast(`导入完成：新增 ${r.imported} 条，更新 ${r.updated} 条`, 'success');
        await render(); return;
      }

      case 'user-permissions': {
        const perms = Array.isArray(data.permissions) ? data.permissions : [];
        await Api.patch(`users/${form.dataset.id}/permissions`, { permissions: perms });
        UI.closeModal();
        UI.toast(`已保存「${state.modalPermName || '该账号'}」的权限分配（${perms.length} 项）`, 'success');
        await render(); return;
      }

      default: return;
    }
  }

  // 模态框中的「立即修改」按钮
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action="modal-change-password"]');
    if (el) UI.modal({ title: '修改密码', body: Views.modals.password() });
  });

  document.addEventListener('DOMContentLoaded', boot);
})();
