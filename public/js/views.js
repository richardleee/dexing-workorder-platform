/* 通用 UI 工具 + 页面 HTML 模板（所有动态内容均做 HTML 转义） */
window.UI = (function () {
  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function dt(v) {
    if (!v) return '—';
    const t = new Date(new Date(v).getTime() + 8 * 3600000);
    return Number.isNaN(t.getTime()) ? '—' : t.toISOString().slice(0, 16).replace('T', ' ');
  }
  function date(v) { return dt(v).slice(0, 10); }
  function truncate(s, n = 34) {
    const str = String(s || '');
    return str.length > n ? `${str.slice(0, n)}…` : str;
  }
  const woClass = {
    '待处理': 'tag-wait', '已接收任务': 'tag-received', '已完成': 'tag-done',
    '已关闭': 'tag-closed', '已取消': 'tag-cancel', '已验收': 'tag-done'
  };
  const simClass = { '在库': 'tag-stock', '已领用': 'tag-issued', '使用中': 'tag-using', '已使用': 'tag-used', '已停用': 'tag-void' };
  function woTag(s) { return `<span class="tag ${woClass[s] || 'tag-closed'}">${esc(s)}</span>`; }
  function simTag(s) { return `<span class="tag ${simClass[s] || 'tag-closed'}">${esc(s)}</span>`; }
  function empty(text = '暂无数据') {
    return `<div class="empty"><span class="empty-icon">▤</span>${esc(text)}</div>`;
  }
  function pagination(page, pageSize, total, sizes = null) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const sizeSelect = Array.isArray(sizes) && sizes.length
      ? `<label class="page-size">每页
          <select class="select input-sm" data-action="page-size">${sizes.map((n) =>
            `<option value="${n}" ${Number(n) === Number(pageSize) ? 'selected' : ''}>${n}</option>`).join('')}
          </select> 条</label>`
      : '';
    return `<div class="pagination compact-pager">
      <span>共 <b>${total}</b> 条 · 第 ${page}/${pages} 页</span>
      ${sizeSelect}
      <div class="pager">
        <button class="btn btn-outline btn-sm" data-action="page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
        <button class="btn btn-outline btn-sm" data-action="page" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>
      </div>
    </div>`;
  }
  function toast(message, type = 'info') {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }
  function modal({ title, body, footer = '', wide = false }) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-mask" data-action="modal-mask">
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head"><h3>${esc(title)}</h3><button class="modal-close" data-action="modal-close" aria-label="关闭">×</button></div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
      </div>
    </div>`;
  }
  function closeModal() { document.getElementById('modal-root').innerHTML = ''; }
  function option(list, current, placeholder = '全部') {
    const head = placeholder ? `<option value="">${esc(placeholder)}</option>` : '';
    return head + list.map((v) => {
      const value = typeof v === 'object' ? v.value : v;
      const label = typeof v === 'object' ? v.label : v;
      return `<option value="${esc(value)}" ${String(value) === String(current || '') ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }
  function field(label, name, opts = {}) {
    const { type = 'text', value = '', required = false, placeholder = '', span = false,
      options = null, rows = 0, help = '', attrs = '', compact = false } = opts;
    const cls = compact ? ' input-sm' : '';
    let control;
    if (options) {
      control = `<select class="select${cls}" name="${esc(name)}" ${required ? 'required' : ''}>${option(options, value, opts.placeholder === undefined ? '请选择' : opts.placeholder)}</select>`;
    } else if (rows) {
      control = `<textarea class="textarea${cls}" name="${esc(name)}" rows="${rows}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''}>${esc(value)}</textarea>`;
    } else {
      control = `<input class="input${cls}" type="${esc(type)}" name="${esc(name)}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${attrs}>`;
    }
    const spanClass = span === 3 ? 'span-3' : span ? 'span-2' : '';
    return `<label class="field ${spanClass}">
      <span class="field-label">${esc(label)}${required ? '<span class="req">*</span>' : ''}</span>
      ${control}${help ? `<div class="help-text">${esc(help)}</div>` : ''}
    </label>`;
  }
  function checkboxes(label, name, options, selected = [], opts = {}) {
    const { span = false, compact = false, help = '' } = opts;
    const values = Array.isArray(selected) ? selected : [];
    const boxes = options.map((v) => {
      const checked = values.includes(v) ? 'checked' : '';
      return `<label class="check-item"><input type="checkbox" class="checkbox" name="${esc(name)}" value="${esc(v)}" ${checked}>${esc(v)}</label>`;
    }).join('');
    const spanClass = span === 3 ? 'span-3' : span ? 'span-2' : '';
    return `<div class="field ${spanClass}">
      <span class="field-label">${esc(label)}</span>
      <div class="check-grid${compact ? ' input-sm' : ''}">${boxes}</div>
      ${help ? `<div class="help-text">${esc(help)}</div>` : ''}
    </div>`;
  }
  /** 现场照片双入口：拍照（capture 调摄像头） / 从相册选择（无 capture，可多选） */
  function photoPicker(woId) {
    return `<label class="photo-upload" title="调用摄像头拍照"><input type="file" accept="image/*" capture="environment" data-action="upload-photo" data-id="${esc(woId)}"><span>拍照</span></label>
      <label class="photo-upload" title="从手机相册选择照片"><input type="file" accept="image/*" multiple data-action="upload-photo" data-id="${esc(woId)}"><span>从相册选择</span></label>`;
  }
  return { esc, dt, date, truncate, woTag, simTag, empty, pagination, toast, modal, closeModal, option, field, checkboxes, photoPicker };
})();

