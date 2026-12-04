/* 后端 REST 调用封装：Bearer Token + 统一错误对象 */
window.Api = (function () {
  const KEY = 'dexing_token';
  let token = localStorage.getItem(KEY) || '';

  function getToken() { return token; }
  function setToken(value) {
    token = value || '';
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  }
  function clearToken() { setToken(''); }

  async function request(method, path, body, options = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(`/api/${String(path).replace(/^\//, '')}`, { method, headers, body: payload });
    } catch (e) {
      throw new Error('无法连接服务器，请检查服务是否已启动');
    }
    if (options.blob) {
      if (!res.ok) {
        let msg = `下载失败 (${res.status})`;
        try { msg = (await res.json()).message || msg; } catch (_) { /* ignore */ }
        throw new Error(msg);
      }
      return res.blob();
    }
    let data;
    try { data = await res.json(); } catch (_) { throw new Error('服务器响应格式错误'); }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || `请求失败 (${res.status})`);
      err.status = res.status;
      err.data = data;
      if (res.status === 401) clearToken();
      throw err;
    }
    return data.data;
  }

  function qs(params = {}) {
    const p = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') p.append(k, v);
    });
    const s = p.toString();
    return s ? `?${s}` : '';
  }

  async function downloadCsv(path, filename) {
    const blob = await request('GET', path, null, { blob: true });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return {
    getToken, setToken, clearToken, request, qs, downloadCsv,
    get: (path, params) => request('GET', `${path}${qs(params)}`),
    post: (path, body) => request('POST', path, body || {}),
    patch: (path, body) => request('PATCH', path, body || {}),
    del: (path) => request('DELETE', path),
    login: (phone, password) => request('POST', 'auth/login', { phone, password }),
    logout: () => request('POST', 'auth/logout'),
    meta: () => request('GET', 'meta'),
    stats: () => request('GET', 'stats')
  };
})();