window.Views = (function () {
  const E = UI.esc;
  const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);

  /** 现场照片区：缩略图 + 拍照/从相册选择双入口。manage=可上传，remove=可删除 */
  function photoStrip(woId, photos, manage, remove = false, inModal = false) {
    const items = (photos || []).length
      ? photos.map((p) => `<div class="photo-item">
          <img src="${E(p.url)}" alt="现场照片" data-action="zoom-photo" data-src="${E(p.url)}">
          ${remove ? `<button type="button" class="photo-del" data-action="delete-photo" data-id="${E(woId)}" data-photo-id="${E(p.id)}" title="删除误传照片">×</button>` : ''}
        </div>`).join('')
      : '<span class="muted">暂无现场照片</span>';
    const picker = manage ? UI.photoPicker(woId) : '';
    if (inModal) return `<div class="photo-strip" id="modal-photo-strip">${items}${picker}</div>`;
    return `<div class="photo-strip">${items}${picker}</div>`;
  }
  const OPERATING_STATUS = ['正常', '注销', '过户'];
  const VEHICLE_TYPES = ['客运', '危运', '渣土车', '搅拌车', '普货'];
  const FAULT_TYPES = [
    '主机故障', '显示屏故障', '录像通道故障', '流量卡故障',
    '硬盘故障', '司机卡故障', '盲区故障', '天线故障'
  ];
  const STORAGE_TYPES = ['固态', '机械', 'SD 卡'];

  /* ---------------- 工作台 ---------------- */
  function dashboard(meta, stats) {
    const u = meta.user;
    const o = meta.overview;
    const w = stats.workorders;
    const s = stats.simCards;
    const isEng = u.role === '安装工程师';
    const cards = isEng ? [
      { label: '指派给我的待处理', value: o.myPending, foot: '需要尽快联系司机', cls: 'warn', route: 'workorders' },
      { label: '我处理中的工单', value: o.myProcessing, foot: '状态：已接收任务', cls: 'accent', route: 'workorders' },
      { label: '公共待处理池', value: o.publicPool, foot: '可自主领取', cls: 'link', route: 'workorders' },
      { label: '我名下可用 SIM 卡', value: meta.mySims.length, foot: '状态：已领用', cls: 'ok', route: 'simcards' }
    ] : [
      { label: '待处理工单', value: w.byStatus['待处理'] || 0, foot: `其中公共池 ${w.pendingPool} 单`, cls: 'warn', route: 'workorders' },
      { label: '工单总数', value: w.total, foot: `已完成 / 已关闭 ${w.done} 单`, cls: 'accent', route: 'workorders' },
      { label: '完成率', value: `${w.completionRate}%`, foot: `平均处理 ${w.avgProcessHours} 小时`, cls: 'ok', route: 'stats' },
      { label: 'SIM 卡在库', value: s.byStatus['在库'] || 0, foot: `待确认回收 ${s.pendingReturn} 张`, cls: 'link', route: 'simcards' }
    ];
    const bars = Object.entries(w.byStatus).map(([k, v]) => `
      <div class="bar-row"><span class="bar-label">${E(k)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${w.total ? Math.round(v / w.total * 100) : 0}%"></span></span>
        <span class="bar-value">${v}</span></div>`).join('') || UI.empty('暂无工单数据');
    const recent = stats.recent.length ? `<table class="data table-compact"><thead><tr>
        <th>工单编号</th><th>企业</th><th>状态</th><th>处理工程师</th><th>完成 / 关闭时间</th>
      </tr></thead><tbody>${stats.recent.map((r) => `<tr>
        <td data-label="工单编号" class="mono">${E(r.code)}</td>
        <td data-label="企业">${E(UI.truncate(r.enterprise, 18))}</td>
        <td data-label="状态">${UI.woTag(r.status)}</td>
        <td data-label="处理工程师">${E(r.assignee_name || '公共池')}</td>
        <td data-label="完成时间" class="muted">${UI.dt(r.completed_at || r.closed_at)}</td>
      </tr>`).join('')}</tbody></table>` : UI.empty();

    return `<div class="page-head compact-head">
      <div><h2>工作台</h2><p>${E(u.name)}，${E(new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }))} · 欢迎回来</p></div>
      <div class="btn-row">
        <button class="btn btn-outline" data-action="nav" data-route="workorders">工单列表</button>
        ${isEng ? '' : '<button class="btn btn-primary" data-action="new-wo">+ 录入工单</button>'}
      </div>
    </div>
    <div class="stat-grid">${cards.map((c) => `
      <div class="stat-card ${E(c.cls)} ${c.cls === 'link' ? 'link' : ''}" ${c.cls === 'link' ? `data-action="nav" data-route="${E(c.route)}"` : ''}>
        <div class="label">${E(c.label)}</div><div class="value">${E(c.value)}</div><div class="foot">${E(c.foot)}</div>
      </div>`).join('')}</div>
    <div class="two-col">
      <div class="card"><div class="card-head"><h3>工单状态分布</h3><span class="sub">共 ${w.total} 单</span></div><div class="card-body">${bars}</div></div>
      <div class="card"><div class="card-head"><h3>SIM 卡状态概览</h3><span class="sub">共 ${s.total} 张</span></div>
        <div class="card-body">${Object.entries(s.byStatus).map(([k, v]) => `
          <div class="bar-row"><span class="bar-label">${E(k)}</span>
            <span class="bar-track"><span class="bar-fill" style="width:${s.total ? Math.round(v / s.total * 100) : 0}%;background:#4e7fe0"></span></span>
            <span class="bar-value">${v}</span></div>`).join('') || UI.empty('暂无 SIM 卡数据')}
          <div class="divider"></div>
          <div class="muted" style="font-size:12.5px">待确认回收 ${s.pendingReturn} 张 · 平均处理时长 ${w.avgProcessHours} 小时</div>
        </div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h3>最近工单</h3><span class="sub">最新 8 条</span></div>${recent}</div>`;
  }

  /* ---------------- 工单列表（紧凑：工具栏 + 单行筛选 + 密行表格） ---------------- */
  const woTabs = [
    { key: '', label: '全部工单' }, { key: 'pending', label: '待处理' },
    { key: 'public', label: '公共待处理池' }, { key: 'mine', label: '我负责的' },
    { key: 'done', label: '已完成 / 已关闭' }
  ];
  function workorders(state, data, meta) {
    const f = state.filters.wo;
    const isStaff = ['客服', '系统管理员'].includes(meta.user.role);
    return `<div class="page-head compact-head">
      <div><h2>工单管理</h2><p>按完成日期、客户姓名、类别等条件检索，支持导出 CSV</p></div>
      <div class="btn-row">
        ${isStaff ? '<button class="btn btn-outline btn-sm" data-action="batch-accept">验收完成</button>' : ''}
        ${isStaff ? '<button class="btn btn-outline btn-sm" data-action="export-wo">导出 CSV</button>' : ''}
        ${isStaff ? '<button class="btn btn-primary btn-sm" data-action="new-wo">+ 录入工单</button>' : ''}
      </div>
    </div>
    <div class="card wo-panel">
      <div class="wo-toolbar">
        <div class="tabs inline-tabs">${woTabs.map((t) => `<button class="tab ${f.tab === t.key ? 'active' : ''}" data-action="wo-tab" data-tab="${E(t.key)}">${E(t.label)}</button>`).join('')}</div>
        <span class="wo-count">共 ${data.total} 条</span>
      </div>
      <form class="wo-filter-row" data-form="wo-filter">
        <input class="input input-sm" name="keyword" placeholder="编号 / 企业 / 车牌 / 司机" value="${E(f.keyword)}">
        <input class="input input-sm" name="customer" placeholder="客户姓名" value="${E(f.customer)}">
        <select class="select input-sm" name="category">${UI.option(meta.categories || ['新装', '维护'], f.category, '全部类别')}</select>
        <select class="select input-sm" name="status">${UI.option(['待处理', '已接收任务', '已完成', '已关闭', '已验收', '已取消'], f.status, '全部状态')}</select>
        <span class="date-range"><span>完成日期</span>
          <input class="input input-sm" type="date" name="doneFrom" value="${E(f.doneFrom)}">
          <i>~</i>
          <input class="input input-sm" type="date" name="doneTo" value="${E(f.doneTo)}">
        </span>
        <select class="select input-sm" name="assigneeId">${UI.option(meta.engineers.map((e) => ({ value: e.id, label: e.name })), f.assigneeId, '全部工程师')}</select>
        <button type="submit" class="btn btn-primary btn-sm">查询</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="wo-reset">重置</button>
      </form>
      <div class="table-wrap">${data.list.length ? `<table class="data table-compact"><thead><tr>
        ${isStaff ? '<th class="cell-check" style="width:36px"></th>' : ''}
        <th>工单编号</th><th>日期 / 类别</th><th>企业 / 车牌</th><th>运营 / 车辆</th><th>司机 / 客户</th><th>运维需求</th>
        <th>状态</th><th>派单 / 验收</th><th>SIM</th><th>操作</th>
      </tr></thead><tbody>${data.list.map((r) => `<tr>
        ${isStaff ? `<td class="cell-check"><input type="checkbox" class="checkbox" data-wo-id="${r.id}" ${['已完成', '已关闭'].includes(r.status) ? '' : 'disabled'}></td>` : ''}
        <td data-label="工单编号"><div class="cell-title mono">${E(r.code)}</div><div class="cell-sub">${E(r.device_type)}</div></td>
        <td data-label="日期 / 类别">${E(r.order_date)}<div class="cell-sub">${E(r.category)}</div></td>
        <td data-label="企业 / 车牌"><div class="cell-title">${E(UI.truncate(r.enterprise, 16))}</div><div class="cell-sub mono">${E(r.plate_no)}</div></td>
        <td data-label="运营 / 车辆">${E(r.operating_status || '—')}<div class="cell-sub">${E(r.vehicle_type || '—')}</div></td>
        <td data-label="司机 / 客户">${E(r.driver_name || '—')}<div class="cell-sub">${E(r.customer_contact || '—')} · ${E(r.driver_phone || '—')}</div></td>
        <td data-label="运维需求" class="muted">${E(UI.truncate(r.requirement || r.remark, 24))}</td>
        <td data-label="状态">${UI.woTag(r.status)}</td>
        <td data-label="派单 / 验收">${r.assignee_kind === 'self' ? '客户自行维护'
          : r.assignee_kind === 'remote' ? `异地技术${r.remote_note ? `（${E(UI.truncate(r.remote_note, 8))}）` : ''}`
            : r.assignee_name ? E(r.assignee_name) : '<span class="tag tag-public">公共池</span>'}
          ${r.accepted_at ? `<div class="cell-sub">已验收 · ${E(r.acceptor || '—')}</div>` : ''}</td>
        <td data-label="SIM" class="mono">${r.sim_iccid ? E(r.sim_iccid.slice(-4)) : '—'}</td>
        <td class="actions">
          <button class="btn btn-outline btn-sm" data-action="open-wo" data-id="${r.id}">详情</button>
          ${meta.user.role === '安装工程师' && !r.assignee_id && r.status === '待处理'
            ? `<button class="btn btn-primary btn-sm" data-action="claim" data-id="${r.id}">领取</button>` : ''}
        </td>
      </tr>`).join('')}</tbody></table>` : UI.empty('没有符合条件的工单')}</div>
      ${UI.pagination(data.page, data.pageSize, data.total, [20, 50, 100])}
    </div>`;
  }

  /* ---------------- 工单录入（三列紧凑，一屏可填完） ---------------- */
  function workorderNew(meta) {
    const assigneeOptions = [
      { value: '', label: '不指定（进入公共待处理池）' },
      { value: 'self', label: '客户自行维护' },
      { value: 'remote', label: '异地技术' }
    ].concat(meta.engineers.map((e) => ({
      value: `engineer:${e.id}`, label: `${e.name}（${e.phone}）`
    })));
    const statusOptions = meta.dicts.operatingStatus && meta.dicts.operatingStatus.length
      ? meta.dicts.operatingStatus : OPERATING_STATUS;
    const vehicleOptions = meta.dicts.vehicleType && meta.dicts.vehicleType.length
      ? meta.dicts.vehicleType : VEHICLE_TYPES;
    const faultOptions = meta.dicts.faultType && meta.dicts.faultType.length
      ? meta.dicts.faultType : FAULT_TYPES;
    return `<div class="page-head compact-head">
      <div><h2>录入工单</h2><p>带 <span style="color:#d92d20">*</span> 为必填项；司机信息可留空；编号按当日顺序自动生成</p></div>
      <button class="btn btn-outline btn-sm" data-action="nav" data-route="workorders">返回列表</button>
    </div>
    <div class="card"><div class="card-body compact-body">
      <form data-form="wo-create" class="form-grid three-col compact-form">
        ${UI.field('工单日期', 'order_date', { type: 'date', value: today(), required: true, compact: true })}
        ${UI.field('工单类别', 'category', { options: meta.categories || ['新装', '维护'], value: '新装', required: true, placeholder: '', compact: true })}
        ${UI.field('派单方式', 'assignee_target', { options: assigneeOptions, value: '', placeholder: '', compact: true })}
        ${UI.field('异地技术备注', 'remote_note', { compact: true, placeholder: '选择异地技术时必填' })}
        ${UI.field('企业名称', 'enterprise', { required: true, placeholder: '请输入企业全称', compact: true })}
        ${UI.field('车牌号码', 'plate_no', {
          required: true, placeholder: '如 粤BD12345', compact: true,
          attrs: 'data-action="profile-lookup"', help: '输入档案中已有车牌可自动带出车辆与设备信息'
        })}
        ${UI.field('设备类别', 'device_type', { options: meta.dicts.deviceType, value: meta.dicts.deviceType[0] || '', required: true, placeholder: '', compact: true })}
        ${UI.field('司机姓名（选填）', 'driver_name', { placeholder: '可留空', compact: true })}
        ${UI.field('司机联系方式（选填）', 'driver_phone', { type: 'tel', placeholder: '可留空', attrs: 'maxlength="11"', compact: true })}
        ${UI.field('客户联系人姓名', 'customer_contact', { placeholder: '用于按客户姓名统计', compact: true })}
        ${UI.field('维修地点（选填）', 'location', { placeholder: '可为空', compact: true })}
        ${UI.field('备注（选填）', 'remark', { span: 2, placeholder: '选填', compact: true })}
        ${UI.field('运维需求', 'requirement', { rows: 2, required: true, span: 3, compact: true, placeholder: '请描述客户的具体安装或维护需求' })}
        <div class="span-3 form-section-title">车辆信息</div>
        ${UI.field('运营状况', 'operating_status', { options: statusOptions, value: '正常', required: true, placeholder: '', compact: true })}
        ${UI.field('车辆类型', 'vehicle_type', { options: vehicleOptions, value: '普货', required: true, placeholder: '', compact: true })}
        ${UI.field('安装日期', 'install_date', { type: 'date', compact: true })}
        ${UI.field('关联 SIM 卡号（选车牌自动带出）', 'sim_iccid_display', {
          compact: true, placeholder: '输入档案中已有车牌自动带出',
          attrs: 'id="wo-sim-iccid" readonly', help: '来自车辆档案维护的 SIM 卡号，如需修改请到车辆设备档案'
        })}
        <div class="span-3 form-section-title">故障与运维信息</div>
        ${UI.checkboxes('设备故障类型（可多选）', 'fault_types', faultOptions, [], { span: 3, compact: true })}
        ${UI.field('其他故障备注（选择「其他」时必填）', 'fault_other_remark', { rows: 2, span: 2, compact: true, placeholder: '请说明具体故障现象' })}
        ${UI.field('本次维护使用配件', 'used_parts', { rows: 2, compact: true, placeholder: '选填' })}
        ${UI.field('运维人员现场检查描述', 'onsite_check_desc', { rows: 2, span: 2, compact: true, placeholder: '工程师现场检查情况，可现场后补' })}
        <div class="span-3 form-section-title">设备信息</div>
        ${UI.field('设备厂家', 'device_manufacturer', { compact: true, placeholder: '选填' })}
        ${UI.field('设备型号', 'device_model', { compact: true, placeholder: '选填' })}
        ${UI.field('主机路数', 'main_channels', { compact: true, placeholder: '如 4 路 / 8 路' })}
        ${UI.field('是否配备 BSD 盲区', 'has_bsd', { options: ['否', '是'], value: '否', placeholder: '', compact: true })}
        ${UI.field('显示屏尺寸', 'screen_size', { compact: true, placeholder: '如 7 寸' })}
        ${UI.field('硬盘容量（G）', 'hdd_capacity', { compact: true, placeholder: '如 500', attrs: 'inputmode="numeric"' })}
        ${UI.field('存储类型', 'storage_type', { options: STORAGE_TYPES, value: '', placeholder: '请选择', compact: true })}
        <div class="span-3 btn-row compact-actions">
          <button type="submit" class="btn btn-primary">提交工单</button>
          <button type="reset" class="btn btn-outline">清空</button>
        </div>
      </form>
    </div></div>`;
  }

  /* ---------------- 工单详情（单卡片分区，一屏集中展示） ---------------- */
  function workorderDetail(d, meta) {
    const u = meta.user;
    const isEng = u.role === '安装工程师';
    const isStaff = ['客服', '系统管理员'].includes(u.role);
    const mine = isEng && d.assignee_id === u.id;
    const canAct = d.status === '待处理' || d.status === '已接收任务';
    const kv = (k, v, full = false) => `<div class="kv ${full ? 'full' : ''}"><div class="k">${E(k)}</div><div class="v">${v}</div></div>`;
    const driver = d.driver_name ? E(d.driver_name) : '—';
    const driverPhone = d.driver_phone ? `<a href="tel:${E(d.driver_phone)}">${E(d.driver_phone)}</a>` : '—';

    const summary = [
      ['工单日期', E(d.order_date)], ['安装日期', d.install_date ? E(d.install_date) : '—'],
      ['类别', E(d.category)],
      ['企业', E(UI.truncate(d.enterprise, 16))], ['车牌', `<span class="mono">${E(d.plate_no)}</span>`],
      ['处理工程师', d.assignee ? E(d.assignee.name) : '公共待处理池'], ['状态', UI.woTag(d.status)]
    ].map(([k, v]) => `<div class="wo-summary-item"><span>${E(k)}</span><b>${v}</b></div>`).join('');

    let actionBar = '';
    if (isEng && d.status === '待处理' && !d.assignee_id) {
      actionBar = `<div class="wo-actions">
        <span class="wo-actions-label">公共池工单</span>
        <span class="muted">领取后即可与司机沟通并处理</span>
        <button class="btn btn-primary btn-sm" data-action="claim" data-id="${d.id}">领取此工单</button></div>`;
    } else if (isEng && d.status === '待处理' && mine) {
      actionBar = `<form class="wo-actions" data-form="wo-feedback" data-id="${d.id}">
        <span class="wo-actions-label">沟通反馈</span>
        <textarea class="textarea input-sm" name="feedback" rows="2" placeholder="与司机沟通后填写了解到的情况" required>${E(d.feedback || '')}</textarea>
        <div style="flex:1 1 100%">${UI.checkboxes('设备故障类型（现场检修后可更改，选填）', 'fault_types', meta.dicts.faultType || FAULT_TYPES, d.faultTypeList || [], { compact: true })}</div>
        <input class="input input-sm" name="fault_other_remark" placeholder="其他故障备注（选「其他」时必填）" value="${E(d.fault_other_remark || '')}">
        <button type="button" class="btn btn-outline btn-sm" data-action="voice-input" data-target="feedback">🎤 语音</button>
        <button type="submit" class="btn btn-primary btn-sm" data-action="receive-submit">需要上门 · 接收</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="no-visit" data-id="${d.id}">不需要上门 · 结束</button>
        <span class="help-text" id="voice-hint">不支持语音时可直接手动输入</span>
      </form>`;
    } else if (isEng && d.status === '已接收任务' && mine) {
      actionBar = `<div class="wo-actions">
        <span class="wo-actions-label">SIM 卡</span>
        ${d.sim
          ? `<span class="inline-box slim">已绑定 <span class="mono">${E(d.sim.iccid)}</span> ${UI.simTag(d.sim.status)}
              <button class="btn btn-ghost btn-sm" data-action="release-sim" data-id="${d.id}">解绑</button></span>`
          : `<input class="input input-sm sim-last4" id="sim-last4" maxlength="4" placeholder="ICCID 后 4 位（可含字母）">
             <button class="btn btn-primary btn-sm" data-action="use-sim" data-id="${d.id}">使用</button>
             <span class="help-text slim">可用 ${meta.mySims.length} 张</span>`}
        <div class="wo-complete-wrap">
          <span class="wo-actions-label">完成</span>
          <form class="wo-complete-form" data-form="wo-complete" data-id="${d.id}">
            <textarea class="textarea input-sm" name="onsite_check_desc" rows="2" placeholder="运维人员现场检查描述（必填）" required>${E(d.onsite_check_desc || '')}</textarea>
            <textarea class="textarea input-sm" name="used_parts" rows="2" placeholder="本次维护使用配件（必填）" required>${E(d.used_parts || '')}</textarea>
            <button type="submit" class="btn btn-primary btn-sm">确认完成工单</button>
          </form>
        </div>
        <div id="sim-candidates" class="candidate-list"></div>
      </div>`;
    } else if (isEng && !canAct) {
      actionBar = `<div class="wo-actions"><span class="muted">工单已${E(d.status)}，无需进一步操作。</span></div>`;
    } else if (isEng && d.status === '待处理' && !mine && d.assignee_id) {
      actionBar = `<div class="wo-actions"><span class="muted">该工单已指派给 ${E(d.assignee ? d.assignee.name : '其他工程师')}，您无法处理。</span></div>`;
    }

    // 客服 / 管理员在修改工单时可补传照片；工程师本人在待处理 / 已接收任务时可传（完成前需至少 1 张）
    const canManagePhoto = isStaff || (isEng && mine && canAct);
    const photos = photoStrip(d.id, d.photos, canManagePhoto, canManagePhoto);
    const timelineClass = d.logs.length > 3
      ? 'timeline timeline-compact collapsed' : 'timeline timeline-compact';
    const logs = d.logs.length ? `<ul class="${timelineClass}" id="wo-timeline">${d.logs.map((l) => `<li>
        <span class="t-action">${E(l.action)}</span>
        <span class="t-meta">${E(l.actor_name || '系统')} · ${UI.dt(l.created_at)}</span>
        ${l.detail ? `<span class="t-detail">${E(l.detail)}</span>` : ''}
      </li>`).join('')}</ul>` : UI.empty('暂无操作记录');
    const toggleBtn = d.logs.length > 3
      ? `<button class="btn btn-ghost btn-sm" data-action="toggle-timeline" data-count="${d.logs.length}">展开全部 ${d.logs.length} 条</button>` : '';

    return `<div class="page-head compact-head">
      <div><h2>工单详情 <span class="mono muted" style="font-size:15px">${E(d.code)}</span></h2>
        <p>创建于 ${UI.dt(d.created_at)} · 创建人 ${E(d.creator ? d.creator.name : '—')}</p></div>
      <div class="btn-row"><button class="btn btn-outline btn-sm" data-action="nav" data-route="workorders">返回列表</button>
        ${isStaff ? `<button class="btn btn-outline btn-sm" data-action="share-wo" data-id="${d.id}">分享到技术运维群</button>` : ''}
        ${isStaff && canAct ? `<button class="btn btn-outline btn-sm" data-action="edit-wo" data-id="${d.id}">修改工单</button>` : ''}
        ${isStaff && d.status === '待处理' && ['self', 'remote'].includes(d.assignee_kind)
          ? `<button class="btn btn-primary btn-sm" data-action="staff-finish" data-id="${d.id}">处理结束</button>` : ''}
        ${isStaff && !['已完成', '已取消', '已验收'].includes(d.status) ? `<button class="btn btn-danger btn-sm" data-action="cancel-wo" data-id="${d.id}">作废工单</button>` : ''}
        ${isStaff && ['已完成', '已关闭'].includes(d.status) ? `<button class="btn btn-primary btn-sm" data-action="accept-wo" data-id="${d.id}">验收完成</button>` : ''}
      </div>
    </div>
    <div class="card wo-detail">
      <div class="wo-summary">${summary}</div>
      ${actionBar}
      <div class="wo-sections">
        <section class="wo-section">
          <h4>工单信息</h4>
          <div class="kv-grid kv-4">
            ${kv('车牌号码', `<span class="mono">${E(d.plate_no)}</span>`)}
            ${kv('运营状况', E(d.operating_status || '—'))}
            ${kv('车辆类型', E(d.vehicle_type || '—'))}
            ${kv('设备类别', E(d.device_type))}
            ${kv('设备厂家', E(d.device_manufacturer || '—'))}
            ${kv('设备型号', E(d.device_model || '—'))}
            ${kv('主机路数', E(d.main_channels || '—'))}
            ${kv('BSD 盲区', E(d.has_bsd || '—'))}
            ${kv('显示屏尺寸', E(d.screen_size || '—'))}
            ${kv('硬盘容量', d.hdd_capacity ? `${E(d.hdd_capacity)} G` : '—')}
            ${kv('存储类型', E(d.storage_type || '—'))}
            ${kv('司机姓名', driver)}
            ${kv('司机联系方式', driverPhone)}
            ${kv('客户联系人', E(d.customer_contact || '—'))}
            ${kv('派单方式', d.assignee_kind === 'self' ? '客户自行维护'
              : d.assignee_kind === 'remote' ? `异地技术${d.remote_note ? `（${E(d.remote_note)}）` : ''}`
                : d.assignee ? E(d.assignee.name) : '公共待处理池')}
            ${kv('维修地点', E(d.location || '—'))}
            ${kv('关联 SIM 卡', d.sim ? `<span class="mono">${E(d.sim.iccid)}</span> ${UI.simTag(d.sim.status)}` : '常规维护未配卡')}
            ${kv('接收时间', UI.dt(d.received_at))}
            ${kv('完成 / 关闭', `${UI.dt(d.completed_at)} / ${UI.dt(d.closed_at)}`)}
            ${kv('验收', d.accepted_at ? `${E(d.accepted_at)} · ${E(d.acceptor || '—')}` : '尚未验收')}
            ${kv('运维需求', E(d.requirement || '—'), true)}
            ${d.remark ? kv('备注', E(d.remark), true) : ''}
          </div>
        </section>
        <section class="wo-section">
          <h4>故障与运维信息</h4>
          <div class="kv-grid kv-3">
            ${kv('设备故障类型', d.faultTypeList && d.faultTypeList.length ? E(d.faultTypeList.join('、')) : '—')}
            ${d.fault_other_remark ? kv('其他故障备注', E(d.fault_other_remark), true) : ''}
            ${kv('运维人员现场检查描述', E(d.onsite_check_desc || '—'), true)}
            ${kv('本次维护使用配件', E(d.used_parts || '—'), true)}
          </div>
        </section>
        <section class="wo-section">
          <h4>沟通与处理</h4>
          <div class="kv-grid kv-3">
            ${kv('司机反馈', E(d.feedback || '尚未填写'))}
            ${d.cancel_reason ? kv('作废原因', E(d.cancel_reason)) : kv('作废 / 取消时间', UI.dt(d.cancelled_at))}
          </div>
        </section>
        <section class="wo-section" id="wo-photo-section">
          <h4>现场照片 <span class="sub">${d.photos.length} / 9 张 · 可拍照或从相册选择 · 完成工单前需至少 1 张</span></h4>
          ${photos}
        </section>
        <section class="wo-section">
          <h4>操作时间轴 ${toggleBtn}</h4>
          ${logs}
        </section>
      </div>
    </div>`;
  }

  /* ---------------- SIM 卡台账 ---------------- */
  const simTabs = [
    { key: '', label: '全部' }, { key: '在库', label: '在库' }, { key: '已领用', label: '已领用' },
    { key: '使用中', label: '使用中' }, { key: '已使用', label: '已使用' }, { key: '已停用', label: '已停用' }
  ];
  function simcards(state, data, meta) {
    const f = state.filters.sim;
    const isStaff = ['客服', '系统管理员'].includes(meta.user.role);
    const isEng = meta.user.role === '安装工程师';
    const isAdmin = meta.user.role === '系统管理员';
    const perms = meta.myPermissions || [];
    const hp = (key) => isAdmin || perms.includes(key);
    const statusPerm = meta.simStatusPermissions || {};
    const visibleTabs = simTabs.filter((t) => !t.key || isAdmin || isEng || hp(statusPerm[t.key]));
    const selectable = isStaff;
    return `<div class="page-head">
      <div><h2>SIM 卡管理</h2><p>采购入库、领用、使用、回收、停用、恢复、删除全流程台账</p></div>
      <div class="btn-row">
        ${isStaff && hp('sim.export') ? '<button class="btn btn-outline" data-action="export-sim">导出 CSV</button>' : ''}
        ${isStaff && hp('sim.import') ? '<button class="btn btn-outline" data-action="sim-import">批量导入</button>' : ''}
        ${isStaff && hp('sim.create') ? '<button class="btn btn-primary" data-action="sim-create">+ 单张入库</button>' : ''}
        ${isEng ? '<button class="btn btn-primary" data-action="sim-return">交回未使用卡</button>' : ''}
      </div>
    </div>
    <div class="tabs">${visibleTabs.map((t) => `<button class="tab ${f.tab === t.key ? 'active' : ''}" data-action="sim-tab" data-tab="${E(t.key)}">${E(t.label)}</button>`).join('')}</div>
    <form class="card filter-bar" data-form="sim-filter">
      <div class="filter-item">${UI.field('关键词', 'keyword', { value: f.keyword, placeholder: 'ICCID / 卡号 / 企业 / 车牌' })}</div>
      <div class="filter-item">${UI.field('企业名称', 'enterprise', { value: f.enterprise, placeholder: '企业名称' })}</div>
      <div class="filter-item">${UI.field('车牌', 'plateNo', { value: f.plateNo, placeholder: '车牌号码' })}</div>
      <div class="filter-item">${UI.field('卡类别', 'cardType', { options: meta.dicts.cardType, value: f.cardType, placeholder: '全部' })}</div>
      ${isStaff ? `<div class="filter-item">${UI.field('领用工程师', 'holderId', { options: meta.engineers.map((e) => ({ value: e.id, label: e.name })), value: f.holderId, placeholder: '全部' })}</div>` : ''}
      <div class="filter-actions"><button type="submit" class="btn btn-primary">查询</button><button type="button" class="btn btn-outline" data-action="sim-reset">重置</button></div>
    </form>
    <div class="card">
      ${selectable ? `<div class="bulk-bar">
        <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" class="checkbox" data-action="sim-select-all">全选本页</label>
        <span>已选 <b id="sim-selected-count">0</b> 张</span><span class="spacer"></span>
        ${hp('sim.issue') ? '<button class="btn btn-outline btn-sm" data-action="sim-issue">登记领用</button>' : ''}
        ${hp('sim.return') ? '<button class="btn btn-outline btn-sm" data-action="sim-confirm-return">确认回收</button>' : ''}
        ${hp('sim.restore') ? '<button class="btn btn-outline btn-sm" data-action="sim-restore">恢复启用</button>' : ''}
        ${hp('sim.cancel') ? '<button class="btn btn-danger btn-sm" data-action="sim-cancel">停用登记</button>' : ''}
        ${hp('sim.delete') ? '<button class="btn btn-danger btn-sm" data-action="sim-delete">删除</button>' : ''}
      </div>` : ''}
      <div class="table-wrap">${data.list.length ? `<table class="data"><thead><tr>
        ${selectable ? '<th class="cell-check" style="width:36px"></th>' : ''}
        <th>ICCID</th><th>卡类别 / 运营商</th><th>卡商全称</th><th>企业名称 / 车牌</th>
        <th>车辆类型 / 设备类型</th><th>关联设备 IMEI</th><th>状态</th>
        <th>领用工程师</th><th>领用时间</th><th>关联工单</th><th>采购 / 批次</th><th>操作</th>
      </tr></thead><tbody>${data.list.map((r) => `<tr>
        ${selectable ? `<td class="cell-check"><input type="checkbox" class="checkbox" data-sim-id="${r.id}" ${['在库', '已领用', '已停用'].includes(r.status) || r.pending_return ? '' : 'disabled'}></td>` : ''}
        <td data-label="ICCID"><div class="cell-title mono">${E(r.iccidMasked)}</div><div class="cell-sub mono">${E(r.iccid)}</div></td>
        <td data-label="卡类别 / 运营商">${E(r.card_type)}${r.card_size ? `<span class="cell-sub">${E(r.card_size)}</span>` : ''}<div class="cell-sub">${E(r.carrier || '—')}</div></td>
        <td data-label="卡商全称">${E(r.card_vendor || '—')}</td>
        <td data-label="企业名称 / 车牌"><div class="cell-title">${E(UI.truncate(r.workorder_enterprise || '—', 14))}</div><div class="cell-sub mono">${E(r.workorder_plate || '—')}</div></td>
        <td data-label="车辆类型 / 设备类型">${E(r.workorder_vehicle_type || '—')}<div class="cell-sub">${E(r.workorder_device_type || '—')}</div></td>
        <td data-label="关联设备 IMEI" class="mono">${E(r.imei || '—')}</td>
        <td data-label="状态">${UI.simTag(r.status)}${r.pending_return ? '<div class="cell-sub" style="color:#b54708">待确认回收</div>' : ''}</td>
        <td data-label="领用工程师">${E(r.holder_name || '—')}</td>
        <td data-label="领用时间" class="muted">${UI.dt(r.issued_at)}</td>
        <td data-label="关联工单" class="mono">${E(r.workorder_code || '—')}</td>
        <td data-label="采购 / 批次">${E(r.purchase_date)}<div class="cell-sub">${E(r.batch_no || '—')}</div></td>
        <td class="actions">
          ${isStaff && hp('sim.cancel') && r.status !== '已停用' && r.status !== '使用中' ? `<button class="btn btn-outline btn-sm" data-action="sim-cancel-one" data-id="${r.id}">停用</button>` : ''}
          ${isStaff && hp('sim.restore') && r.status === '已停用' ? `<button class="btn btn-outline btn-sm" data-action="sim-restore-one" data-id="${r.id}">恢复</button>` : ''}
          ${isStaff && hp('sim.delete') ? `<button class="btn btn-danger btn-sm" data-action="sim-delete-one" data-id="${r.id}">删除</button>` : ''}
          ${isEng && r.status === '已领用' && r.holder_id === meta.user.id ? `<button class="btn btn-outline btn-sm" data-action="sim-return-one" data-id="${r.id}">交回</button>` : ''}
        </td>
      </tr>`).join('')}</tbody></table>` : UI.empty('没有符合条件的 SIM 卡')}</div>
      ${UI.pagination(data.page, data.pageSize, data.total, [20, 50, 100])}
    </div>`;
  }

  /* ---------------- 统计报表 ---------------- */
  function stats(s) {
    const w = s.workorders;
    const sc = s.simCards;
    const rows = (obj) => Object.entries(obj).map(([k, v]) => `<div class="bar-row">
      <span class="bar-label">${E(k)}</span><span class="bar-track"><span class="bar-fill" style="width:${w.total ? Math.round(v / w.total * 100) : 0}%"></span></span>
      <span class="bar-value">${v}</span></div>`).join('') || UI.empty();
    const simRows = Object.entries(sc.byStatus).map(([k, v]) => `<div class="bar-row">
      <span class="bar-label">${E(k)}</span><span class="bar-track"><span class="bar-fill" style="width:${sc.total ? Math.round(v / sc.total * 100) : 0}%;background:#4e7fe0"></span></span>
      <span class="bar-value">${v}</span></div>`).join('') || UI.empty();
    return `<div class="page-head"><div><h2>统计报表</h2><p>工单完成情况与 SIM 卡分布概览</p></div>
      <button class="btn btn-outline" data-action="export-wo">导出工单 CSV</button></div>
    <div class="stat-grid">
      <div class="stat-card accent"><div class="label">工单总数</div><div class="value">${w.total}</div><div class="foot">累计录入</div></div>
      <div class="stat-card ok"><div class="label">完成率</div><div class="value">${w.completionRate}%</div><div class="foot">已完成 / 已关闭 ${w.done} 单</div></div>
      <div class="stat-card"><div class="label">平均处理时长</div><div class="value">${w.avgProcessHours}<span style="font-size:14px"> h</span></div><div class="foot">接收至完成</div></div>
      <div class="stat-card warn"><div class="label">公共待处理池</div><div class="value">${w.pendingPool}</div><div class="foot">尚未指派 / 领取</div></div>
    </div>
    <div class="two-col">
      <div class="card"><div class="card-head"><h3>工单状态分布</h3></div><div class="card-body">${rows(w.byStatus)}</div></div>
      <div class="card"><div class="card-head"><h3>工单类别分布</h3></div><div class="card-body">${rows(w.byCategory)}</div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h3>SIM 卡状态分布</h3><span class="sub">共 ${sc.total} 张 · 待确认回收 ${sc.pendingReturn} 张</span></div>
      <div class="card-body">${simRows}</div></div>`;
  }

  /* ---------------- 操作日志 ---------------- */
  function operationLogs(state, data, meta) {
    const f = state.filters.logs;
    return `<div class="page-head compact-head">
      <div><h2>操作日志</h2><p>记录工单创建、修改、派单、处理、照片删除与分享等全部操作</p></div>
      <button class="btn btn-outline btn-sm" data-action="logs-reset">重置筛选</button>
    </div>
    <div class="card wo-panel">
      <form class="wo-filter-row" data-form="logs-filter">
        <input class="input input-sm" name="code" placeholder="工单编号" value="${E(f.code)}">
        <input class="input input-sm" name="action" placeholder="操作类型，如 创建工单 / 分享" value="${E(f.action)}">
        <input class="input input-sm" name="actor" placeholder="操作人姓名" value="${E(f.actor)}">
        <span class="date-range"><span>操作日期</span>
          <input class="input input-sm" type="date" name="dateFrom" value="${E(f.dateFrom)}">
          <i>~</i>
          <input class="input input-sm" type="date" name="dateTo" value="${E(f.dateTo)}">
        </span>
        <button type="submit" class="btn btn-primary btn-sm">查询</button>
      </form>
      <div class="table-wrap">${data.list.length ? `<table class="data table-compact"><thead><tr>
        <th>操作时间</th><th>工单编号</th><th>企业 / 车牌</th><th>操作</th><th>操作人</th><th>详情</th>
      </tr></thead><tbody>${data.list.map((l) => `<tr>
        <td data-label="操作时间" class="muted">${UI.dt(l.created_at)}</td>
        <td data-label="工单编号" class="mono"><button class="btn btn-ghost btn-sm" data-action="open-wo" data-id="${l.workorder_id}">${E(l.workorder_code)}</button></td>
        <td data-label="企业 / 车牌"><div class="cell-title">${E(UI.truncate(l.enterprise, 16))}</div><div class="cell-sub mono">${E(l.plate_no || '—')}</div></td>
        <td data-label="操作"><span class="tag tag-closed">${E(l.action)}</span></td>
        <td data-label="操作人">${E(l.actor_name || '系统')}</td>
        <td data-label="详情" class="muted">${E(l.detail || '—')}</td>
      </tr>`).join('')}</tbody></table>` : UI.empty('暂无操作记录')}</div>
      ${UI.pagination(data.page, data.pageSize, data.total)}
    </div>`;
  }

  /* ---------------- 人员与字典（含字典改名 / 删除） ---------------- */
  function dictChips(items) {
    if (!items.length) return UI.empty('暂无取值');
    return items.map((it) => `<span class="dict-chip">${E(it.value)}
      <button class="chip-btn" data-action="dict-edit" data-id="${it.id}" data-value="${E(it.value)}" title="修改名称">✎</button>
      <button class="chip-btn danger" data-action="dict-delete" data-id="${it.id}" data-value="${E(it.value)}" title="删除">×</button>
    </span>`).join('');
  }
  function users(list, dicts = [], meta = null) {
    const device = dicts.filter((d) => d.type === 'device_type');
    const card = dicts.filter((d) => d.type === 'card_type');
    const status = dicts.filter((d) => d.type === 'operating_status');
    const vehicle = dicts.filter((d) => d.type === 'vehicle_type');
    const fault = dicts.filter((d) => d.type === 'fault_type');
    const canEdit = !meta || meta.user.role === '系统管理员';
    return `<div class="page-head compact-head"><div><h2>人员与字典</h2>
        <p>账号启用 / 停用、字典新增与修改；停用工程师后其待处理工单自动退回公共池</p></div>
      <div class="btn-row"><button class="btn btn-outline btn-sm" data-action="dict-create">+ 新增字典项</button>
        <button class="btn btn-primary btn-sm" data-action="user-create">+ 新增人员</button></div></div>
    <div class="card"><div class="card-head"><h3>人员账号</h3><span class="sub">${list.length} 人</span></div>
      <div class="table-wrap"><table class="data table-compact"><thead><tr>
        <th>姓名</th><th>手机号</th><th>角色</th><th>状态</th><th>首次改密</th><th>创建时间</th><th>操作</th>
      </tr></thead><tbody>${list.map((u) => `<tr>
        <td data-label="姓名" class="cell-title">${E(u.name)}</td>
        <td data-label="手机号" class="mono">${E(u.phone)}</td>
        <td data-label="角色">${E(u.role)}</td>
        <td data-label="状态">${u.active ? '<span class="tag tag-stock">启用</span>' : '<span class="tag tag-void">停用</span>'}</td>
        <td data-label="首次改密">${u.mustChange ? '<span class="tag tag-wait">待修改</span>' : '<span class="muted">已完成</span>'}</td>
        <td data-label="创建时间" class="muted">${UI.dt(u.created_at)}</td>
        <td class="actions">
          ${canEdit ? `<button class="btn btn-outline btn-sm" data-action="user-edit" data-id="${u.id}">编辑</button>` : ''}
          <button class="btn ${u.active ? 'btn-danger' : 'btn-outline'} btn-sm" data-action="user-toggle" data-id="${u.id}" data-active="${u.active ? 1 : 0}">${u.active ? '停用' : '启用'}</button>
        </td>
      </tr>`).join('')}</tbody></table></div></div>
    <div class="dict-cols">
      <div class="card"><div class="card-head"><h3>设备类别字典</h3><span class="sub">${device.length} 项 · ✎ 改名 / × 删除</span></div>
        <div class="card-body"><div class="dict-chips">${dictChips(device)}</div></div></div>
      <div class="card"><div class="card-head"><h3>SIM 卡类别字典</h3><span class="sub">${card.length} 项 · ✎ 改名 / × 删除</span></div>
        <div class="card-body"><div class="dict-chips">${dictChips(card)}</div></div></div>
      <div class="card"><div class="card-head"><h3>运营状况字典</h3><span class="sub">${status.length} 项 · ✎ 改名 / × 删除</span></div>
        <div class="card-body"><div class="dict-chips">${dictChips(status)}</div></div></div>
      <div class="card"><div class="card-head"><h3>车辆类型字典</h3><span class="sub">${vehicle.length} 项 · ✎ 改名 / × 删除</span></div>
        <div class="card-body"><div class="dict-chips">${dictChips(vehicle)}</div></div></div>
      <div class="card"><div class="card-head"><h3>设备故障类型字典</h3><span class="sub">${fault.length} 项 · ✎ 改名 / × 删除</span></div>
        <div class="card-body"><div class="dict-chips">${dictChips(fault)}</div></div></div>
    </div>`;
  }

  /* ---------------- 车辆设备档案 ---------------- */
  function vehicleProfiles(state, data, meta) {
    const isStaff = ['客服', '系统管理员'].includes(meta.user.role);
    const f = state.filters.profile;
    return `<div class="page-head compact-head">
      <div><h2>车辆设备档案</h2><p>按车牌维护车辆与设备信息，录入工单时输入已有车牌可自动带出，无需重复填写</p></div>
      <div class="btn-row">
        ${isStaff ? `<button class="btn btn-outline btn-sm" data-action="profile-export">导出 CSV</button>
          <button class="btn btn-outline btn-sm" data-action="profile-import">批量导入</button>
          <button class="btn btn-primary btn-sm" data-action="profile-create">+ 新增档案</button>` : ''}
      </div>
    </div>
    <div class="card wo-panel">
      <form class="wo-filter-row" data-form="profile-filter">
        <input class="input input-sm" name="keyword" placeholder="车牌 / 企业 / 设备型号" value="${E(f.keyword)}">
        <input class="input input-sm" name="plateNo" placeholder="车牌号码" value="${E(f.plateNo)}">
        <button type="submit" class="btn btn-primary btn-sm">查询</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="profile-reset">重置</button>
      </form>
      <div class="table-wrap">${data.list.length ? `<table class="data table-compact"><thead><tr>
        <th>车牌号码</th><th>企业 / 运营状况</th><th>车辆类型</th><th>设备类别 / 型号</th>
        <th>厂家 / 路数</th><th>BSD / 显示屏</th><th>硬盘 / 存储</th>
        <th>安装日期 / SIM 卡号</th><th>备注</th><th>更新时间</th>
        ${isStaff ? '<th>操作</th>' : ''}
      </tr></thead><tbody>${data.list.map((p) => `<tr>
        <td data-label="车牌号码" class="mono cell-title">${E(p.plate_no)}</td>
        <td data-label="企业 / 运营">${E(UI.truncate(p.enterprise || '—', 14))}<div class="cell-sub">${E(p.operating_status || '—')}</div></td>
        <td data-label="车辆类型">${E(p.vehicle_type || '—')}</td>
        <td data-label="设备类别 / 型号">${E(p.device_type || '—')}<div class="cell-sub">${E(p.device_model || '—')}</div></td>
        <td data-label="厂家 / 路数">${E(p.device_manufacturer || '—')}<div class="cell-sub">${E(p.main_channels || '—')}</div></td>
        <td data-label="BSD / 显示屏">${E(p.has_bsd || '—')}<div class="cell-sub">${E(p.screen_size || '—')}</div></td>
        <td data-label="硬盘 / 存储">${p.hdd_capacity ? `${E(p.hdd_capacity)}G` : '—'}<div class="cell-sub">${E(p.storage_type || '—')}</div></td>
        <td data-label="安装日期 / SIM 卡号">${p.install_date ? E(p.install_date) : '—'}<div class="cell-sub mono">${E(p.sim_iccid || '—')}</div></td>
        <td data-label="备注">${E(UI.truncate(p.remark || '—', 12))}</td>
        <td data-label="更新时间" class="muted">${UI.dt(p.updated_at)}</td>
        ${isStaff ? `<td class="actions">
          <button class="btn btn-outline btn-sm" data-action="profile-edit" data-id="${p.id}">编辑</button>
          <button class="btn btn-danger btn-sm" data-action="profile-delete" data-id="${p.id}" data-plate="${E(p.plate_no)}">删除</button>
        </td>` : ''}
      </tr>`).join('')}</tbody></table>` : UI.empty('暂无车辆设备档案，可新增或批量导入')}</div>
      ${UI.pagination(data.page, data.pageSize, data.total)}
    </div>`;
  }

  /* ---------------- 权限配置 ---------------- */
  function permissionPanel(catalog, meta) {
    const canEdit = meta.user.role === '系统管理员';
    const permGroupName = (p) => p.key.startsWith('workorder.') ? '工单管理'
      : p.key.startsWith('sim.') ? 'SIM 卡管理' : '系统与数据管理';
    const groups = {};
    catalog.catalog.forEach((p) => { const g = permGroupName(p); (groups[g] = groups[g] || []).push(p); });
    const groupHtml = Object.entries(groups).map(([name, items]) => `
      <div class="perm-group"><div class="perm-group-title">${E(name)}</div>
        <div class="perm-group-items">${items.map((p) => `<span class="perm-item" title="${E(p.key)}">${E(p.label)}</span>`).join('')}</div>
      </div>`).join('');
    return `<div class="page-head compact-head"><div><h2>权限配置</h2>
        <p>按角色默认授权，管理员可为单个账号单独分配权限；系统管理员默认拥有全部权限</p></div></div>
    <div class="card"><div class="card-head"><h3>权限项清单</h3><span class="sub">共 ${catalog.catalog.length} 项</span></div>
      <div class="card-body perm-catalog">${groupHtml}</div></div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h3>账号权限分配</h3><span class="sub">${catalog.users.length} 人</span></div>
      <div class="table-wrap"><table class="data table-compact"><thead><tr>
        <th>姓名</th><th>手机号</th><th>角色</th><th>已授权权限</th><th>操作</th>
      </tr></thead><tbody>${catalog.users.map((u) => `<tr>
        <td data-label="姓名" class="cell-title">${E(u.name)}</td>
        <td data-label="手机号" class="mono">${E(u.phone)}</td>
        <td data-label="角色">${E(u.role)}</td>
        <td data-label="已授权权限">${u.role === '系统管理员'
          ? '<span class="tag tag-stock">全部权限</span>'
          : (u.permissions.length ? u.permissions.map((k) => {
              const item = catalog.catalog.find((p) => p.key === k);
              return `<span class="perm-mini">${E(item ? item.label : k)}</span>`;
            }).join('') : '<span class="muted">无额外权限</span>')}</td>
        <td class="actions">${canEdit && u.role !== '系统管理员'
          ? `<button class="btn btn-outline btn-sm" data-action="perm-edit" data-id="${u.id}" data-name="${E(u.name)}">分配权限</button>` : '—'}</td>
      </tr>`).join('')}</tbody></table></div></div>`;
  }

  /* ---------------- 模态框表单 ---------------- */
  const modals = {
    password: () => `<form data-form="password" class="form-grid">
      ${UI.field('原密码', 'oldPassword', { type: 'password', required: true, span: true, placeholder: '默认密码为手机号后 6 位' })}
      ${UI.field('新密码', 'newPassword', { type: 'password', required: true, span: true, placeholder: '6~32 位' })}
      ${UI.field('确认新密码', 'confirmPassword', { type: 'password', required: true, span: true, placeholder: '请再次输入新密码' })}
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">确认修改</button></div>
    </form>`,
    simCreate: (meta) => `<form data-form="sim-create" class="form-grid">
      ${UI.field('ICCID', 'iccid', { required: true, placeholder: '6~22 位数字或字母', help: 'SIM 卡唯一标识，不可重复；可含字母' })}
      ${UI.field('卡类别', 'card_type', { options: meta.dicts.cardType, value: meta.dicts.cardType[0] || '', required: true, placeholder: '' })}
      ${UI.field('卡大小', 'card_size', { options: meta.cardSizes || ['大卡', '中卡', '小卡'], value: '', placeholder: '请选择（选填）' })}
      ${UI.field('卡商全称', 'card_vendor', { span: true, placeholder: '如 深圳市迅捷通信有限公司（选填）' })}
      ${UI.field('关联设备 IMEI', 'imei', { placeholder: '选填，终端设备编号' })}
      ${UI.field('运营商', 'carrier', { placeholder: '如 移动 / 联通 / 电信' })}
      ${UI.field('采购日期', 'purchase_date', { type: 'date', value: today(), required: true })}
      ${UI.field('批次号', 'batch_no', { placeholder: '选填' })}
      ${UI.field('备注', 'remark', { span: true, placeholder: '选填' })}
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">确认入库</button></div>
    </form>`,
    simImport: () => `<div class="notice">每行一张卡，逗号或制表符分隔：<b>ICCID, 卡类别, IMEI, 运营商, 批次号, 卡商全称, 卡大小</b>。仅 ICCID 与卡类别必填；卡大小可填 大卡 / 中卡 / 小卡；重复 ICCID 会导致整批回滚。</div>
      <form data-form="sim-import">
        <div class="field"><span class="field-label">批量数据<span class="req">*</span></span>
          <textarea class="textarea" name="text" rows="9" placeholder="89860012345678900011,全网卡,86100000000000001,移动,BATCH-2026-002,深圳市迅捷通信有限公司,大卡&#10;89860012345678900012,中卡,,联通,BATCH-2026-002,," required></textarea></div>
        <div class="field"><span class="field-label">采购日期</span>
          <input class="input" type="date" name="purchase_date" value="${today()}"></div>
        <button type="submit" class="btn btn-primary">解析并导入</button>
      </form>`,
    issue: (meta, count) => `<form data-form="sim-issue" data-count="${count}">
      <div class="notice">已选择 <b>${count}</b> 张 SIM 卡，将登记为「已领用」并记录领用时间。</div>
      ${UI.field('领用工程师', 'holderId', { options: meta.engineers.map((e) => ({ value: e.id, label: `${e.name}（${e.phone}）` })), required: true, placeholder: '请选择' })}
      <button type="submit" class="btn btn-primary">确认领用</button>
    </form>`,
    cancelSim: (count) => `<form data-form="sim-cancel" data-count="${count}">
      <div class="notice">将把选中的 <b>${count}</b> 张卡登记为「已停用」；停用后可在台账中「恢复启用」或「删除」。</div>
      ${UI.field('停用原因', 'reason', { required: true, placeholder: '如：卡损坏、运营商回收、不再使用' })}
      <button type="submit" class="btn btn-danger">确认停用</button>
    </form>`,
    cancelWo: () => `<form data-form="wo-cancel">
      <div class="notice">作废后工单状态变为「已取消」，已绑定的 SIM 卡将自动回退为「已领用」。</div>
      ${UI.field('作废原因', 'reason', { required: true, placeholder: '请说明作废原因' })}
      <button type="submit" class="btn btn-danger">确认作废</button>
    </form>`,
    noVisit: () => `<form data-form="wo-novisit">
      ${UI.field('远程处理说明', 'process_note', { rows: 3, placeholder: '如：电话指导司机重启设备后恢复，无需上门' })}
      <button type="submit" class="btn btn-primary">确认结束工单</button>
    </form>`,
    userEdit: (u) => `<form data-form="user-edit" data-id="${E(u.id)}" class="form-grid">
      <div class="span-2 notice">修改手机号后需使用<b>新手机号</b>登录，密码不会随手机号自动变化；如需同步初始密码，请用下方快捷按钮。新密码留空表示不修改密码。</div>
      ${UI.field('姓名', 'name', { value: u.name, required: true })}
      ${UI.field('角色', 'role', { options: ['客服', '安装工程师', '系统管理员'], value: u.role, required: true, placeholder: '' })}
      ${UI.field('手机号码', 'phone', {
        value: u.phone, required: true, span: true,
        attrs: 'maxlength="11" inputmode="numeric"', help: '1 开头的 11 位手机号，不能与其他账号重复'
      })}
      ${UI.field('新密码（选填）', 'password', {
        type: 'password', span: true, placeholder: '留空则不修改', help: '6~32 位；修改后该用户其他登录会话立即失效，需使用新密码重新登录'
      })}
      ${UI.field('确认新密码', 'confirmPassword', { type: 'password', span: true, placeholder: '再次输入新密码' })}
      <div class="span-2 btn-row">
        <button type="button" class="btn btn-outline btn-sm" data-action="fill-default-password" data-phone="${E(u.phone)}">按上方手机号填入初始密码（后 6 位）</button>
      </div>
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">保存修改</button></div>
    </form>`,
    userCreate: () => `<form data-form="user-create" class="form-grid">
      ${UI.field('姓名', 'name', { required: true, placeholder: '请输入姓名' })}
      ${UI.field('手机号', 'phone', { type: 'tel', required: true, placeholder: '11 位手机号', attrs: 'maxlength="11"' })}
      ${UI.field('角色', 'role', { options: ['客服', '安装工程师', '系统管理员'], required: true, span: true, placeholder: '请选择' })}
      <div class="span-2 help-text">初始密码为手机号后 6 位，首次登录建议修改。</div>
      <div class="span-2 btn-row" style="margin-top:10px"><button type="submit" class="btn btn-primary">创建账号</button></div>
    </form>`,
    dictCreate: () => `<form data-form="dict-create" class="form-grid">
      ${UI.field('字典类型', 'type', { options: [
        { value: 'device_type', label: '设备类别' }, { value: 'card_type', label: '卡类别' },
        { value: 'operating_status', label: '运营状况' }, { value: 'vehicle_type', label: '车辆类型' },
        { value: 'fault_type', label: '设备故障类型' }
      ], required: true, span: true, placeholder: '' })}
      ${UI.field('取值', 'value', { required: true, span: true, placeholder: '请输入新增的字典取值' })}
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">保存</button></div>
    </form>`,
    dictEdit: (item) => `<form data-form="dict-edit" data-id="${E(item.id)}">
      <div class="notice">修改后将同步更新所有已使用「${E(item.value)}」的工单或 SIM 卡记录，历史数据不会出现新旧取值不一致。</div>
      ${UI.field('新取值', 'value', { value: item.value, required: true, placeholder: '请输入新的字典取值' })}
      <button type="submit" class="btn btn-primary">保存修改</button>
    </form>`,
    editWo: (d, meta) => {
      const assigneeOptions = [
        { value: '', label: '不指定（公共池）' },
        { value: 'self', label: '客户自行维护' },
        { value: 'remote', label: '异地技术' }
      ].concat(meta.engineers.map((e) => ({ value: `engineer:${e.id}`, label: e.name })));
      const currentTarget = d.assignee_kind === 'engineer' && d.assignee_id
        ? `engineer:${d.assignee_id}`
        : (d.assignee_kind === 'self' || d.assignee_kind === 'remote' ? d.assignee_kind : '');
      const statusOptions = meta.dicts.operatingStatus && meta.dicts.operatingStatus.length
        ? meta.dicts.operatingStatus : OPERATING_STATUS;
      const vehicleOptions = meta.dicts.vehicleType && meta.dicts.vehicleType.length
        ? meta.dicts.vehicleType : VEHICLE_TYPES;
      const faultOptions = meta.dicts.faultType && meta.dicts.faultType.length
        ? meta.dicts.faultType : FAULT_TYPES;
      return `<form data-form="wo-edit" data-id="${d.id}" class="form-grid">
      ${UI.field('工单类别', 'category', { options: meta.categories || ['新装', '维护'], value: d.category, required: true, placeholder: '' })}
      ${UI.field('派单方式', 'assignee_target', { options: assigneeOptions, value: currentTarget, placeholder: '' })}
      ${UI.field('异地技术备注', 'remote_note', { value: d.remote_note || '', placeholder: '选择异地技术时必填' })}
      ${UI.field('企业名称', 'enterprise', { value: d.enterprise, required: true })}
      ${UI.field('车牌号码', 'plate_no', { value: d.plate_no, required: true })}
      ${UI.field('司机姓名（选填）', 'driver_name', { value: d.driver_name || '' })}
      ${UI.field('司机联系方式（选填）', 'driver_phone', { value: d.driver_phone || '' })}
      ${UI.field('客户联系人', 'customer_contact', { value: d.customer_contact || '' })}
      ${UI.field('设备类别', 'device_type', { options: meta.dicts.deviceType, value: d.device_type, required: true, placeholder: '' })}
      ${UI.field('维修地点', 'location', { value: d.location || '' })}
      ${UI.field('运维需求', 'requirement', { rows: 3, value: d.requirement, span: true, required: true })}
      <div class="span-2 form-section-title">车辆信息</div>
      ${UI.field('运营状况', 'operating_status', { options: statusOptions, value: d.operating_status || '正常', placeholder: '' })}
      ${UI.field('车辆类型', 'vehicle_type', { options: vehicleOptions, value: d.vehicle_type || '普货', placeholder: '' })}
      ${UI.field('安装日期', 'install_date', { type: 'date', value: d.install_date || '' })}
      <div class="span-2 form-section-title">故障与运维信息</div>
      ${UI.checkboxes('设备故障类型（可多选）', 'fault_types', faultOptions, d.faultTypeList || [], { span: 2 })}
      ${UI.field('其他故障备注（选「其他」时必填）', 'fault_other_remark', { rows: 2, value: d.fault_other_remark || '', span: true })}
      ${UI.field('运维人员现场检查描述', 'onsite_check_desc', { rows: 2, value: d.onsite_check_desc || '', span: true })}
      ${UI.field('本次维护使用配件', 'used_parts', { value: d.used_parts || '', span: true })}
      <div class="span-2 form-section-title">设备信息</div>
      ${UI.field('设备厂家', 'device_manufacturer', { value: d.device_manufacturer || '' })}
      ${UI.field('设备型号', 'device_model', { value: d.device_model || '' })}
      ${UI.field('主机路数', 'main_channels', { value: d.main_channels || '' })}
      ${UI.field('是否配备 BSD 盲区', 'has_bsd', { options: ['否', '是'], value: d.has_bsd || '否', placeholder: '' })}
      ${UI.field('显示屏尺寸', 'screen_size', { value: d.screen_size || '' })}
      ${UI.field('硬盘容量（G）', 'hdd_capacity', { value: d.hdd_capacity || '' })}
      ${UI.field('存储类型', 'storage_type', { options: STORAGE_TYPES, value: d.storage_type || '', placeholder: '请选择' })}
      <div class="span-2 form-section-title">现场照片（可拍照或从相册选择，上传后立即保存）</div>
      <div class="span-2">${photoStrip(d.id, d.photos, true, false, true)}</div>
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">保存修改</button></div>
    </form>`;
    },
    shareWo: (share) => `<div class="notice">${share.delivered
      ? '已通过企业微信群机器人推送到技术运维群。'
      : share.webhookConfigured
        ? `自动推送未成功${share.error ? `（${E(share.error)}）` : ''}，请复制下方文案手动发送。`
        : '当前未配置群机器人 Webhook，请复制下方文案手动发送到技术运维群。'}</div>
      <div class="field"><span class="field-label">派单文案</span>
        <textarea class="textarea" id="share-text" rows="14" readonly>${E(share.text)}</textarea></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="copy-share">复制文案</button></div>`,
    staffFinish: (wo) => `<form data-form="staff-finish" data-id="${wo.id}" class="form-grid">
      <div class="span-2 notice">该工单派单方式为「${wo.assignee_kind === 'self' ? '客户自行维护' : '异地技术'}」。请填写处理结果后结束工单，结束后由客服验收。</div>
      ${UI.field('运维人员现场检查描述', 'onsite_check_desc', { rows: 3, span: 2, required: true, value: wo.onsite_check_desc || '', placeholder: '现场检查情况（必填）' })}
      ${UI.field('本次维护使用配件', 'used_parts', { rows: 2, span: 2, required: true, value: wo.used_parts || '', placeholder: '本次使用的配件（必填）' })}
      ${UI.field('处理说明（选填）', 'process_note', { rows: 2, span: 2, value: '', placeholder: '补充说明' })}
      <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">处理结束</button></div>
    </form>`,
    acceptWo: (ctx) => {
      const n = ctx.ids ? ctx.ids.length : 1;
      return `<form data-form="wo-accept" class="form-grid">
        <div class="span-2 notice">将对 <b>${n}</b> 条已完成 / 已关闭的工单登记验收，验收后状态变为「已验收」。不符合状态的工单会自动跳过。</div>
        ${UI.field('验收时间', 'accepted_at', { type: 'datetime-local', value: ctx.defaultTime || '', required: true, span: true })}
        ${UI.field('验收人', 'acceptor', { value: ctx.defaultAcceptor || '', required: true, span: true, placeholder: '请输入验收人姓名' })}
        <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">确认验收完成</button></div>
      </form>`;
    },
    profileEdit: (p, meta) => {
      const row = p || {};
      const statusOptions = meta.dicts.operatingStatus && meta.dicts.operatingStatus.length ? meta.dicts.operatingStatus : OPERATING_STATUS;
      const vehicleOptions = meta.dicts.vehicleType && meta.dicts.vehicleType.length ? meta.dicts.vehicleType : VEHICLE_TYPES;
      const faultFree = (v) => v || '';
      return `<form data-form="profile-save" data-id="${row.id || ''}" class="form-grid">
        ${UI.field('车牌号码', 'plate_no', { value: faultFree(row.plate_no), required: true, span: true, placeholder: '如 粤BD12345', attrs: 'maxlength="20"' })}
        ${UI.field('企业名称', 'enterprise', { value: faultFree(row.enterprise), placeholder: '选填' })}
        ${UI.field('运营状况', 'operating_status', { options: statusOptions, value: faultFree(row.operating_status) || '正常', placeholder: '' })}
        ${UI.field('车辆类型', 'vehicle_type', { options: vehicleOptions, value: faultFree(row.vehicle_type) || '普货', placeholder: '' })}
        ${UI.field('设备类别', 'device_type', { options: meta.dicts.deviceType, value: faultFree(row.device_type), placeholder: '请选择' })}
        <div class="span-2 form-section-title">设备信息</div>
        ${UI.field('设备厂家', 'device_manufacturer', { value: faultFree(row.device_manufacturer), placeholder: '选填' })}
        ${UI.field('设备型号', 'device_model', { value: faultFree(row.device_model), placeholder: '选填' })}
        ${UI.field('主机路数', 'main_channels', { value: faultFree(row.main_channels), placeholder: '如 8 路' })}
        ${UI.field('是否配备 BSD 盲区', 'has_bsd', { options: ['否', '是'], value: faultFree(row.has_bsd) || '否', placeholder: '' })}
        ${UI.field('显示屏尺寸', 'screen_size', { value: faultFree(row.screen_size), placeholder: '如 7 寸' })}
        ${UI.field('硬盘容量（G）', 'hdd_capacity', { value: faultFree(row.hdd_capacity), placeholder: '如 500', attrs: 'inputmode="numeric"' })}
        ${UI.field('存储类型', 'storage_type', { options: STORAGE_TYPES, value: faultFree(row.storage_type), placeholder: '请选择' })}
        <div class="span-2 form-section-title">安装与 SIM 卡</div>
        ${UI.field('安装日期', 'install_date', { type: 'date', value: faultFree(row.install_date), placeholder: '' })}
        ${UI.field('SIM 卡号（ICCID，可含字母）', 'sim_iccid', {
          value: faultFree(row.sim_iccid), placeholder: '填写该车安装的 SIM 卡号',
          attrs: 'data-action="iccid-lookup"', help: '输入台账中已有卡号可校验并带出卡类别 / 状态'
        })}
        <div id="iccid-lookup-hint" class="span-2 help-text" style="min-height:16px"></div>
        ${UI.field('备注', 'remark', { rows: 2, span: 2, value: faultFree(row.remark), placeholder: '选填，如安装位置、特殊注意事项' })}
        <div class="span-2 btn-row" style="margin-top:6px"><button type="submit" class="btn btn-primary">保存档案</button></div>
      </form>`;
    },
    profileImport: () => `<div class="notice">每行一辆车，逗号或制表符分隔，列顺序：<b>车牌, 企业, 运营状况, 车辆类型, 设备类别, 设备厂家, 设备型号, 主机路数, BSD, 显示屏, 硬盘容量, 存储类型, 安装日期, SIM卡号, 备注</b>。仅车牌必填；安装日期格式 YYYY-MM-DD；SIM卡号可含字母；同车牌重复导入会覆盖更新。</div>
      <form data-form="profile-import">
        <div class="field"><span class="field-label">批量数据<span class="req">*</span></span>
          <textarea class="textarea" name="text" rows="9" placeholder="粤BD12345,侨城,正常,客运,录像机,有为,K5-P,8路,是,7寸,500,固态,停东区停车场&#10;粤B54321,某某物流,正常,普货,录像机,海康,DS-7808,8路,否,10寸,1000,机械," required></textarea></div>
        <button type="submit" class="btn btn-primary">解析并导入</button>
      </form>`,
    permEdit: (target, catalog) => {
      const checked = target.permissions || [];
      const boxes = catalog.catalog.map((p) => `<label class="check-item">
        <input type="checkbox" class="checkbox" name="permissions" value="${E(p.key)}" ${checked.includes(p.key) ? 'checked' : ''}>${E(p.label)}</label>`).join('');
      return `<form data-form="user-permissions" data-id="${target.id}">
        <div class="notice">为 <b>${E(target.name)}</b>（${E(target.role)}）勾选权限。保存后严格按勾选清单生效并覆盖角色默认：全部取消则等于不授予任何权限（不会回退角色默认）；权限变更即时生效，例如取消「操作日志查看」后该账号将不再显示操作日志菜单、也无法访问操作日志。系统管理员无需分配，默认拥有全部权限。</div>
        <div class="field"><span class="field-label">可分配权限</span><div class="check-grid">${boxes}</div></div>
        <div class="btn-row" style="margin-top:12px"><button type="submit" class="btn btn-primary">保存权限</button></div>
      </form>`;
    },
    photoZoom: (src) => `<div style="text-align:center"><img src="${E(src)}" alt="现场照片" style="max-width:100%;max-height:70vh;border-radius:8px"></div>`
  };

  return { dashboard, workorders, workorderNew, workorderDetail, simcards, stats, operationLogs, users, vehicleProfiles, permissionPanel, modals, woTabs, simTabs, photoStrip };
})();
