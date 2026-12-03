// Z專案 門市前台主程式（純 ES6，無外部套件，遵循 規格/API.md）

(function () {
  'use strict';

  const KNOWLEDGE_URL = 'https://kuohankp-source.github.io/knowledge/';
  const DEVICE_UNREGISTERED_TEXT =
    '這台裝置還沒登記。請先打開店面知識系統（https://kuohankp-source.github.io/knowledge/）輸入裝置碼登記，再回來這裡。';
  const DEVICE_TOKEN_KEY = 'sanada_device_token'; // 只讀，絕不寫入或刪除
  const SESSION_KEY = 'z_session';
  const IDLE_MINUTES_KEY = 'z_idle_minutes';
  const DEFAULT_IDLE_MINUTES = 30;
  const MAX_IMAGE_EDGE = 1280;
  const IMAGE_QUALITY = 0.75;
  const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

  // 門市待辦狀態分組順序（規格書 3.1 / 4.1）
  const TODO_GROUP_ORDER = ['待補件', '客人已回應', '待聯絡客人', '聯絡中'];

  const DEFAULT_OPTIONS = {
    '結案類型': ['已答覆', '無法聯絡', '客人取消', '非往來廠商'],
    '聯絡結果': {
      'Line': ['已傳送', '未讀', '已讀未回', '已聯絡到'],
      '電話': ['未接通', '已聯絡到'],
      '簡訊': ['已傳送', '已聯絡到'],
      '現場／客人來電': ['已聯絡到']
    },
    '照片上限': 3,
    '查詢頁對外開放': false,
    '查詢頁網址': ''
  };

  // 全域狀態
  const state = {
    isMock: Boolean(window.Z_MOCK && window.Z_MOCK.isEnabled()),
    mockDeviceToken: null, // 模擬模式專用記憶體暫存（絕不寫入 localStorage）
    device: null,
    deviceError: '',
    user: null,
    perms: [],
    todos: [],
    templates: [],
    options: JSON.parse(JSON.stringify(DEFAULT_OPTIONS)),
    homeLoaded: false,
    // 店長／老闆後台
    hints: [],
    board: null,
    stores: [],
    managerTab: 'todo',
    managerStoreFilter: '',
    idleMinutes: DEFAULT_IDLE_MINUTES,
    idleTimer: null,

    // 導覽與目前畫面
    view: 'login', // login | unregistered | home | new | new_success | case | search
    currentCaseId: '',
    currentCaseData: null,
    backTarget: 'home',

    // 查詢頁暫存狀態（從詳情返回時保留）
    searchQuery: '',
    searchIncludeClosed: false,
    searchResults: null,

    // 案件照片快取（fileId -> dataURL，僅頁面生命週期內有效）
    photoCache: {},

    // 建檔成功資料
    createdCase: null
  };

  // DOM 參照
  const elTopbar = document.getElementById('topbar');
  const elTopbarStore = document.getElementById('topbar-store');
  const elTopbarUser = document.getElementById('topbar-user');
  const elMockBadge = document.getElementById('mock-badge');
  const elBrandHome = document.getElementById('brand-home-btn');
  const elLogoutBtn = document.getElementById('logout-btn');
  const elGlobalBanner = document.getElementById('global-banner');
  const elMain = document.getElementById('main-view');
  const elFabReport = document.getElementById('fab-report');
  const elModalRoot = document.getElementById('modal-root');
  const elModalBox = document.getElementById('modal-box');
  const elLightbox = document.getElementById('lightbox');
  const elLightboxImg = document.getElementById('lightbox-img');
  const elLightboxClose = document.getElementById('lightbox-close');
  const elToastContainer = document.getElementById('toast-container');

  // ===== 工具函式 =====

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTWTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return (bytes || 0) + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function statusBadgeClass(status) {
    const known = ['待補件', '客人已回應', '待聯絡客人', '聯絡中', '結案', '待店長處理', '待詢問廠商', '等廠商回覆'];
    return known.includes(status) ? 'badge-status-' + status : 'badge-status-default';
  }

  function showToast(msg, type) {
    const div = document.createElement('div');
    div.className = 'toast' + (type ? ' ' + type : '');
    div.textContent = msg;
    elToastContainer.appendChild(div);
    setTimeout(() => {
      if (div.parentNode) div.parentNode.removeChild(div);
    }, 2800);
  }

  function showBanner(msg, type) {
    if (!msg) {
      elGlobalBanner.textContent = '';
      elGlobalBanner.className = 'global-banner hidden';
      return;
    }
    elGlobalBanner.textContent = msg;
    elGlobalBanner.className = 'global-banner ' + (type || 'error');
  }

  // 只讀 localStorage['sanada_device_token']，絕不寫入或刪除
  function readDeviceToken() {
    let realToken = '';
    try {
      realToken = localStorage.getItem(DEVICE_TOKEN_KEY) || '';
      // 店面知識系統存的是 JSON 字串（前後有引號，例如 "abc123"），要拆掉引號才是真正的裝置碼
      if (realToken.trim().charAt(0) === '"') {
        const parsed = JSON.parse(realToken);
        realToken = typeof parsed === 'string' ? parsed : '';
      }
    } catch (e) {
      realToken = '';
    }
    if (realToken.trim()) {
      return realToken.trim();
    }
    if (state.isMock && state.mockDeviceToken) {
      return state.mockDeviceToken;
    }
    return '';
  }

  function getSession() {
    try {
      return sessionStorage.getItem(SESSION_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function setSession(token, idleMinutes) {
    try {
      sessionStorage.setItem(SESSION_KEY, token);
      if (idleMinutes) {
        sessionStorage.setItem(IDLE_MINUTES_KEY, String(idleMinutes));
      }
    } catch (e) {
      // 忽略無痕模式儲存限制
    }
    state.idleMinutes = Number(idleMinutes) || DEFAULT_IDLE_MINUTES;
    resetIdleTimer();
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(IDLE_MINUTES_KEY);
    } catch (e) {
      // 忽略
    }
    stopIdleTimer();
    state.user = null;
    state.perms = [];
    state.todos = [];
    state.homeLoaded = false;
    state.currentCaseId = '';
    state.currentCaseData = null;
    state.searchResults = null;
    state.photoCache = {};
  }

  // ===== 閒置自動登出 =====

  function stopIdleTimer() {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
  }

  function resetIdleTimer() {
    stopIdleTimer();
    if (!getSession()) return;
    const ms = Math.max(1, state.idleMinutes || DEFAULT_IDLE_MINUTES) * 60 * 1000;
    state.idleTimer = setTimeout(() => {
      const oldSession = getSession();
      clearSession();
      if (oldSession) {
        // 背景通知後端登出，不阻擋畫面切回登入頁
        rawApi({ action: 'logout', session: oldSession }).catch(() => {});
      }
      closeModal();
      renderLoginView('因閒置過久已自動登出，請重新登入。', 'info');
    }, ms);
  }

  function bindIdleListeners() {
    const events = ['click', 'keydown', 'touchstart', 'pointerdown', 'input'];
    let lastTick = 0;
    const onActivity = () => {
      if (!getSession()) return;
      const now = Date.now();
      if (now - lastTick > 3000) {
        lastTick = now;
        resetIdleTimer();
      }
    };
    events.forEach((evt) => {
      window.addEventListener(evt, onActivity, { passive: true });
    });
  }

  // ===== 按鈕鎖定防重複送出 =====

  async function withButtonLock(btn, fn, loadingText) {
    if (!btn || btn.disabled) return;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText || '處理中…';
    try {
      return await fn();
    } finally {
      if (document.body.contains(btn)) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  // ===== API 呼叫層 =====

  async function rawApi(payload) {
    if (state.isMock && window.Z_MOCK) {
      return window.Z_MOCK.request(payload);
    }

    const endpoint = window.Z_CONFIG && window.Z_CONFIG.api ? String(window.Z_CONFIG.api).trim() : '';
    if (!endpoint) {
      return {
        ok: false,
        error: 'server',
        message: '尚未設定後端 API 網址（請在 config.js 填入網址，或於網址加上 ?mock=1 進入模擬模式）'
      };
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        return {
          ok: false,
          error: 'server',
          message: `伺服器回應異常（HTTP ${res.status}），請稍後再試`
        };
      }
      const json = await res.json();
      return json;
    } catch (err) {
      return {
        ok: false,
        error: 'server',
        message: '無法連線至伺服器，請確認店內網路是否正常後再試'
      };
    }
  }

  async function api(payload, opts) {
    const options = opts || {};
    const body = Object.assign({}, payload);
    if (!options.noSession) {
      const sess = getSession();
      if (sess) body.session = sess;
    }

    const res = await rawApi(body);
    if (res && res.ok) {
      if (getSession()) resetIdleTimer();
      return res;
    }

    const errCode = res && res.error ? res.error : 'server';
    let msg = res && res.message ? res.message : '';
    if (!msg) {
      msg = errCode === 'busy' ? '請稍後再試' : '發生未知錯誤，請稍後再試';
    }

    if (errCode === 'session_expired' && !options.ignoreExpired) {
      clearSession();
      closeModal();
      renderLoginView(msg, 'error');
      return { ok: false, error: errCode, message: msg, handled: true };
    }

    if (errCode === 'device_invalid' && !options.ignoreDeviceInvalid) {
      clearSession();
      closeModal();
      renderUnregisteredView(msg);
      return { ok: false, error: errCode, message: msg, handled: true };
    }

    return { ok: false, error: errCode, message: msg, handled: false };
  }

  // ===== 複製到剪貼簿 =====

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        // 降級使用 execCommand
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  // ===== 輸入草稿暫存（規格 4.0a） =====
  // 存在這台裝置的 IndexedDB（照片也存），跟著人員代碼走；送出成功才清掉，保留 3 天。
  // sessionStorage 記住「正在填的表單」，頁面被手機重新整理後登入回來自動回到那個畫面。

  const DRAFT_DB = 'z-drafts';
  const DRAFT_TTL_MS = 3 * 24 * 60 * 60 * 1000;
  const ACTIVE_DRAFT_KEY = 'z_active_draft';
  let draftDbPromise = null;
  let nextDraftDesc = null;      // 開視窗前設定，openModal 讀走
  let modalDraft = null;         // 目前視窗的草稿控制器
  let viewDraft = null;          // 新增詢問單畫面的草稿控制器

  function draftDb() {
    if (!draftDbPromise) {
      draftDbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
        const req = indexedDB.open(DRAFT_DB, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('drafts', { keyPath: 'key' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return draftDbPromise;
  }

  async function draftTx(mode, fn) {
    try {
      const db = await draftDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', mode);
        const out = fn(tx.objectStore('drafts'));
        tx.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      return undefined; // 不支援或空間不足：不影響正常操作
    }
  }

  const draftGet = (key) => draftTx('readonly', (st) => st.get(key));
  const draftPut = (rec) => draftTx('readwrite', (st) => st.put(rec));
  const draftDelete = (key) => draftTx('readwrite', (st) => st.delete(key));
  const draftAll = () => draftTx('readonly', (st) => st.getAll());

  function draftKeyOf(desc) {
    const user = (state.user && state.user.code) || '';
    const edit = desc.edit ? `|${desc.edit['目標']}#${desc.edit['序號']}` : '';
    return `${user}|${desc.type}|${desc.caseId || ''}|${desc.action || ''}${edit}`;
  }

  async function myDrafts() {
    const user = (state.user && state.user.code) || '';
    const all = (await draftAll()) || [];
    const now = Date.now();
    const mine = [];
    for (const d of all) {
      if (now - (d.savedAt || 0) > DRAFT_TTL_MS) { draftDelete(d.key); continue; }
      if (d.user === user) mine.push(d);
    }
    return mine.sort((a, b) => b.savedAt - a.savedAt);
  }

  function setActiveDraft(desc) {
    try { sessionStorage.setItem(ACTIVE_DRAFT_KEY, JSON.stringify(desc)); } catch (e) { /* 忽略 */ }
  }

  function getActiveDraft() {
    try { return JSON.parse(sessionStorage.getItem(ACTIVE_DRAFT_KEY) || 'null'); } catch (e) { return null; }
  }

  /** 使用者自己離開（按取消、關閉、返回）才清掉「正在填」；被登出、重新整理不清 */
  function clearActiveDraft(layer) {
    const a = getActiveDraft();
    if (a && (!layer || a.layer === layer)) {
      try { sessionStorage.removeItem(ACTIVE_DRAFT_KEY); } catch (e) { /* 忽略 */ }
    }
  }

  function draftControlKey(el) {
    if (el.id) return '#' + el.id;
    for (const a of Array.from(el.attributes)) {
      if (a.name.indexOf('data-') === 0) return `[${a.name}="${a.value}"]`;
    }
    return '';
  }

  function draftControls(container) {
    return Array.from(container.querySelectorAll('input, textarea, select'))
      .filter((el) => el.type !== 'file' && el.type !== 'button' && el.type !== 'submit' && draftControlKey(el));
  }

  /**
   * 把一個表單接上草稿。desc：{ type, layer:'modal'|'view', caseId, action, title, edit, ... }
   * photoHook：{ get: () => 照片陣列, set: (陣列) => 放回並重畫 }（沒有照片可省略）
   */
  function attachDraft(container, desc, photoHook) {
    if (!state.user) return null;
    const key = draftKeyOf(desc);
    let timer = null;
    let alive = true;
    let restoring = false;

    const ctrl = {
      key,
      async save() {
        if (!alive || restoring) return;
        const fields = {};
        let hasText = false;
        draftControls(container).forEach((el) => {
          const k = draftControlKey(el);
          if (el.type === 'checkbox') fields[k] = { c: el.checked };
          else {
            fields[k] = { v: el.value };
            if (String(el.value).trim()) hasText = true;
          }
        });
        const photos = photoHook ? (photoHook.get() || []).map((p) => ({
          mimeType: p.mimeType, base64: p.base64, dataUrl: p.dataUrl, width: p.width, height: p.height,
          bytes: p.bytes, fileId: p.fileId || null, kind: p.kind || '' })) : [];
        if (!hasText && !photos.length) { await draftDelete(key); return; }
        await draftPut({ key, user: state.user.code, desc, title: desc.title || '', caseId: desc.caseId || '',
          savedAt: Date.now(), fields, photos });
      },
      schedule() {
        if (!alive || restoring) return;
        clearTimeout(timer);
        timer = setTimeout(() => ctrl.save(), 400);
      },
      flush() { clearTimeout(timer); return ctrl.save(); },
      async done() { alive = false; clearTimeout(timer); await draftDelete(key); clearActiveDraft(desc.layer); },
      stop() { alive = false; clearTimeout(timer); }
    };

    container.addEventListener('input', ctrl.schedule);
    container.addEventListener('change', ctrl.schedule);
    // 照片變動（縮圖增減）也存
    const photoObserver = new MutationObserver(() => ctrl.schedule());
    photoObserver.observe(container, { childList: true, subtree: true });
    setActiveDraft(desc);

    // 帶回上次沒送出的內容
    draftGet(key).then((rec) => {
      if (!alive || !rec || Date.now() - rec.savedAt > DRAFT_TTL_MS) return;
      restoring = true;
      Object.keys(rec.fields || {}).forEach((k) => {
        let el = null;
        try { el = container.querySelector(k); } catch (e) { el = null; }
        if (!el) return;
        const f = rec.fields[k];
        if ('c' in f) {
          if (el.checked !== f.c) { el.checked = f.c; el.dispatchEvent(new Event('change', { bubbles: true })); }
        } else if (el.value !== f.v) {
          el.value = f.v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          if (el.tagName === 'SELECT') el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      if (photoHook && rec.photos && rec.photos.length) photoHook.set(rec.photos.map((p) => Object.assign({}, p)));
      restoring = false;
      const note = document.createElement('div');
      note.className = 'draft-note';
      note.innerHTML = `<span>已帶回剛才沒送出的內容（${escapeHtml(formatTWTime(new Date(rec.savedAt).toISOString()))}）</span>
        <button type="button" class="btn btn-outline btn-sm">清除重填</button>`;
      note.querySelector('button').addEventListener('click', async () => {
        await draftDelete(key);
        ctrl.stop();
        // 重新打開同一個畫面＝空白表單
        if (desc.layer === 'view') renderNewCaseView();
        else { closeModal(); resumeDraftDesc(desc, true); }
      });
      const anchor = container.querySelector('.modal-header') || container.querySelector('.detail-topbar');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(note, anchor.nextSibling);
      else container.prepend(note);
    });

    // 切到別的 App 前先存
    const onHide = () => { if (document.visibilityState === 'hidden') ctrl.flush(); };
    document.addEventListener('visibilitychange', onHide);
    const cleanup = () => {
      photoObserver.disconnect();
      document.removeEventListener('visibilitychange', onHide);
      container.removeEventListener('input', ctrl.schedule);
      container.removeEventListener('change', ctrl.schedule);
    };
    const origStop = ctrl.stop;
    ctrl.stop = () => { origStop(); cleanup(); };
    const origDone = ctrl.done;
    ctrl.done = async () => { cleanup(); await origDone(); };
    return ctrl;
  }

  /** 送出成功：清掉目前視窗的草稿 */
  function finishModalDraft() {
    if (modalDraft) { modalDraft.done(); modalDraft = null; }
  }

  /** 依草稿描述重新打開那個畫面（自動回到原畫面、首頁「繼續」、清除重填共用） */
  async function resumeDraftDesc(desc, keepCase) {
    if (!desc) return;
    if (desc.type === 'new') { renderNewCaseView(); return; }
    if (desc.type === 'report') { openReportModal(); return; }
    if (!desc.caseId) return;
    if (!keepCase || !state.currentCaseData || state.currentCaseData.case['單號'] !== desc.caseId) {
      await navigateToCase(desc.caseId);
    }
    const data = state.currentCaseData;
    if (!data || !data.case || data.case['單號'] !== desc.caseId) return;
    const c = data.case;
    switch (desc.type) {
      case 'mgr': openManagerActionModal(c, desc.action, desc.edit || undefined); break;
      case 'note': openNotePhotoModal(c, desc.action, desc.label, desc.placeholder); break;
      case 'contact': openContactModal(c); break;
      case 'close': openCloseCaseModal(c); break;
      case 'editcase': openEditCaseModal(c); break;
      case 'photos': openPhotoManageModal(c); break;
      case 'orderid': openOrderIdModal(c); break;
      default: break;
    }
  }

  /** 首頁：還沒送出的草稿清單 */
  async function renderDraftList() {
    const slot = document.getElementById('draft-list');
    if (!slot) return;
    const list = await myDrafts();
    if (!document.body.contains(slot)) return;
    if (!list.length) { slot.innerHTML = ''; return; }
    slot.innerHTML = `
      <div class="card draft-box">
        <h2 class="card-title">還沒送出的草稿（${list.length}）</h2>
        ${list.map((d, i) => `
          <div class="draft-item">
            <div class="draft-info">
              <strong>${escapeHtml(d.title || '草稿')}</strong>
              ${d.caseId ? `<span class="mono">${escapeHtml(d.caseId)}</span>` : ''}
              <span class="draft-time">${escapeHtml(formatTWTime(new Date(d.savedAt).toISOString()))}${d.photos && d.photos.length ? `・照片 ${d.photos.length} 張` : ''}</span>
            </div>
            <div class="draft-btns">
              <button type="button" class="btn btn-primary btn-sm" data-draft-go="${i}">繼續</button>
              <button type="button" class="btn btn-outline btn-sm" data-draft-del="${i}">刪除</button>
            </div>
          </div>`).join('')}
      </div>`;
    slot.querySelectorAll('[data-draft-go]').forEach((b) => b.addEventListener('click', () => {
      const d = list[Number(b.getAttribute('data-draft-go'))];
      state.backTarget = 'home';
      resumeDraftDesc(d.desc);
    }));
    slot.querySelectorAll('[data-draft-del]').forEach((b) => b.addEventListener('click', async () => {
      const d = list[Number(b.getAttribute('data-draft-del'))];
      if (!window.confirm(`確定刪除「${d.title || '草稿'}」${d.caseId ? '（' + d.caseId + '）' : ''}的草稿？刪除後無法復原。`)) return;
      await draftDelete(d.key);
      renderDraftList();
    }));
  }

  /** 登入後：剛才有正在填的表單（頁面被重新整理）→ 自動回去 */
  async function resumeActiveDraft() {
    const a = getActiveDraft();
    if (!a || !state.user) return false;
    const rec = await draftGet(draftKeyOf(a));
    if (!rec) { clearActiveDraft(); return false; }
    await resumeDraftDesc(a);
    return true;
  }

  // ===== 照片：讀檔 → 編輯（畫線、框選、轉向）→ 壓縮（長邊 1280px、JPEG 品質 0.75） =====
  // 規格 4.0：只存編輯後的那張；取消編輯＝不加這張照片（回傳 null）。

  function loadImageToCanvas(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('請選擇圖片檔案（JPG、PNG、HEIC 等）'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取圖片檔案失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('無法解析此圖片格式，請改選其他照片'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) {
            reject(new Error('圖片尺寸異常'));
            return;
          }
          const longEdge = Math.max(w, h);
          if (longEdge > MAX_IMAGE_EDGE) {
            const ratio = MAX_IMAGE_EDGE / longEdge;
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function encodeCanvas(canvas) {
    let quality = IMAGE_QUALITY;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let base64 = dataUrl.split(',')[1] || '';
    let bytes = Math.floor((base64.length * 3) / 4);
    // 若超過 2MB 上限，嘗試降品質重壓
    const fallbackQualities = [0.6, 0.45, 0.35];
    for (let i = 0; i < fallbackQualities.length && bytes > MAX_UPLOAD_BYTES; i++) {
      quality = fallbackQualities[i];
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      base64 = dataUrl.split(',')[1] || '';
      bytes = Math.floor((base64.length * 3) / 4);
    }
    if (bytes > MAX_UPLOAD_BYTES) throw new Error('壓縮後照片仍超過 2MB 上限，請改用較小圖片');
    return { mimeType: 'image/jpeg', base64, dataUrl, width: canvas.width, height: canvas.height, bytes, fileId: null };
  }

  /** 選好一張照片後：先編輯再壓縮。按「取消」回傳 null。 */
  async function compressImageFile(file) {
    const canvas = await loadImageToCanvas(file);
    const edited = await openPhotoEditor(canvas);
    if (!edited) return null;
    return encodeCanvas(edited);
  }

  function cloneCanvas(src) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  /**
   * 照片編輯畫面（全螢幕）。工具：畫線、框選、轉向、上一步。
   * 回傳 Promise<canvas|null>。
   */
  function openPhotoEditor(sourceCanvas) {
    return new Promise((resolve) => {
      const UNDO_LIMIT = 15;
      const COLOR = '#ef2b2b';
      let work = cloneCanvas(sourceCanvas);
      const undo = [];
      let tool = 'pen';
      let dragging = null; // { start:[x,y], snapshot, last:[x,y] }

      const wrap = document.createElement('div');
      wrap.className = 'photo-editor';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.setAttribute('aria-label', '編輯照片');
      wrap.innerHTML = `
        <div class="pe-top">
          <button type="button" class="btn btn-ghost pe-cancel">取消</button>
          <div class="pe-title">編輯照片</div>
          <button type="button" class="btn btn-primary pe-done">完成</button>
        </div>
        <div class="pe-stage"><canvas class="pe-canvas"></canvas></div>
        <div class="pe-tools">
          <button type="button" class="pe-tool is-active" data-tool="pen" aria-pressed="true"><span class="pe-ico">✏️</span>畫線</button>
          <button type="button" class="pe-tool" data-tool="rect" aria-pressed="false"><span class="pe-ico">▢</span>框選</button>
          <button type="button" class="pe-tool" data-cmd="rotate"><span class="pe-ico">⟳</span>轉向</button>
          <button type="button" class="pe-tool" data-cmd="undo" disabled><span class="pe-ico">↶</span>上一步</button>
        </div>
        <div class="pe-hint">用手指在照片上畫線；不需要編輯直接按「完成」</div>`;
      document.body.appendChild(wrap);
      document.body.classList.add('pe-open');

      const view = wrap.querySelector('.pe-canvas');
      const vctx = view.getContext('2d');
      const undoBtn = wrap.querySelector('[data-cmd="undo"]');
      const hint = wrap.querySelector('.pe-hint');

      function lineWidth() {
        return Math.max(4, Math.round(Math.max(work.width, work.height) / 180));
      }
      function paint() {
        if (view.width !== work.width || view.height !== work.height) {
          view.width = work.width;
          view.height = work.height;
        }
        vctx.drawImage(work, 0, 0);
      }
      function pushUndo() {
        undo.push(cloneCanvas(work));
        if (undo.length > UNDO_LIMIT) undo.shift();
        undoBtn.disabled = false;
      }
      function toImageXY(ev) {
        const r = view.getBoundingClientRect();
        return [
          ((ev.clientX - r.left) / r.width) * work.width,
          ((ev.clientY - r.top) / r.height) * work.height
        ];
      }
      function strokeStyle(ctx) {
        ctx.strokeStyle = COLOR;
        ctx.lineWidth = lineWidth();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
      }

      function setTool(t) {
        tool = t;
        wrap.querySelectorAll('[data-tool]').forEach((b) => {
          const on = b.dataset.tool === t;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        hint.textContent = t === 'pen'
          ? '用手指在照片上畫線；不需要編輯直接按「完成」'
          : '用手指拉出方框，把要注意的地方框起來';
      }

      view.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        if (dragging) return;
        try { view.setPointerCapture(ev.pointerId); } catch (e) { /* 舊瀏覽器 */ }
        pushUndo();
        const p = toImageXY(ev);
        dragging = { id: ev.pointerId, start: p, last: p, snapshot: tool === 'rect' ? cloneCanvas(work) : null };
        if (tool === 'pen') {
          const ctx = work.getContext('2d');
          strokeStyle(ctx);
          ctx.beginPath();
          ctx.arc(p[0], p[1], lineWidth() / 2, 0, Math.PI * 2);
          ctx.fillStyle = COLOR;
          ctx.fill();
          paint();
        }
      });
      view.addEventListener('pointermove', (ev) => {
        if (!dragging || ev.pointerId !== dragging.id) return;
        ev.preventDefault();
        const p = toImageXY(ev);
        const ctx = work.getContext('2d');
        if (tool === 'pen') {
          strokeStyle(ctx);
          ctx.beginPath();
          ctx.moveTo(dragging.last[0], dragging.last[1]);
          ctx.lineTo(p[0], p[1]);
          ctx.stroke();
        } else {
          ctx.drawImage(dragging.snapshot, 0, 0);
          strokeStyle(ctx);
          const s = dragging.start;
          ctx.strokeRect(Math.min(s[0], p[0]), Math.min(s[1], p[1]), Math.abs(p[0] - s[0]), Math.abs(p[1] - s[1]));
        }
        dragging.last = p;
        paint();
      });
      function endDrag(ev) {
        if (!dragging || ev.pointerId !== dragging.id) return;
        // 框選只點一下沒拉開：當作沒畫
        if (tool === 'rect') {
          const s = dragging.start, p = dragging.last;
          if (Math.abs(p[0] - s[0]) < 6 && Math.abs(p[1] - s[1]) < 6) {
            work = undo.pop();
            undoBtn.disabled = undo.length === 0;
            paint();
          }
        }
        dragging = null;
      }
      view.addEventListener('pointerup', endDrag);
      view.addEventListener('pointercancel', endDrag);

      wrap.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
      wrap.querySelector('[data-cmd="rotate"]').addEventListener('click', () => {
        pushUndo();
        const r = document.createElement('canvas');
        r.width = work.height;
        r.height = work.width;
        const ctx = r.getContext('2d');
        ctx.translate(r.width, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(work, 0, 0);
        // 轉完要把畫布的方向設定歸零，否則之後畫線、框選、上一步都會被多轉一次
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        work = r;
        paint();
      });
      undoBtn.addEventListener('click', () => {
        if (!undo.length) return;
        work = undo.pop();
        undoBtn.disabled = undo.length === 0;
        paint();
      });

      function finish(result) {
        wrap.remove();
        document.body.classList.remove('pe-open');
        resolve(result);
      }
      wrap.querySelector('.pe-cancel').addEventListener('click', () => finish(null));
      wrap.querySelector('.pe-done').addEventListener('click', () => finish(work));

      paint();
    });
  }

  // ===== 頂部列與浮動按鈕更新 =====

  function updateChrome() {
    const loggedIn = Boolean(getSession() && state.user);
    if (loggedIn) {
      elTopbar.classList.remove('hidden');
      elFabReport.classList.remove('hidden');
      elTopbarStore.textContent = isManager()
        ? (state.user.role || '店長') + '後台'
        : state.user.storeName
          ? state.user.storeName + '店'
          : state.user.store || '';
      elTopbarUser.textContent = `${state.user.name}（${state.user.code}）`;
    } else {
      elTopbar.classList.add('hidden');
      elFabReport.classList.add('hidden');
    }
    elMockBadge.classList.toggle('hidden', !state.isMock);
  }

  // ===== 通用 Modal 與燈箱 =====

  function openModal(html, onReady) {
    const desc = nextDraftDesc;
    nextDraftDesc = null;
    if (modalDraft) { modalDraft.flush(); modalDraft.stop(); modalDraft = null; }
    elModalBox._draftPhotos = null;
    elModalBox.innerHTML = html;
    elModalRoot.classList.remove('hidden');
    const closeBtns = elModalBox.querySelectorAll('[data-close-modal]');
    closeBtns.forEach((b) => b.addEventListener('click', dismissModal));
    if (onReady) onReady(elModalBox);
    if (desc) modalDraft = attachDraft(elModalBox, Object.assign({ layer: 'modal' }, desc), elModalBox._draftPhotos);
  }

  /** 關閉視窗：還沒送出的內容先存成草稿 */
  function closeModal() {
    if (modalDraft) { modalDraft.flush(); modalDraft.stop(); modalDraft = null; }
    elModalRoot.classList.add('hidden');
    elModalBox.innerHTML = '';
  }

  /** 使用者自己關掉視窗（取消、✕、點背景、Esc） */
  function dismissModal() {
    clearActiveDraft('modal');
    closeModal();
  }

  function openLightbox(src) {
    elLightboxImg.src = src;
    elLightbox.classList.remove('hidden');
  }

  function closeLightbox() {
    elLightbox.classList.add('hidden');
    elLightboxImg.src = '';
  }

  // ===== 畫面 1：裝置未登記 =====

  function renderUnregisteredView(customMessage) {
    state.view = 'unregistered';
    state.currentCaseId = '';
    updateChrome();
    showBanner('');

    const msg = customMessage || DEVICE_UNREGISTERED_TEXT;
    elMain.innerHTML = `
      <div class="auth-container">
        <div class="auth-brand">
          <div class="auth-logo">Z</div>
          <h1 class="auth-title">門市詢問單系統</h1>
        </div>

        <div class="card">
          <h2 class="card-title">這台裝置尚未登記</h2>
          <p style="margin-top:0; font-size:16px; line-height:1.7;">${escapeHtml(msg)}</p>
          <div style="margin-top:18px; display:flex; flex-direction:column; gap:10px;">
            <a class="btn btn-primary btn-lg btn-block" href="${KNOWLEDGE_URL}" target="_blank" rel="noopener noreferrer">
              前往店面知識系統登記裝置
            </a>
            <button type="button" id="retry-device-btn" class="btn btn-outline btn-block">
              我已完成登記，重新檢查裝置
            </button>
          </div>
          ${
            state.isMock
              ? `
            <div class="mock-helper-box">
              <p><strong>模擬模式提示：</strong>目前瀏覽器的 <code>localStorage['sanada_device_token']</code> 沒有值，因此顯示正式環境的未登記畫面（本系統只讀不寫入該值）。</p>
              <button type="button" id="mock-use-device-btn" class="btn btn-soft btn-block">
                使用模擬已登記裝置（中友店平板）進入登入頁
              </button>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    document.getElementById('retry-device-btn').addEventListener('click', () => {
      initDeviceAndLogin();
    });

    const mockBtn = document.getElementById('mock-use-device-btn');
    if (mockBtn) {
      mockBtn.addEventListener('click', () => {
        state.mockDeviceToken = 'mock_zhongyou_tablet';
        state.device = null;
        initDeviceAndLogin();
      });
    }
  }

  // ===== 畫面 1B：登入頁 =====

  async function initDeviceAndLogin(bannerMsg, bannerType) {
    const token = readDeviceToken();
    if (!token) {
      renderUnregisteredView();
      return;
    }

    state.view = 'login';
    state.currentCaseId = '';
    updateChrome();
    showBanner('');

    // 若尚未取得裝置資訊，先呼叫一次 device
    if (!state.device) {
      elMain.innerHTML = `<div class="auth-container"><div class="card loading-box">正在確認裝置身分…</div></div>`;
      const res = await api({ action: 'device', deviceToken: token }, { noSession: true });
      if (!res.ok) {
        if (!res.handled) {
          renderUnregisteredView(res.message);
        }
        return;
      }
      state.device = res.device;
    }

    renderLoginView(bannerMsg, bannerType);
  }

  function renderLoginView(bannerMsg, bannerType) {
    const token = readDeviceToken();
    if (!token) {
      renderUnregisteredView();
      return;
    }
    if (!state.device) {
      initDeviceAndLogin(bannerMsg, bannerType);
      return;
    }

    state.view = 'login';
    state.currentCaseId = '';
    updateChrome();
    showBanner(bannerMsg || '', bannerType || 'info');

    const dev = state.device;
    const isUnboundStore = !dev.store;
    const devDisplay = dev.label || '已登記裝置';
    const storeDisplay = dev.storeName ? `（${dev.storeName}店）` : isUnboundStore ? '（未綁定門市）' : '';

    elMain.innerHTML = `
      <div class="auth-container">
        <div class="auth-brand">
          <div class="auth-logo">Z</div>
          <h1 class="auth-title">門市詢問單登入</h1>
        </div>

        <div class="card">
          <div class="device-pill ${isUnboundStore ? 'warn' : ''}">
            <span>這台是：${escapeHtml(devDisplay)}${escapeHtml(storeDisplay)}</span>
            ${state.isMock ? '<span class="badge badge-mock">模擬</span>' : ''}
          </div>

          ${
            isUnboundStore
              ? `<div class="form-error" style="margin-top:0; margin-bottom:16px;">
                   此裝置沒有綁定門市：店長、老闆可以登入；門市同事請改用店內平板或門市手機。
                 </div>`
              : ''
          }

          <form id="login-form" novalidate>
            <div class="form-group">
              <label class="form-label" for="login-code">人員代碼<span class="req">*</span></label>
              <input
                id="login-code"
                name="code"
                type="text"
                class="form-control"
                autocomplete="username"
                autocapitalize="characters"
                placeholder="例如：A01"
                required
              />
            </div>

            <div class="form-group">
              <label class="form-label" for="login-password">數字密碼<span class="req">*</span></label>
              <input
                id="login-password"
                name="password"
                type="password"
                inputmode="numeric"
                pattern="[0-9]*"
                class="form-control"
                autocomplete="current-password"
                placeholder="請輸入數字密碼"
                required
              />
            </div>

            <div id="login-error" class="form-error hidden"></div>

            <button
              type="submit"
              id="login-submit-btn"
              class="btn btn-primary btn-lg btn-block"
              style="margin-top:16px;"
            >
              登入
            </button>
          </form>

          ${
            state.isMock
              ? `
            <div class="mock-helper-box">
              <p><strong>模擬測試帳號：</strong>門市 <code>A01</code> / <code>1234</code>（中友店・小明）；店長 <code>S</code> / <code>9999</code></p>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" id="mock-fill-btn" class="btn btn-outline btn-sm">帶入門市 A01</button>
                <button type="button" id="mock-fill-mgr-btn" class="btn btn-outline btn-sm">帶入店長 S</button>
                <button type="button" id="mock-clear-dev-btn" class="btn btn-outline btn-sm">切換回「未登記裝置」畫面</button>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    const form = document.getElementById('login-form');
    const errEl = document.getElementById('login-error');
    const codeInput = document.getElementById('login-code');
    const pwdInput = document.getElementById('login-password');
    const submitBtn = document.getElementById('login-submit-btn');

    // 沒綁門市的裝置（店長、老闆用）也可以輸入；門市同事在這種裝置登入時後端會擋下並說明
    if (codeInput) {
      codeInput.focus();
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const code = codeInput.value.trim();
      const password = pwdInput.value.trim();
      if (!code || !password) {
        errEl.textContent = '請輸入人員代碼與數字密碼';
        errEl.classList.remove('hidden');
        return;
      }

      await withButtonLock(
        submitBtn,
        async () => {
          const res = await api(
            {
              action: 'login',
              deviceToken: readDeviceToken(),
              code,
              password
            },
            { noSession: true }
          );
          if (!res.ok) {
            if (!res.handled) {
              errEl.textContent = res.message;
              errEl.classList.remove('hidden');
              pwdInput.value = '';
              pwdInput.focus();
            }
            return;
          }
          setSession(res.session, res.idleMinutes);
          state.user = res.user;
          state.perms = res.perms || [];
          showBanner('');
          await navigateToHome();
        },
        '登入中…'
      );
    });

    const mockFill = document.getElementById('mock-fill-btn');
    if (mockFill) {
      mockFill.addEventListener('click', () => {
        codeInput.value = 'A01';
        pwdInput.value = '1234';
      });
    }

    const mockFillMgr = document.getElementById('mock-fill-mgr-btn');
    if (mockFillMgr) {
      mockFillMgr.addEventListener('click', () => {
        codeInput.value = 'S';
        pwdInput.value = '9999';
      });
    }

    const mockClearDev = document.getElementById('mock-clear-dev-btn');
    if (mockClearDev) {
      mockClearDev.addEventListener('click', () => {
        state.mockDeviceToken = null;
        state.device = null;
        renderUnregisteredView();
      });
    }
  }

  // ===== 畫面 2：待辦面板（首頁，呼叫一次 home） =====

  async function navigateToHome() {
    if (viewDraft) { viewDraft.flush(); viewDraft.stop(); viewDraft = null; }
    state.view = 'home';
    state.currentCaseId = '';
    state.backTarget = 'home';
    showBanner('');
    updateChrome();

    elMain.innerHTML = `<div class="loading-box">正在載入待辦面板…</div>`;

    const res = await api({ action: 'home' });
    if (!res.ok) {
      if (!res.handled) {
        showBanner(res.message, 'error');
        elMain.innerHTML = `
          <div class="card empty-state">
            <p>${escapeHtml(res.message)}</p>
            <button type="button" id="home-retry-btn" class="btn btn-primary">重新載入</button>
          </div>
        `;
        document.getElementById('home-retry-btn').addEventListener('click', navigateToHome);
      }
      return;
    }

    state.user = res.user || state.user;
    state.perms = res.perms || [];
    state.todos = Array.isArray(res.todos) ? res.todos : [];
    state.templates = Array.isArray(res.templates) ? res.templates : [];
    state.options = Object.assign({}, DEFAULT_OPTIONS, res.options || {});
    state.hints = Array.isArray(res.hints) ? res.hints : [];
    state.board = Array.isArray(res.board) ? res.board : null;
    state.stores = Array.isArray(res.stores) ? res.stores : [];
    state.storeTodos = Array.isArray(res.storeTodos) ? res.storeTodos : null;
    state.homeLoaded = true;

    updateChrome();
    renderHomeView();

    // Discord 通知的單號連結（#/case/單號）：登入後直接打開那張單
    const deepId = takeDeepLinkCaseId();
    if (deepId) await navigateToCase(deepId);
    else await resumeActiveDraft();
  }

  /** 讀出網址 #/case/單號 並清掉，避免重新整理後又跳一次 */
  function takeDeepLinkCaseId() {
    const m = String(location.hash || '').match(/^#\/case\/([A-Za-z0-9]+)$/);
    if (!m) return '';
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
    return decodeURIComponent(m[1]);
  }

  function renderCaseSummaryCard(item) {
    const overdue = Boolean(item['逾時']);
    const isTest = Boolean(item['是否測試單']);
    const status = item['目前狀態'] || '';
    const isContacting = status === '聯絡中';
    const hasNextInfo = Boolean(item['建議下一步'] || item['下次聯絡時間']);

    return `
      <button type="button" class="case-card ${overdue ? 'is-overdue' : ''}" data-open-case="${escapeHtml(item['單號'])}">
        <div class="case-card-top">
          <span class="case-id mono">${escapeHtml(item['單號'])}</span>
          <div class="case-badges">
            ${overdue ? '<span class="badge badge-overdue">逾時</span>' : ''}
            ${isTest ? '<span class="badge badge-test">測試單</span>' : ''}
            ${item['已封存'] ? '<span class="badge badge-status-default">已封存</span>' : ''}
            ${isManager() ? `<span class="badge badge-store">${escapeHtml(storeNameOf(item['店別']))}</span>` : ''}
            <span class="badge ${statusBadgeClass(status)}">${escapeHtml(status)}</span>
            <span class="badge badge-status-default">第 ${escapeHtml(item['目前第幾輪'] || 1)} 輪</span>
          </div>
        </div>
        <div class="case-customer">
          ${escapeHtml(item['客人姓名'])}　<span class="mono" style="font-size:15px; color:var(--text-muted);">${escapeHtml(item['電話'])}</span>
        </div>
        ${
          item['詢問商品']
            ? `<div class="case-product">商品：${escapeHtml(item['詢問商品'])}</div>`
            : ''
        }
        <div class="case-meta">
          ${
            item['到期時間']
              ? `<span class="${overdue ? 'overdue-text' : ''}">到期：${escapeHtml(formatTWTime(item['到期時間']))}</span>`
              : ''
          }
          <span>建檔：${escapeHtml(formatTWTime(item['建檔時間']))}</span>
        </div>
        ${
          isContacting || hasNextInfo
            ? `
          <div class="next-step-box">
            ${item['建議下一步'] ? `<div>建議下一步：${escapeHtml(item['建議下一步'])}</div>` : ''}
            ${
              item['下次聯絡時間']
                ? `<div class="next-step-time">下次聯絡時間：${escapeHtml(formatTWTime(item['下次聯絡時間']))}</div>`
                : ''
            }
          </div>
        `
            : ''
        }
      </button>
    `;
  }

  function renderHomeView() {
    if (isManager()) return renderManagerHome();
    const todos = state.todos || [];
    const overdueCount = todos.filter((t) => t['逾時']).length;

    // 依狀態分組
    const groups = new Map();
    TODO_GROUP_ORDER.forEach((st) => groups.set(st, []));
    todos.forEach((item) => {
      const st = item['目前狀態'] || '其他';
      if (!groups.has(st)) groups.set(st, []);
      groups.get(st).push(item);
    });

    let groupsHtml = '';
    groups.forEach((list, statusName) => {
      if (list.length === 0) return;
      const gOverdue = list.filter((x) => x['逾時']).length;
      groupsHtml += `
        <section class="todo-group">
          <h2 class="todo-group-header">
            <span class="badge ${statusBadgeClass(statusName)}" style="font-size:15px; padding:5px 12px;">${escapeHtml(statusName)}</span>
            <span>${list.length} 件</span>
            ${gOverdue > 0 ? `<span class="badge badge-overdue">逾時 ${gOverdue}</span>` : ''}
          </h2>
          <div class="todo-grid">
            ${list.map(renderCaseSummaryCard).join('')}
          </div>
        </section>
      `;
    });

    if (!groupsHtml) {
      groupsHtml = `
        <div class="card empty-state">
          <div style="font-size:36px; margin-bottom:8px;">✓</div>
          <div style="font-size:18px; font-weight:800; color:var(--text);">目前沒有待辦詢問單</div>
          <p style="margin:6px 0 0;">可以點上方「＋ 新增詢問單」建立新單，或使用「查詢」查看歷史案件。</p>
        </div>
      `;
    }

    elMain.innerHTML = `
      <div class="home-toolbar">
        <button type="button" id="btn-new-case" class="btn btn-primary btn-lg btn-grow">＋ 新增詢問單</button>
        <button type="button" id="btn-go-search" class="btn btn-outline btn-lg btn-grow">查詢案件</button>
        <button type="button" id="btn-refresh-home" class="btn btn-outline btn-lg">重新整理</button>
      </div>

      <div id="draft-list"></div>

      <div class="summary-strip">
        <div class="summary-pill">
          <span>待辦總數</span>
          <span class="summary-num">${todos.length}</span>
        </div>
        <div class="summary-pill ${overdueCount > 0 ? 'overdue' : ''}">
          <span>逾時案件</span>
          <span class="summary-num">${overdueCount}</span>
        </div>
      </div>

      ${groupsHtml}
    `;

    document.getElementById('btn-new-case').addEventListener('click', renderNewCaseView);
    document.getElementById('btn-go-search').addEventListener('click', renderSearchView);
    renderDraftList();
    document.getElementById('btn-refresh-home').addEventListener('click', (e) => {
      withButtonLock(e.currentTarget, navigateToHome, '載入中…');
    });

    elMain.querySelectorAll('[data-open-case]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.backTarget = 'home';
        navigateToCase(btn.getAttribute('data-open-case'));
      });
    });
  }

  // ===== 廠商照片：讀圖、合成給廠商的圖片、下載（規格 4.2 廠商照片） =====

  async function loadPhotoDataUrl(fid) {
    if (state.photoCache[fid]) return state.photoCache[fid];
    const res = await api({ action: 'photo', fileId: fid });
    if (!res.ok) throw new Error(res.message || '照片載入失敗');
    const url = `data:${res.mimeType || 'image/jpeg'};base64,${res.data}`;
    state.photoCache[fid] = url;
    return url;
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('照片無法顯示'));
      img.src = src;
    });
  }

  /** 已上傳的照片 → 畫布（給編輯另存用），長邊不超過 1280 */
  async function photoToCanvas(fid) {
    const img = await loadImageEl(await loadPhotoDataUrl(fid));
    let w = img.naturalWidth || img.width || 800;
    let h = img.naturalHeight || img.height || 600;
    const r = Math.min(1, MAX_IMAGE_EDGE / Math.max(w, h));
    w = Math.round(w * r);
    h = Math.round(h * r);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  }

  const CANVAS_FONT = '"PingFang TC","Microsoft JhengHei","Noto Sans TC","Heiti TC",sans-serif';

  /** 逐字斷行（中文沒有空白，要一個字一個字量） */
  function wrapText(ctx, text, maxWidth) {
    const out = [];
    String(text || '').split('\n').forEach((para) => {
      let line = '';
      for (const ch of Array.from(para)) {
        if (ctx.measureText(line + ch).width > maxWidth && line) {
          out.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      out.push(line);
    });
    return out;
  }

  function twDate(iso) {
    const d = iso ? new Date(iso) : new Date();
    return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }

  /**
   * 合成給廠商的圖片：詢問單號、日期、詢問商品、店長文字、勾選的照片。
   * 不放店名、客人姓名與電話（規格 4.2）。
   */
  async function buildVendorImage(c, v) {
    const W = 1080, PAD = 48, GAP = 20;
    const inner = W - PAD * 2;
    const fids = Array.isArray(v['照片']) ? v['照片'] : [];
    const imgs = [];
    for (const fid of fids) imgs.push(await loadImageEl(await loadPhotoDataUrl(fid)));

    const measure = document.createElement('canvas').getContext('2d');
    measure.font = `bold 38px ${CANVAS_FONT}`;
    const productLines = c['詢問商品'] ? wrapText(measure, '商品：' + c['詢問商品'], inner) : [];
    measure.font = `34px ${CANVAS_FONT}`;
    const bodyLines = v['內容'] ? wrapText(measure, v['內容'], inner) : [];

    // 照片：1～2 張一欄，3 張以上兩欄
    const cols = imgs.length >= 3 ? 2 : 1;
    const cellW = cols === 2 ? (inner - GAP) / 2 : inner;
    const rows = [];
    for (let i = 0; i < imgs.length; i += cols) {
      const row = imgs.slice(i, i + cols).map((img) => {
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        return { img, w: cellW, h: cellW * (h / w) };
      });
      rows.push({ items: row, h: Math.max.apply(null, row.map((x) => x.h)) });
    }

    let H = PAD + 52 + 44;                          // 單號、日期
    if (productLines.length) H += 24 + productLines.length * 52;
    if (bodyLines.length) H += 24 + bodyLines.length * 48;
    if (rows.length) H += 32 + rows.reduce((s, r) => s + r.h, 0) + GAP * (rows.length - 1);
    H += PAD;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = Math.ceil(H);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, canvas.height);
    ctx.textBaseline = 'top';

    let y = PAD;
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 44px ${CANVAS_FONT}`;
    ctx.fillText('詢問單號 ' + c['單號'], PAD, y);
    y += 52;
    ctx.fillStyle = '#64748b';
    ctx.font = `30px ${CANVAS_FONT}`;
    ctx.fillText(twDate(v['時間']), PAD, y);
    y += 44;

    if (productLines.length) {
      y += 24;
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 38px ${CANVAS_FONT}`;
      productLines.forEach((ln) => { ctx.fillText(ln, PAD, y); y += 52; });
    }
    if (bodyLines.length) {
      y += 24;
      ctx.fillStyle = '#1e293b';
      ctx.font = `34px ${CANVAS_FONT}`;
      bodyLines.forEach((ln) => { ctx.fillText(ln, PAD, y); y += 48; });
    }
    if (rows.length) {
      y += 32;
      rows.forEach((r, ri) => {
        r.items.forEach((it, ci) => {
          ctx.drawImage(it.img, PAD + ci * (cellW + GAP), y, it.w, it.h);
        });
        y += r.h + (ri < rows.length - 1 ? GAP : 0);
      });
    }
    return canvas;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  }

  /**
   * 圖片準備好之後的視窗：預覽＋「分享給廠商」＋「下載」。
   * 分享一定要在使用者按下按鈕的當下呼叫，所以不能在產生圖片後自動分享。
   */
  function openFilesReadyModal(files, title, previewUrl) {
    const canShare = Boolean(navigator.canShare && navigator.share && navigator.canShare({ files }));
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      ${previewUrl ? `<div class="share-preview"><img src="${previewUrl}" alt="預覽" /></div>` : ''}
      <p class="form-hint">${files.length} 個檔案：${files.map((f) => escapeHtml(f.name)).join('、')}</p>
      ${canShare ? '<p class="form-hint">按「分享給廠商」可以直接選 Line 傳送，或選「儲存影像」存到相簿。</p>' : ''}
      <div class="modal-footer">
        <button type="button" id="files-dl" class="btn ${canShare ? 'btn-outline' : 'btn-primary'}">下載</button>
        ${canShare ? '<button type="button" id="files-share" class="btn btn-primary">分享給廠商</button>' : ''}
      </div>
    `, (box) => {
      box.querySelector('#files-dl').addEventListener('click', () => downloadFiles(files));
      const sb = box.querySelector('#files-share');
      if (sb) sb.addEventListener('click', () => {
        navigator.share({ files }).catch((e) => {
          if (e && e.name !== 'AbortError') showToast('這台裝置無法分享，請改按「下載」', 'error');
        });
      });
    });
  }

  async function downloadFiles(files) {
    for (const f of files) {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  function ymdCompact(iso) {
    return twDate(iso).replace(/\D/g, '');
  }

  function bindVendorButtons(container, data) {
    const c = data.case;
    const vendor = Array.isArray(data.vendor) ? data.vendor : [];
    container.querySelectorAll('[data-vendor-img]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = vendor[Number(btn.getAttribute('data-vendor-img'))];
        if (!v) return;
        withButtonLock(btn, async () => {
          try {
            const canvas = await buildVendorImage(c, v);
            const blob = await canvasToBlob(canvas);
            const file = new File([blob], `${c['單號']}_給廠商_${ymdCompact(v['時間'])}.jpg`, { type: 'image/jpeg' });
            openFilesReadyModal([file], '給廠商的圖片', URL.createObjectURL(blob));
          } catch (e) {
            showToast(e.message || '圖片產生失敗', 'error');
          }
        }, '產生圖片中…');
      });
    });
    container.querySelectorAll('[data-vendor-share]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = vendor[Number(btn.getAttribute('data-vendor-share'))];
        if (!v) return;
        openShareModal({ title: '分享給廠商', text: buildVendorText(c, v), photoIds: v['照片'] || [], filePrefix: c['單號'] + '_給廠商' });
      });
    });
    container.querySelectorAll('[data-vendor-dl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = vendor[Number(btn.getAttribute('data-vendor-dl'))];
        if (!v || !(v['照片'] || []).length) return;
        withButtonLock(btn, async () => {
          try {
            const files = [];
            let i = 0;
            for (const fid of v['照片']) {
              i += 1;
              const blob = await (await fetch(await loadPhotoDataUrl(fid))).blob();
              const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
              files.push(new File([blob], `${c['單號']}_照片${i}.${ext}`, { type: blob.type || 'image/jpeg' }));
            }
            openFilesReadyModal(files, `照片（${files.length} 張）`, '');
          } catch (e) {
            showToast(e.message || '照片下載失敗', 'error');
          }
        }, '準備照片中…');
      });
    });
  }

  // ===== 分享到 LINE（規格 4.0b） =====
  // LINE 不開放指定傳送對象：分享後停在 LINE「選擇對象」畫面，由店員選人；
  // 傳給客人時顯示客人 LINE 名稱並可複製，方便在 LINE 搜尋欄貼上。

  function lineShareUrl(text) {
    return 'https://line.me/R/share?text=' + encodeURIComponent(text);
  }

  function caseStoreName(c) {
    if (isManager()) return storeNameOf(c['店別']);
    return (state.user && state.user.storeName) || storeNameOf(c['店別']) || '';
  }

  /** 客人查詢網址（規格 4.3）：查詢頁對外開放，或測試單才給 */
  function trackUrl(c) {
    const base = String(state.options['查詢頁網址'] || '').trim();
    if (!base || !c || !c['單號']) return '';
    if (!state.options['查詢頁對外開放'] && !c['是否測試單']) return '';
    return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'id=' + encodeURIComponent(c['單號']);
  }

  function buildConfirmText(c) {
    const shop = state.options['店家名稱'] || '真田騎士用品';
    const ending = state.options['確認訊息結尾'] || '我們會盡快為您確認，有結果會立即通知您，謝謝！';
    const store = caseStoreName(c);
    const lines = [
      `${c['客人姓名'] || ''} 您好，這裡是${shop}${store ? ' ' + store + '店' : ''}。`,
      '我們已收到您的詢問：',
      `單號：${c['單號']}`
    ];
    if (c['詢問商品']) lines.push(`商品：${c['詢問商品']}`);
    if (c['詢問內容']) lines.push(`內容：${c['詢問內容']}`);
    const url = trackUrl(c);
    if (url) lines.push('', '隨時查詢處理進度（輸入您留的手機號碼）：', url, '');
    lines.push(ending);
    return lines.join('\n');
  }

  function buildReplyText(c) {
    const opts = Array.isArray(c['本輪選項']) ? c['本輪選項'] : [];
    let text = c['最新給客人的訊息'] || '';
    if (opts.length) text += '\n\n請回覆您的選擇：\n' + opts.map((o, i) => `${i + 1}. ${o}`).join('\n');
    const url = trackUrl(c);
    return text + `\n\n（單號：${c['單號']}）` + (url ? `\n查詢進度：${url}` : '');
  }

  function buildVendorText(c, v) {
    const lines = [`詢問單號 ${c['單號']}`];
    if (c['詢問商品']) lines.push(`商品：${c['詢問商品']}`);
    if (v['內容']) lines.push('', v['內容']);
    return lines.join('\n');
  }

  /** 店長本輪答覆時附的照片 */
  function replyPhotoIds(data) {
    const c = data.case;
    const round = Number(c['目前第幾輪'] || 1);
    const ans = (data.history || []).filter((h) => h['動作'] === '答覆' && Number(h['第幾輪']) === round).pop();
    return ans ? (ans['附加照片'] || []).slice() : [];
  }

  async function filesFromPhotoIds(ids, prefix) {
    const files = [];
    let i = 0;
    for (const fid of ids) {
      i += 1;
      const blob = await (await fetch(await loadPhotoDataUrl(fid))).blob();
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      files.push(new File([blob], `${prefix}_${i}.${ext}`, { type: blob.type || 'image/jpeg' }));
    }
    return files;
  }

  /**
   * 共用分享視窗。opts：{ title, text, photoIds, filePrefix, lineName, showLineName, recordContact:{c} }
   * - 文字可先修改
   * - 「分享到 LINE」一定要在按下的當下呼叫分享，所以照片先在背景準備好
   */
  function openShareModal(opts) {
    const photoIds = opts.photoIds || [];
    let files = photoIds.length ? null : [];
    const canShareApi = Boolean(navigator.share);
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(opts.title)}</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      ${opts.showLineName ? (opts.lineName ? `
        <div class="share-line-name">
          <span>客人 LINE：<strong>${escapeHtml(opts.lineName)}</strong></span>
          <button type="button" id="share-copy-name" class="btn btn-soft btn-sm">複製名稱</button>
        </div>
        <p class="form-hint" style="margin-top:0;">先按「複製名稱」，到 LINE 選擇對象畫面的搜尋欄長按「貼上」，確認是這位客人再送出。</p>`
        : '<p class="form-hint" style="margin-top:0;">這張單沒有填客人的 LINE 名稱，請在 LINE 選擇對象時自行搜尋。</p>') : ''}
      <div class="form-group">
        <label class="form-label" for="share-text">要傳的文字（可以先修改）</label>
        <textarea id="share-text" class="form-control" rows="8">${escapeHtml(opts.text)}</textarea>
      </div>
      ${photoIds.length ? `
        <div class="form-group">
          <label class="form-label">一起傳的照片（${photoIds.length} 張）</label>
          <div class="photo-grid">${photoIds.map((fid) => `<div class="photo-thumb-card"><div class="pick-img" data-share-img="${escapeHtml(fid)}"><span>載入中…</span></div></div>`).join('')}</div>
        </div>` : ''}
      ${photoIds.length ? '<p class="form-hint">有些手機的 LINE 收照片時會丟掉文字；如果對方只收到照片，再按「只傳文字到 LINE」補上。</p>' : ''}
      <div id="share-after" class="share-after hidden">
        <span>已分享。要記錄為「Line 已傳送」嗎？</span>
        <div class="draft-btns">
          <button type="button" id="share-record" class="btn btn-success btn-sm">記錄</button>
          <button type="button" id="share-norecord" class="btn btn-outline btn-sm">不用</button>
        </div>
      </div>
      <div id="share-error" class="form-error hidden"></div>
      <div class="modal-footer share-footer">
        <button type="button" id="share-copy" class="btn btn-outline">複製文字</button>
        <button type="button" id="share-line-text" class="btn btn-soft">只傳文字到 LINE</button>
        ${canShareApi ? `<button type="button" id="share-native" class="btn btn-primary" ${photoIds.length ? 'disabled' : ''}>${photoIds.length ? '照片準備中…' : '分享到 LINE'}</button>` : ''}
      </div>
    `, (box) => {
      const textEl = box.querySelector('#share-text');
      const errEl = box.querySelector('#share-error');
      const nativeBtn = box.querySelector('#share-native');
      const after = box.querySelector('#share-after');
      const showAfter = () => { if (opts.recordContact) after.classList.remove('hidden'); };

      // 照片：縮圖＋背景準備好檔案
      if (photoIds.length) {
        photoIds.forEach(async (fid) => {
          const slot = box.querySelector(`[data-share-img="${fid}"]`);
          try {
            slot.innerHTML = `<img src="${await loadPhotoDataUrl(fid)}" alt="照片" />`;
          } catch (e) {
            slot.innerHTML = '<span>載入失敗</span>';
          }
        });
        filesFromPhotoIds(photoIds, opts.filePrefix || 'photo').then((f) => {
          files = f;
          if (nativeBtn && document.body.contains(nativeBtn)) {
            nativeBtn.disabled = false;
            nativeBtn.textContent = '分享到 LINE';
          }
        }).catch(() => {
          files = [];
          if (nativeBtn) { nativeBtn.disabled = false; nativeBtn.textContent = '分享到 LINE（不含照片）'; }
        });
      }

      const nameBtn = box.querySelector('#share-copy-name');
      if (nameBtn) nameBtn.addEventListener('click', async () => {
        if (await copyText(opts.lineName)) { nameBtn.textContent = '已複製'; showToast('已複製客人 LINE 名稱', 'success'); }
      });
      box.querySelector('#share-copy').addEventListener('click', async () => {
        if (await copyText(textEl.value)) showToast('已複製文字', 'success');
        else showToast('複製失敗，請手動選取複製', 'error');
      });
      box.querySelector('#share-line-text').addEventListener('click', () => {
        window.open(lineShareUrl(textEl.value), '_blank');
        showAfter();
      });
      if (nativeBtn) nativeBtn.addEventListener('click', () => {
        errEl.classList.add('hidden');
        const payload = { text: textEl.value };
        if (files && files.length) {
          if (navigator.canShare && !navigator.canShare({ files })) {
            errEl.textContent = '這台裝置不能分享照片，請改按「只傳文字到 LINE」，照片另外傳。';
            errEl.classList.remove('hidden');
            return;
          }
          payload.files = files;
        }
        navigator.share(payload).then(showAfter).catch((e) => {
          if (e && e.name === 'AbortError') return;
          errEl.textContent = '這台裝置無法分享，請改按「只傳文字到 LINE」或「複製文字」。';
          errEl.classList.remove('hidden');
        });
      });

      // 分享給客人後，一鍵記錄聯絡
      box.querySelector('#share-norecord').addEventListener('click', () => after.classList.add('hidden'));
      box.querySelector('#share-record').addEventListener('click', (e) => {
        const c = opts.recordContact && opts.recordContact.c;
        if (!c) return;
        withButtonLock(e.currentTarget, async () => {
          const res = await api({ action: 'act', id: c['單號'], '動作': '記錄聯絡', '資料': { '管道': 'Line', '結果': '已傳送', '備註': '用系統分享傳給客人' } });
          if (!res.ok) {
            if (!res.handled) { errEl.textContent = res.message; errEl.classList.remove('hidden'); }
            return;
          }
          closeModal();
          showToast('已記錄：Line 已傳送', 'success');
          await navigateToCase(c['單號']);
        }, '記錄中…');
      });
    });
  }

  // ===== 店長／老闆後台（規格 4.2） =====

  const MANAGER_GROUP_ORDER = ['待店長處理', '待詢問廠商', '等廠商回覆'];

  function isManager() {
    return (state.perms || []).includes('看三店案件');
  }

  /** 有門市操作權限就能建檔；沒綁門市的裝置要在新增畫面選門市（2026-12-03） */
  function canCreateCase() {
    return (state.perms || []).includes('門市操作');
  }

  function storeNameOf(code) {
    const s = (state.stores || []).find((x) => x.code === code);
    return s ? s.name : code;
  }

  function filterByStore(list) {
    const f = state.managerStoreFilter;
    return f ? list.filter((x) => x['店別'] === f) : list;
  }

  function renderGroupedCases(list, order) {
    const groups = new Map();
    order.forEach((st) => groups.set(st, []));
    list.forEach((item) => {
      const st = item['目前狀態'] || '其他';
      if (!groups.has(st)) groups.set(st, []);
      groups.get(st).push(item);
    });
    let html = '';
    groups.forEach((items, statusName) => {
      if (items.length === 0) return;
      const gOverdue = items.filter((x) => x['逾時']).length;
      html += `
        <section class="todo-group">
          <h2 class="todo-group-header">
            <span class="badge ${statusBadgeClass(statusName)}" style="font-size:15px; padding:5px 12px;">${escapeHtml(statusName)}</span>
            <span>${items.length} 件</span>
            ${gOverdue > 0 ? `<span class="badge badge-overdue">逾時 ${gOverdue}</span>` : ''}
          </h2>
          <div class="todo-grid">${items.map(renderCaseSummaryCard).join('')}</div>
        </section>`;
    });
    return html;
  }

  function renderManagerHome() {
    const tab = state.managerTab || 'todo';
    const todos = filterByStore(state.todos || []);
    const hints = filterByStore(state.hints || []);
    const board = state.board ? filterByStore(state.board) : null;
    const storeTodos = state.storeTodos ? filterByStore(state.storeTodos) : null;
    const overdueStore = storeTodos ? storeTodos.filter((t) => t['逾時']).length : 0;
    const overdueTodo = todos.filter((t) => t['逾時']).length;
    const overdueBoard = board ? board.filter((t) => t['逾時']).length : 0;

    let body = '';
    if (tab === 'todo') {
      body = renderGroupedCases(todos, MANAGER_GROUP_ORDER) || `
        <div class="card empty-state">
          <div style="font-size:36px; margin-bottom:8px;">✓</div>
          <div style="font-size:18px; font-weight:800; color:var(--text);">目前沒有要店長處理的詢問單</div>
        </div>`;
    } else if (tab === 'hints') {
      body = hints.length
        ? `<p class="form-hint" style="margin:0 0 12px;">客人已在查詢頁挑了選項，門市會接著聯絡；這裡只是讓店長知道。</p>
           <div class="todo-grid">${hints.map(renderCaseSummaryCard).join('')}</div>`
        : `<div class="card empty-state"><p style="margin:0;">目前沒有客人回應</p></div>`;
    } else if (tab === 'store' && storeTodos) {
      body = renderGroupedCases(storeTodos, TODO_GROUP_ORDER) || `
        <div class="card empty-state"><p style="margin:0;">目前沒有門市待辦</p></div>`;
    } else if (tab === 'board' && board) {
      const overdueFirst = board.slice().sort((a, b) => (a['逾時'] === b['逾時'] ? 0 : a['逾時'] ? -1 : 1));
      body = board.length
        ? `<p class="form-hint" style="margin:0 0 12px;">所有還沒結案的詢問單，逾時的排在最前面（紅框）。</p>
           <div class="todo-grid">${overdueFirst.map(renderCaseSummaryCard).join('')}</div>`
        : `<div class="card empty-state"><p style="margin:0;">目前沒有運作中的詢問單</p></div>`;
    }

    const storeChips = [{ code: '', name: '全部' }].concat(state.stores || [])
      .map((s) => `<button type="button" class="chip ${state.managerStoreFilter === s.code ? 'is-active' : ''}" data-store-filter="${escapeHtml(s.code)}">${escapeHtml(s.name)}</button>`)
      .join('');

    elMain.innerHTML = `
      <div class="home-toolbar">
        ${canCreateCase() ? '<button type="button" id="btn-new-case" class="btn btn-outline btn-lg">＋ 新增詢問單</button>' : ''}
        <button type="button" id="btn-go-search" class="btn btn-outline btn-lg btn-grow">查詢案件</button>
        <button type="button" id="btn-refresh-home" class="btn btn-outline btn-lg">重新整理</button>
      </div>

      <div id="draft-list"></div>

      <div class="mgr-tabs" role="tablist">
        <button type="button" class="mgr-tab ${tab === 'todo' ? 'is-active' : ''}" data-mgr-tab="todo" role="tab">
          待處理 <span class="mgr-count">${todos.length}</span>${overdueTodo ? `<span class="badge badge-overdue">逾時 ${overdueTodo}</span>` : ''}
        </button>
        <button type="button" class="mgr-tab ${tab === 'hints' ? 'is-active' : ''}" data-mgr-tab="hints" role="tab">
          客人已回應 <span class="mgr-count">${hints.length}</span>
        </button>
        ${storeTodos ? `<button type="button" class="mgr-tab ${tab === 'store' ? 'is-active' : ''}" data-mgr-tab="store" role="tab">
          門市待辦 <span class="mgr-count">${storeTodos.length}</span>${overdueStore ? `<span class="badge badge-overdue">逾時 ${overdueStore}</span>` : ''}
        </button>` : ''}
        ${board ? `<button type="button" class="mgr-tab ${tab === 'board' ? 'is-active' : ''}" data-mgr-tab="board" role="tab">
          全部運作中 <span class="mgr-count">${board.length}</span>${overdueBoard ? `<span class="badge badge-overdue">逾時 ${overdueBoard}</span>` : ''}
        </button>` : ''}
      </div>

      <div class="chip-row" aria-label="依店別篩選">${storeChips}</div>

      ${body}
    `;

    const newBtn = document.getElementById('btn-new-case');
    if (newBtn) newBtn.addEventListener('click', renderNewCaseView);
    document.getElementById('btn-go-search').addEventListener('click', renderSearchView);
    renderDraftList();
    document.getElementById('btn-refresh-home').addEventListener('click', (e) => {
      withButtonLock(e.currentTarget, navigateToHome, '載入中…');
    });
    elMain.querySelectorAll('[data-mgr-tab]').forEach((b) => b.addEventListener('click', () => {
      state.managerTab = b.getAttribute('data-mgr-tab');
      renderManagerHome();
    }));
    elMain.querySelectorAll('[data-store-filter]').forEach((b) => b.addEventListener('click', () => {
      state.managerStoreFilter = b.getAttribute('data-store-filter');
      renderManagerHome();
    }));
    elMain.querySelectorAll('[data-open-case]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.backTarget = 'home';
        navigateToCase(btn.getAttribute('data-open-case'));
      });
    });
  }

  /** 修改前的版本（只有店長、老闆拿得到 修改紀錄） */
  function renderVersions(versions) {
    if (!Array.isArray(versions) || !versions.length) return '';
    const fieldHtml = (k, v) => {
      if (k === '照片') return Array.isArray(v) && v.length ? renderPhotoSlots(v, '舊照片') : '<div>照片：（無）</div>';
      if (Array.isArray(v)) return `<div><strong>${escapeHtml(k)}：</strong>${v.length ? escapeHtml(v.join('、')) : '（無）'}</div>`;
      return `<div><strong>${escapeHtml(k === '內部說明' ? '說明' : k)}：</strong><span style="white-space:pre-wrap;">${escapeHtml(v || '（空白）')}</span></div>`;
    };
    return `
      <details class="versions">
        <summary>看修改前的內容（${versions.length} 次）</summary>
        ${versions.slice().reverse().map((ver) => `
          <div class="version-item">
            <div class="version-head">${escapeHtml(formatTWTime(ver['時間']))} 由 ${escapeHtml(ver['人員代碼'] || '—')} 修改，修改前是：</div>
            ${Object.keys(ver['舊'] || {}).map((k) => fieldHtml(k, ver['舊'][k])).join('')}
          </div>`).join('')}
      </details>`;
  }

  const VENDOR_TYPE_ACTION = { '待問': '待問廠商', '已問': '已問廠商', '回覆': '記錄廠商回覆' };
  const HISTORY_EDIT_LABEL = { '答覆': '答覆', '退回補件': '退回補件', '補件完成': '補件說明', '轉回店長': '追問內容' };

  function bindEditButtons(container, data) {
    const c = data.case;
    const history = Array.isArray(data.history) ? data.history : [];
    const vendor = Array.isArray(data.vendor) ? data.vendor : [];
    container.querySelectorAll('[data-edit-hist]').forEach((b) => b.addEventListener('click', () => {
      const n = Number(b.getAttribute('data-edit-hist'));
      const h = history[n];
      if (!h) return;
      openManagerActionModal(c, h['動作'], {
        '目標': '處理紀錄', '序號': n, label: HISTORY_EDIT_LABEL[h['動作']] || h['動作'],
        prefill: { '內部說明': h['內部說明'], '給客人的訊息': h['給客人的訊息'], '選項': h['提供給客人的選項'] || [] }
      });
    }));
    container.querySelectorAll('[data-edit-vendor]').forEach((b) => b.addEventListener('click', () => {
      const n = Number(b.getAttribute('data-edit-vendor'));
      const v = vendor[n];
      if (!v) return;
      openManagerActionModal(c, VENDOR_TYPE_ACTION[v['類型']] || '記錄廠商回覆', {
        '目標': '廠商紀錄', '序號': n, label: '廠商紀錄（' + v['類型'] + '）',
        prefill: { '廠商': v['廠商'], '內容': v['內容'] }, photos: v['照片'] || []
      });
    }));
    const mp = container.querySelector('#btn-manage-photos');
    if (mp) mp.addEventListener('click', () => openPhotoManageModal(c));
  }

  /** 門市補加、移除案件照片（規格 3.2.1）：移除只是不顯示，可以全部移除 */
  function openPhotoManageModal(c) {
    nextDraftDesc = { type: 'photos', caseId: c['單號'], title: '補加／移除照片' };
    const current = Array.isArray(c['照片']) ? c['照片'].slice() : [];
    const removing = new Set();
    const picked = [];
    const maxAdd = Number(state.options['照片上限']) || 3;
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">補加／移除照片（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      <div class="form-group">
        <label class="form-label">目前的照片（勾選要移除的）</label>
        <div class="photo-grid pick-grid">
          ${current.map((fid, i) => `
            <div class="photo-thumb-card pick-card" data-rm-card="${escapeHtml(fid)}">
              <div class="pick-img" data-rm-img="${escapeHtml(fid)}"><span>載入中…</span></div>
              <div class="photo-thumb-footer">
                <label class="pick-check"><input type="checkbox" data-rm="${escapeHtml(fid)}" /> 移除照片 ${i + 1}</label>
              </div>
            </div>`).join('')}
        </div>
        <p class="form-hint">移除的照片不會刪掉，店長、老闆還看得到。</p>
      </div>
      <div class="form-group">
        <label class="form-label">補加照片（最多 ${maxAdd} 張，可畫線、框選）</label>
        <div class="photo-actions">
          <button type="button" id="mf-camera-btn" class="btn btn-soft btn-sm">拍照</button>
          <button type="button" id="mf-gallery-btn" class="btn btn-outline btn-sm">從相簿選擇</button>
        </div>
        <input id="mf-camera-input" type="file" accept="image/*" capture="environment" class="hidden" />
        <input id="mf-gallery-input" type="file" accept="image/*" multiple class="hidden" />
        <div id="mf-photo-grid" class="photo-grid"></div>
      </div>
      <div id="mf-error" class="form-error hidden"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="mf-submit" class="btn btn-primary">儲存</button>
      </div>
    `, (box) => {
      const errEl = box.querySelector('#mf-error');
      const submitBtn = box.querySelector('#mf-submit');
      bindPhotoPicker(box, picked, errEl, () => maxAdd - picked.length);
      current.forEach(async (fid) => {
        const slot = box.querySelector(`[data-rm-img="${fid}"]`);
        try {
          const url = await loadPhotoDataUrl(fid);
          slot.innerHTML = `<img src="${url}" alt="照片" />`;
          slot.querySelector('img').addEventListener('click', () => openLightbox(url));
        } catch (e) {
          slot.innerHTML = '<span>載入失敗</span>';
        }
      });
      box.querySelectorAll('[data-rm]').forEach((cb) => cb.addEventListener('change', () => {
        const fid = cb.getAttribute('data-rm');
        if (cb.checked) removing.add(fid); else removing.delete(fid);
        box.querySelector(`[data-rm-card="${fid}"]`).classList.toggle('is-removing', cb.checked);
      }));
      submitBtn.addEventListener('click', () => {
        errEl.classList.add('hidden');
        if (!removing.size && !picked.length) {
          errEl.textContent = '沒有任何修改';
          errEl.classList.remove('hidden');
          return;
        }
        withButtonLock(submitBtn, async () => {
          const ids = picked.length ? await uploadPicked(picked, submitBtn, errEl) : [];
          if (!ids) return;
          submitBtn.textContent = '儲存中…';
          const res = await api({ action: 'edit', id: c['單號'], '目標': '照片', '序號': 0,
            '資料': { '加': ids, '移除': Array.from(removing) } });
          if (!res.ok) {
            if (!res.handled) { errEl.textContent = res.message; errEl.classList.remove('hidden'); }
            return;
          }
          finishModalDraft();
          closeModal();
          showToast('照片已更新', 'success');
          await navigateToCase(c['單號']);
        }, '儲存中…');
      });
    });
  }

  /** 廠商紀錄（只有店長／老闆拿得到） */
  function renderVendorHtml(vendor, editable) {
    if (!Array.isArray(vendor)) return '';
    const canEdit = (editable && editable.vendor) || [];
    const items = vendor.length
      ? vendor.map((v, vi) => `
          <div class="vendor-item">
            <div class="vendor-head">
              <span class="badge badge-status-default">第 ${escapeHtml(v['第幾輪'] || 1)} 輪・${escapeHtml(v['類型'])}</span>
              ${v['廠商'] ? `<strong>${escapeHtml(v['廠商'])}</strong>` : ''}
              <span class="vendor-time">${escapeHtml(v['人員代碼'] || '')}・${escapeHtml(formatTWTime(v['時間']))}</span>
              ${v['已修改'] ? '<span class="badge badge-edited">已修改</span>' : ''}
              ${canEdit.includes(vi) ? `<button type="button" class="btn btn-outline btn-sm edit-btn" data-edit-vendor="${vi}">修改</button>` : ''}
            </div>
            ${v['內容'] ? `<div class="vendor-body">${escapeHtml(v['內容'])}</div>` : ''}
            ${renderPhotoSlots(v['照片'] || [], '廠商照片')}
            ${v['類型'] === '待問' || v['類型'] === '已問' || (v['照片'] || []).length ? `
              <div class="vendor-actions">
                ${v['類型'] === '待問' || v['類型'] === '已問'
                  ? `<button type="button" class="btn btn-primary btn-sm" data-vendor-share="${vi}">分享給廠商（LINE）</button>
                     <button type="button" class="btn btn-outline btn-sm" data-vendor-img="${vi}">下載給廠商的圖片</button>` : ''}
                ${(v['照片'] || []).length
                  ? `<button type="button" class="btn btn-outline btn-sm" data-vendor-dl="${vi}">下載照片（${v['照片'].length}）</button>` : ''}
              </div>` : ''}
            ${renderVersions(v['修改紀錄'])}
          </div>`).join('')
      : '<p style="color:var(--text-soft); margin:0;">還沒有廠商紀錄</p>';
    return `
      <div class="card vendor-box">
        <h2 class="card-title">廠商紀錄（${vendor.length}）<span class="vendor-private">門市看不到</span></h2>
        ${items}
      </div>`;
  }

  // 店長動作的輸入欄設定。tpl＝常用回覆類別（規格 4.2.3）
  const MANAGER_ACTION_FORMS = {
    '待問廠商': {
      vendorPick: true,
      fields: [
        { key: '廠商', label: '預計詢問的廠商', type: 'text', placeholder: '例：Arai 總代理（選填）' },
        { key: '內容', label: '備註', type: 'textarea', tpl: '對廠商', placeholder: '要問什麼（選填）' }
      ]
    },
    '已問廠商': {
      vendorPick: true,
      prefillFromAsk: true,
      fields: [
        { key: '廠商', label: '詢問的廠商', type: 'text', required: true, placeholder: '例：Arai 總代理' },
        { key: '內容', label: '聯絡內容', type: 'textarea', required: true, tpl: '對廠商', placeholder: '問了什麼' }
      ]
    },
    '記錄廠商回覆': {
      photos: true,
      vendorLimit: true,
      fields: [
        { key: '廠商', label: '廠商', type: 'text', placeholder: '哪一家回覆（選填）' },
        { key: '內容', label: '廠商回覆內容', type: 'textarea', required: true, placeholder: '廠商怎麼說' }
      ]
    },
    '退回補件': {
      photos: true,
      fields: [
        { key: '內部說明', label: '缺什麼（給門市）', type: 'textarea', required: true, tpl: '對門市（退回補件）', placeholder: '例：請補拍帽子內標尺寸' }
      ]
    },
    '答覆': {
      photos: true,
      fields: [
        { key: '內部說明', label: '給門市的說明', type: 'textarea', required: true, tpl: '對門市（答覆）', placeholder: '門市要知道的事（客人看不到）' },
        { key: '給客人的訊息', label: '給客人的訊息', type: 'textarea', required: true, tpl: '對客人', rows: 5,
          hint: '用店家對客人的口吻寫，門市會直接複製傳給客人', placeholder: '您好，…' },
        { key: '選項', label: '提供給客人的選項（選填，一行一個）', type: 'lines', placeholder: '例：\n黑色（現貨）\n白色（需等 2 週）' }
      ]
    },
    '作廢': {
      danger: true,
      fields: [
        { key: '內部說明', label: '作廢原因', type: 'textarea', required: true, placeholder: '例：重複建檔' }
      ]
    }
  };

  function templatesOf(category) {
    return (state.templates || [])
      .filter((t) => t['類別'] === category)
      .sort((a, b) => (b['使用次數'] || 0) - (a['使用次數'] || 0));
  }

  function renderFormField(f, idx) {
    const id = `mf-${idx}`;
    const tplBtn = f.tpl
      ? `<button type="button" class="btn btn-soft btn-sm" data-tpl-toggle="${idx}">常用</button>`
      : '';
    const input = f.type === 'text'
      ? `<input id="${id}" class="form-control" type="text" placeholder="${escapeHtml(f.placeholder || '')}" />`
      : `<textarea id="${id}" class="form-control" rows="${f.rows || (f.type === 'lines' ? 3 : 4)}" placeholder="${escapeHtml(f.placeholder || '')}"></textarea>`;
    const saveBox = f.tpl
      ? `<label class="tpl-save"><input type="checkbox" data-tpl-save="${idx}" /> 存為常用回覆</label>
         <input type="text" class="form-control tpl-title hidden" data-tpl-title="${idx}" placeholder="幫這則常用回覆取個短標題" />`
      : '';
    return `
      <div class="form-group">
        <div class="form-label-row">
          <label class="form-label" for="${id}">${escapeHtml(f.label)}${f.required ? '<span class="req">*</span>' : ''}</label>
          ${tplBtn}
        </div>
        <div class="tpl-menu hidden" data-tpl-menu="${idx}"></div>
        ${input}
        ${f.hint ? `<p class="form-hint">${escapeHtml(f.hint)}</p>` : ''}
        ${saveBox}
      </div>`;
  }

  /** 照片挑選（含編輯）＋上傳，給店長動作用 */
  function bindPhotoPicker(box, picked, errEl, roomFn) {
    const maxPhotos = Number(state.options['照片上限']) || 3;
    const room = roomFn || (() => maxPhotos - picked.length);
    const camInput = box.querySelector('#mf-camera-input');
    const galInput = box.querySelector('#mf-gallery-input');
    const gridEl = box.querySelector('#mf-photo-grid');
    function renderPicked() {
      gridEl.innerHTML = picked.map((p, i) => `
        <div class="photo-thumb-card">
          <img src="${p.dataUrl}" alt="附加照片 ${i + 1}" />
          <div class="photo-thumb-footer">
            <span>${formatBytes(p.bytes)}</span>
            <button type="button" class="photo-del-btn" data-del-i="${i}">刪除</button>
          </div>
        </div>`).join('');
      gridEl.querySelectorAll('[data-del-i]').forEach((b) => b.addEventListener('click', () => {
        picked.splice(Number(b.getAttribute('data-del-i')), 1);
        renderPicked();
      }));
    }
    async function addFiles(files) {
      errEl.classList.add('hidden');
      for (const f of Array.from(files || [])) {
        if (room() <= 0) {
          showToast('照片已達上限', 'error');
          break;
        }
        try {
          const comp = await compressImageFile(f);
          if (!comp) continue;
          picked.push(comp);
          renderPicked();
        } catch (err) {
          errEl.textContent = err.message || '圖片壓縮失敗';
          errEl.classList.remove('hidden');
        }
      }
    }
    box.querySelector('#mf-camera-btn').addEventListener('click', () => { camInput.value = ''; camInput.click(); });
    box.querySelector('#mf-gallery-btn').addEventListener('click', () => { galInput.value = ''; galInput.click(); });
    camInput.addEventListener('change', (e) => addFiles(e.target.files));
    galInput.addEventListener('change', (e) => addFiles(e.target.files));
    box._draftPhotos = { get: () => picked, set: (arr) => { picked.splice(0, picked.length, ...arr); renderPicked(); } };
    return { render: renderPicked };
  }

  async function uploadPicked(picked, btn, errEl) {
    const ids = [];
    for (let i = 0; i < picked.length; i++) {
      const p = picked[i];
      if (p.fileId) { ids.push(p.fileId); continue; }
      btn.textContent = `上傳照片 ${i + 1}/${picked.length}…`;
      const up = await api({ action: 'upload', mimeType: p.mimeType, data: p.base64 });
      if (!up.ok) {
        if (!up.handled) { errEl.textContent = up.message; errEl.classList.remove('hidden'); }
        return null;
      }
      p.fileId = up.fileId;
      state.photoCache[up.fileId] = p.dataUrl;
      ids.push(up.fileId);
    }
    return ids;
  }

  // 只在修改時用到的表單（門市的補件說明、追問內容）
  const EDIT_ONLY_FORMS = {
    '補件完成': { fields: [{ key: '內部說明', label: '補件說明', type: 'textarea', required: true }] },
    '轉回店長': { fields: [{ key: '內部說明', label: '客人追問內容', type: 'textarea', required: true }] }
  };

  /**
   * 店長動作視窗。edit 有值時是「修改」：{ 目標, 序號, prefill:{欄位:值}, photos:[已選照片], label }
   */
  function openManagerActionModal(c, actionName, edit) {
    const base = MANAGER_ACTION_FORMS[actionName] || (edit && EDIT_ONLY_FORMS[actionName]);
    if (!base) return;
    const form = Object.assign({}, base);
    if (edit) {
      form.prefillFromAsk = false;
      form.danger = false;
      if (edit['目標'] === '廠商紀錄') {
        form.vendorPick = true;
        form.vendorLimit = true;
        form.photos = false;
      } else {
        form.vendorPick = false;
        form.photos = false;
      }
    }
    const picked = [];
    const isVendorForm = Boolean(form.vendorPick || form.vendorLimit);
    const maxPhotos = isVendorForm
      ? Number(state.options['廠商照片上限']) || 8
      : Number(state.options['照片上限']) || 3;
    const hasPhotoInput = Boolean(form.photos || form.vendorPick);

    // 廠商照片：這張單所有照片（案件照片＋之前廠商紀錄的照片）供勾選
    const detail = state.currentCaseData || {};
    const vendorRecs = Array.isArray(detail.vendor) ? detail.vendor : [];
    const candidates = [];
    if (form.vendorPick) {
      (c['照片'] || []).concat(...vendorRecs.map((v) => v['照片'] || []), (edit && edit.photos) || []).forEach((fid) => {
        if (fid && !candidates.includes(fid)) candidates.push(fid);
      });
    }
    // 已問廠商：帶入同一輪最近一次「待問」的文字與照片
    const lastAsk = form.prefillFromAsk
      ? vendorRecs.filter((v) => v['類型'] === '待問' && Number(v['第幾輪']) === Number(c['目前第幾輪'] || 1)).pop()
      : null;
    const initial = edit ? edit.photos || [] : lastAsk ? lastAsk['照片'] || [] : [];
    const selected = new Set(initial.filter((f) => candidates.includes(f)));
    const title = edit ? '修改' + (edit.label || actionName) : actionName;
    nextDraftDesc = { type: 'mgr', caseId: c['單號'], action: actionName, edit: edit || null, title };

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      ${edit ? '<p class="form-hint" style="margin-top:0;">修改後原本的內容會保留在紀錄裡（店長、老闆看得到）。</p>' : ''}
      ${form.fields.map(renderFormField).join('')}
      ${form.vendorPick && candidates.length ? `
        <div class="form-group">
          <label class="form-label">這張單的照片（勾選要給廠商的；按「編輯」可畫線、框選，另存成新照片）</label>
          <div id="mf-pick-grid" class="photo-grid pick-grid">
            ${candidates.map((fid, i) => `
              <div class="photo-thumb-card pick-card ${selected.has(fid) ? 'is-picked' : ''}" data-pick-card="${escapeHtml(fid)}">
                <div class="pick-img" data-pick-img="${escapeHtml(fid)}"><span>載入中…</span></div>
                <div class="photo-thumb-footer">
                  <label class="pick-check"><input type="checkbox" data-pick="${escapeHtml(fid)}" ${selected.has(fid) ? 'checked' : ''} /> 照片 ${i + 1}</label>
                  <button type="button" class="photo-del-btn pick-edit" data-pick-edit="${escapeHtml(fid)}">編輯</button>
                </div>
              </div>`).join('')}
          </div>
          ${lastAsk ? '<p class="form-hint">已帶入「待問廠商」時勾選的照片和文字，可以再改。</p>' : ''}
        </div>` : ''}
      ${hasPhotoInput ? `
        <div class="form-group">
          <label class="form-label">${form.vendorPick ? '加新照片' : '附加照片'}（選填，${isVendorForm ? '連同勾選的' : ''}最多 ${maxPhotos} 張，可畫線、框選）</label>
          <div class="photo-actions">
            <button type="button" id="mf-camera-btn" class="btn btn-soft btn-sm">拍照</button>
            <button type="button" id="mf-gallery-btn" class="btn btn-outline btn-sm">從相簿選擇</button>
          </div>
          <input id="mf-camera-input" type="file" accept="image/*" capture="environment" class="hidden" />
          <input id="mf-gallery-input" type="file" accept="image/*" multiple class="hidden" />
          <div id="mf-photo-grid" class="photo-grid"></div>
        </div>` : ''}
      ${form.danger ? '<div class="form-error" style="margin-top:0;">作廢後這張單會直接結案，不能重開。</div>' : ''}
      <div id="mf-error" class="form-error hidden"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="mf-submit" class="btn ${form.danger ? 'btn-danger' : 'btn-primary'}">${edit ? '儲存修改' : '確認' + escapeHtml(actionName)}</button>
      </div>
    `, (box) => {
      const errEl = box.querySelector('#mf-error');
      const submitBtn = box.querySelector('#mf-submit');
      const room = () => maxPhotos - picked.length - selected.size;
      const picker = hasPhotoInput ? bindPhotoPicker(box, picked, errEl, room) : null;

      // 修改：帶入目前的內容
      if (edit && edit.prefill) {
        form.fields.forEach((f, idx) => {
          const v = edit.prefill[f.key];
          if (v === undefined || v === null) return;
          box.querySelector(`#mf-${idx}`).value = Array.isArray(v) ? v.join('\n') : String(v);
        });
      }
      // 已問廠商：帶入待問的文字
      if (lastAsk) {
        form.fields.forEach((f, idx) => {
          if (lastAsk[f.key]) box.querySelector(`#mf-${idx}`).value = lastAsk[f.key];
        });
      }

      // 勾選舊照片：縮圖、勾選、編輯另存
      if (form.vendorPick) {
        candidates.forEach(async (fid) => {
          const slot = box.querySelector(`[data-pick-img="${fid}"]`);
          if (!slot) return;
          try {
            const url = await loadPhotoDataUrl(fid);
            slot.innerHTML = `<img src="${url}" alt="照片" />`;
            slot.querySelector('img').addEventListener('click', () => openLightbox(url));
          } catch (e) {
            slot.innerHTML = '<span>載入失敗</span>';
          }
        });
        box.querySelectorAll('[data-pick]').forEach((cb) => cb.addEventListener('change', () => {
          const fid = cb.getAttribute('data-pick');
          if (cb.checked) {
            if (room() <= 0) {
              cb.checked = false;
              showToast(`最多 ${maxPhotos} 張照片`, 'error');
              return;
            }
            selected.add(fid);
          } else {
            selected.delete(fid);
          }
          box.querySelector(`[data-pick-card="${fid}"]`).classList.toggle('is-picked', cb.checked);
        }));
        box.querySelectorAll('[data-pick-edit]').forEach((b) => b.addEventListener('click', async () => {
          if (room() <= 0) {
            showToast(`最多 ${maxPhotos} 張照片，請先取消勾選幾張`, 'error');
            return;
          }
          try {
            const edited = await openPhotoEditor(await photoToCanvas(b.getAttribute('data-pick-edit')));
            if (!edited) return;
            picked.push(encodeCanvas(edited));
            picker.render();
            showToast('已另存成新照片，會一起給廠商', 'success');
          } catch (e) {
            showToast(e.message || '照片編輯失敗', 'error');
          }
        }));
      }

      // 常用回覆：點「常用」展開清單；點一則→接在輸入欄後面，可再修改
      form.fields.forEach((f, idx) => {
        if (!f.tpl) return;
        const toggle = box.querySelector(`[data-tpl-toggle="${idx}"]`);
        const menu = box.querySelector(`[data-tpl-menu="${idx}"]`);
        const input = box.querySelector(`#mf-${idx}`);
        toggle.addEventListener('click', () => {
          if (!menu.classList.contains('hidden')) { menu.classList.add('hidden'); return; }
          const list = templatesOf(f.tpl);
          menu.innerHTML = list.length
            ? list.map((t) => `<button type="button" class="tpl-item" data-tpl-id="${escapeHtml(t.id)}">
                 <span class="tpl-item-title">${escapeHtml(t['標題'])}</span>
                 <span class="tpl-item-body">${escapeHtml(t['內文'])}</span></button>`).join('')
            : `<div class="tpl-empty">「${escapeHtml(f.tpl)}」還沒有常用回覆。送出時勾「存為常用回覆」就會加進來。</div>`;
          menu.classList.remove('hidden');
          menu.querySelectorAll('[data-tpl-id]').forEach((b) => b.addEventListener('click', () => {
            const t = list.find((x) => x.id === b.getAttribute('data-tpl-id'));
            if (!t) return;
            input.value = input.value.trim() ? input.value.replace(/\s+$/, '') + '\n' + t['內文'] : t['內文'];
            menu.classList.add('hidden');
            input.focus();
            t['使用次數'] = (t['使用次數'] || 0) + 1;
            api({ action: 'template', op: 'use', id: t.id }).catch(() => {});
          }));
        });
        const saveCb = box.querySelector(`[data-tpl-save="${idx}"]`);
        const titleEl = box.querySelector(`[data-tpl-title="${idx}"]`);
        saveCb.addEventListener('change', () => titleEl.classList.toggle('hidden', !saveCb.checked));
      });

      submitBtn.addEventListener('click', () => {
        errEl.classList.add('hidden');
        const data = {};
        const toSave = [];
        for (let idx = 0; idx < form.fields.length; idx++) {
          const f = form.fields[idx];
          const raw = box.querySelector(`#mf-${idx}`).value;
          if (f.type === 'lines') {
            const lines = raw.split('\n').map((x) => x.trim()).filter(Boolean);
            if (lines.length) data[f.key] = lines;
            continue;
          }
          const v = raw.trim();
          if (f.required && !v) {
            errEl.textContent = `請填寫「${f.label}」`;
            errEl.classList.remove('hidden');
            return;
          }
          if (v) data[f.key] = v;
          if (f.tpl && box.querySelector(`[data-tpl-save="${idx}"]`).checked) {
            const title = box.querySelector(`[data-tpl-title="${idx}"]`).value.trim();
            if (!v) {
              errEl.textContent = `「${f.label}」是空的，不能存為常用回覆`;
              errEl.classList.remove('hidden');
              return;
            }
            if (!title) {
              errEl.textContent = `請幫「${f.label}」的常用回覆取個短標題`;
              errEl.classList.remove('hidden');
              return;
            }
            toSave.push({ 類別: f.tpl, 標題: title, 內文: v });
          }
        }
        withButtonLock(submitBtn, async () => {
          const chosen = candidates.filter((f) => selected.has(f));
          if (hasPhotoInput && picked.length) {
            const ids = await uploadPicked(picked, submitBtn, errEl);
            if (!ids) return;
            data['照片'] = chosen.concat(ids);
          } else if (chosen.length || (edit && edit['目標'] === '廠商紀錄')) {
            data['照片'] = chosen;
          }
          // 修改時，清空的欄位也要送（才改得掉）
          if (edit) form.fields.forEach((f) => { if (data[f.key] === undefined) data[f.key] = f.type === 'lines' ? [] : ''; });
          submitBtn.textContent = '處理中…';
          const res = edit
            ? await api({ action: 'edit', id: c['單號'], '目標': edit['目標'], '序號': edit['序號'], '資料': data })
            : await api({ action: 'act', id: c['單號'], '動作': actionName, '資料': data });
          if (!res.ok) {
            if (!res.handled) { errEl.textContent = res.message; errEl.classList.remove('hidden'); }
            return;
          }
          // 存常用回覆（送出的是修改後的內容；失敗不影響動作本身）
          for (const t of toSave) {
            const r = await api(Object.assign({ action: 'template', op: 'save' }, t));
            if (r.ok && r.template) state.templates.push(r.template);
            else if (!r.ok) showToast('常用回覆沒存成功：' + (r.message || ''), 'error');
          }
          finishModalDraft();
          closeModal();
          showToast(`${edit ? '已儲存修改' : `已完成「${actionName}」`}${toSave.length ? `，並存了 ${toSave.length} 則常用回覆` : ''}`, 'success');
          await navigateToCase(c['單號']);
        }, '處理中…');
      });
    });
  }

  // ===== 畫面 3：新增詢問單 =====

  function renderNewCaseView() {
    if (viewDraft) { viewDraft.stop(); viewDraft = null; }
    state.view = 'new';
    state.currentCaseId = '';
    showBanner('');
    updateChrome();

    const maxPhotos = Number(state.options['照片上限']) || 3;
    const maxPaper = Number(state.options['紙本照片上限']) || 2;
    const pickedPhotos = [];
    const pickedPaper = [];

    elMain.innerHTML = `
      <div class="narrow-container">
        <div class="detail-topbar">
          <button type="button" id="new-back-btn" class="btn btn-outline btn-sm">← 返回待辦</button>
          <h1 class="page-title">新增詢問單</h1>
          <span style="width:80px;"></span>
        </div>

        <form id="new-case-form" class="card" novalidate>
          ${!(state.user && state.user.store) ? `
          <div class="form-group store-pick">
            <label class="form-label" for="nc-store">門市<span class="req">*</span></label>
            <select id="nc-store" class="form-control">
              <option value="">— 這張單是哪一間店的？ —</option>
              ${(state.stores || []).map((st) => `<option value="${escapeHtml(st.code)}">${escapeHtml(st.name)}</option>`).join('')}
            </select>
            <p class="form-hint">這台裝置沒有綁定門市，請選擇要建在哪一間店。</p>
          </div>` : ''}
          <div class="form-grid-2">
            <div class="form-group">
              <label class="form-label" for="nc-name">客人姓名<span class="req">*</span></label>
              <input id="nc-name" type="text" class="form-control" placeholder="例：王小明" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="nc-phone">電話<span class="req">*</span></label>
              <input id="nc-phone" type="tel" inputmode="tel" class="form-control" placeholder="例：0912345678" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="nc-line">Line（選填）</label>
              <input id="nc-line" type="text" class="form-control" placeholder="客人 Line ID 或顯示名稱" />
            </div>

            <div class="form-group">
              <label class="form-label" for="nc-product">詢問商品（選填）</label>
              <input id="nc-product" type="text" class="form-control" placeholder="例：Arai RX-7X 消光黑 L號" />
            </div>
          </div>

          <div class="form-group">
            <div class="form-label-row">
              <label class="form-label" for="nc-content">詢問內容<span class="req">*</span></label>
              <button type="button" id="open-templates-btn" class="btn btn-soft btn-sm">常用提問</button>
            </div>
            <textarea
              id="nc-content"
              class="form-control"
              rows="5"
              placeholder="請填寫客人想詢問的細節，或點右上方「常用提問」帶入後再修改"
              required
            ></textarea>

            <div style="margin-top:10px;">
              <label class="checkbox-row">
                <input type="checkbox" id="nc-save-tpl" />
                <span>存為常用提問（建檔成功後一併儲存）</span>
              </label>
              <div id="nc-tpl-title-wrap" class="hidden" style="margin-top:10px;">
                <label class="form-label" for="nc-tpl-title">常用提問短標題<span class="req">*</span></label>
                <input id="nc-tpl-title" type="text" class="form-control" placeholder="例：問尺寸與交期" maxlength="30" />
              </div>
            </div>
          </div>

          <div class="form-group paper-photo-group">
            <label class="form-label">紙本詢問單照片<span class="req">*</span>（必附，最多 ${maxPaper} 張，可拍正反面）</label>
            <p class="form-hint" style="margin-top:0;">把客人填的紙本詢問單整張拍清楚，店長會對照有沒有打錯。這張只給門市、店長、老闆看，不會給廠商或客人。</p>
            <div class="photo-actions">
              <button type="button" id="btn-paper-camera" class="btn btn-soft">拍紙本</button>
              <button type="button" id="btn-paper-gallery" class="btn btn-outline">從相簿選擇</button>
            </div>
            <input id="nc-paper-camera" type="file" accept="image/*" capture="environment" class="hidden" />
            <input id="nc-paper-gallery" type="file" accept="image/*" multiple class="hidden" />
            <div id="nc-paper-list" class="photo-grid" style="margin-top:12px;"></div>
          </div>

          <div class="form-group">
            <label class="form-label">帽款照片（選填，最多 ${maxPhotos} 張；客人只是口頭描述可以不拍）</label>
            <div class="photo-actions">
              <button type="button" id="btn-camera" class="btn btn-soft">拍照</button>
              <button type="button" id="btn-gallery" class="btn btn-outline">從相簿選擇</button>
            </div>
            <input id="nc-file-camera" type="file" accept="image/*" capture="environment" class="hidden" />
            <input id="nc-file-gallery" type="file" accept="image/*" multiple class="hidden" />
            <p class="form-hint">照片會自動在平板／手機端壓縮（長邊 1280px）再上傳，不耗費流量。</p>
            <div id="nc-photo-list" class="photo-grid" style="margin-top:12px;"></div>
          </div>

          <div class="form-group">
            <label class="checkbox-row">
              <input type="checkbox" id="nc-test" />
              <span>標記為「測試單」（試用期測試流程專用）</span>
            </label>
          </div>

          <div id="nc-error" class="form-error hidden"></div>

          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:20px;">
            <button type="button" id="nc-cancel-btn" class="btn btn-outline btn-lg" style="flex:1 1 130px;">取消</button>
            <button type="submit" id="nc-submit-btn" class="btn btn-primary btn-lg" style="flex:2 1 200px;">送出詢問單</button>
          </div>
        </form>
      </div>
    `;

    const elContent = document.getElementById('nc-content');
    const elSaveTpl = document.getElementById('nc-save-tpl');
    const elTplTitleWrap = document.getElementById('nc-tpl-title-wrap');
    const elTplTitle = document.getElementById('nc-tpl-title');
    const elFileCamera = document.getElementById('nc-file-camera');
    const elFileGallery = document.getElementById('nc-file-gallery');
    const elPhotoList = document.getElementById('nc-photo-list');
    const elErr = document.getElementById('nc-error');
    const elSubmitBtn = document.getElementById('nc-submit-btn');

    const leaveNew = () => { clearActiveDraft('view'); navigateToHome(); };
    document.getElementById('new-back-btn').addEventListener('click', leaveNew);
    document.getElementById('nc-cancel-btn').addEventListener('click', leaveNew);

    elSaveTpl.addEventListener('change', () => {
      elTplTitleWrap.classList.toggle('hidden', !elSaveTpl.checked);
      if (elSaveTpl.checked) elTplTitle.focus();
    });

    // 開啟常用提問選擇視窗
    document.getElementById('open-templates-btn').addEventListener('click', () => {
      const list = (state.templates || [])
        .filter((t) => !t['類別'] || t['類別'] === '門市提問')
        .slice()
        .sort((a, b) => (b['使用次數'] || 0) - (a['使用次數'] || 0));

      const bodyHtml =
        list.length === 0
          ? `<div class="empty-state">目前尚無常用提問，您可以在建檔時勾選「存為常用提問」建立。</div>`
          : `<div class="template-list">
              ${list
                .map(
                  (t) => `
                <button type="button" class="template-item" data-tpl-id="${escapeHtml(t.id)}">
                  <div class="template-head">
                    <span>${escapeHtml(t['標題'])}</span>
                    <span class="badge badge-status-default">使用 ${escapeHtml(t['使用次數'] || 0)} 次</span>
                  </div>
                  <div class="template-body">${escapeHtml(t['內文'])}</div>
                </button>
              `
                )
                .join('')}
            </div>`;

      openModal(
        `
        <div class="modal-header">
          <h3 class="modal-title">選擇常用提問</h3>
          <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
        </div>
        <p class="form-hint" style="margin-top:0; margin-bottom:12px;">點選後會放入詢問內容輸入框，您可再自由修改；原本已有文字則會接在後面。</p>
        ${bodyHtml}
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-close-modal>關閉</button>
        </div>
      `,
        (box) => {
          box.querySelectorAll('[data-tpl-id]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const tid = btn.getAttribute('data-tpl-id');
              const tpl = list.find((x) => x.id === tid);
              if (!tpl) return;
              const current = elContent.value;
              elContent.value = current.trim()
                ? current.replace(/\s+$/, '') + '\n' + tpl['內文']
                : tpl['內文'];
              tpl['使用次數'] = (tpl['使用次數'] || 0) + 1;
              closeModal();
              elContent.focus();
              // 送 template use（可不等回應）
              api({ action: 'template', op: 'use', id: tpl.id }, { ignoreExpired: true }).catch(
                () => {}
              );
            });
          });
        }
      );
    });

    // 一組照片挑選（紙本詢問單、帽款照片各一組）
    function setupPicker(list, max, what, listEl, camBtnId, galBtnId, camInput, galInput) {
      function render() {
        listEl.innerHTML = list
          .map(
            (p, idx) => `
          <div class="photo-thumb-card">
            <img src="${p.dataUrl}" alt="${what} ${idx + 1}" data-preview-idx="${idx}" />
            <div class="photo-thumb-footer">
              <span>${formatBytes(p.bytes)}</span>
              <button type="button" class="photo-del-btn" data-remove-idx="${idx}">刪除</button>
            </div>
          </div>
        `
          )
          .join('');
        listEl.querySelectorAll('[data-preview-idx]').forEach((img) => {
          img.addEventListener('click', () => {
            const i = Number(img.getAttribute('data-preview-idx'));
            if (list[i]) openLightbox(list[i].dataUrl);
          });
        });
        listEl.querySelectorAll('[data-remove-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            list.splice(Number(btn.getAttribute('data-remove-idx')), 1);
            render();
          });
        });
      }
      async function handle(fileList) {
        elErr.classList.add('hidden');
        for (const file of Array.from(fileList || [])) {
          if (list.length >= max) {
            showToast(`${what}最多 ${max} 張`, 'error');
            break;
          }
          try {
            const compressed = await compressImageFile(file);
            if (!compressed) continue; // 取消編輯
            list.push(compressed);
            render();
          } catch (err) {
            elErr.textContent = err.message || '圖片壓縮失敗';
            elErr.classList.remove('hidden');
          }
        }
      }
      [[camBtnId, camInput], [galBtnId, galInput]].forEach(([btnId, input]) => {
        document.getElementById(btnId).addEventListener('click', () => {
          if (list.length >= max) {
            showToast(`${what}已達上限（${max} 張）`, 'error');
            return;
          }
          input.value = '';
          input.click();
        });
        input.addEventListener('change', (e) => handle(e.target.files));
      });
      return render;
    }
    const renderPaperThumbs = setupPicker(pickedPaper, maxPaper, '紙本詢問單照片', document.getElementById('nc-paper-list'),
      'btn-paper-camera', 'btn-paper-gallery', document.getElementById('nc-paper-camera'), document.getElementById('nc-paper-gallery'));
    const renderPhotoThumbs = setupPicker(pickedPhotos, maxPhotos, '帽款照片', elPhotoList,
      'btn-camera', 'btn-gallery', elFileCamera, elFileGallery);

    // 草稿：輸入與照片自動暫存（規格 4.0a）；紙本照片標 kind='paper' 一起存
    viewDraft = attachDraft(elMain.querySelector('.narrow-container'), { type: 'new', layer: 'view', title: '新增詢問單' }, {
      get: () => pickedPaper.map((p) => Object.assign({}, p, { kind: 'paper' })).concat(pickedPhotos),
      set: (arr) => {
        pickedPaper.splice(0, pickedPaper.length, ...arr.filter((p) => p.kind === 'paper'));
        pickedPhotos.splice(0, pickedPhotos.length, ...arr.filter((p) => p.kind !== 'paper'));
        renderPaperThumbs();
        renderPhotoThumbs();
      }
    });

    // 送出建檔
    document.getElementById('new-case-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      elErr.classList.add('hidden');

      const name = document.getElementById('nc-name').value.trim();
      const phone = document.getElementById('nc-phone').value.trim();
      const line = document.getElementById('nc-line').value.trim();
      const product = document.getElementById('nc-product').value.trim();
      const content = elContent.value.trim();
      const isTest = document.getElementById('nc-test').checked;
      const wantSaveTpl = elSaveTpl.checked;
      const tplTitle = elTplTitle.value.trim();
      const storeSel = document.getElementById('nc-store');
      const pickedStore = storeSel ? storeSel.value : '';
      if (storeSel && !pickedStore) {
        elErr.textContent = '請先選擇門市';
        elErr.classList.remove('hidden');
        storeSel.focus();
        return;
      }

      if (!name) {
        elErr.textContent = '請填寫客人姓名';
        elErr.classList.remove('hidden');
        return;
      }
      if (!phone) {
        elErr.textContent = '請填寫客人電話';
        elErr.classList.remove('hidden');
        return;
      }
      if (!content) {
        elErr.textContent = '請填寫詢問內容';
        elErr.classList.remove('hidden');
        return;
      }
      if (wantSaveTpl && !tplTitle) {
        elErr.textContent = '您已勾選「存為常用提問」，請填寫一個短標題';
        elErr.classList.remove('hidden');
        return;
      }
      if (pickedPaper.length < 1) {
        elErr.textContent = '請拍紙本詢問單照片（必附）';
        elErr.classList.remove('hidden');
        document.getElementById('btn-paper-camera').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (pickedPaper.length > maxPaper) {
        elErr.textContent = `紙本詢問單照片最多 ${maxPaper} 張`;
        elErr.classList.remove('hidden');
        return;
      }
      if (pickedPhotos.length > maxPhotos) {
        elErr.textContent = `帽款照片最多 ${maxPhotos} 張`;
        elErr.classList.remove('hidden');
        return;
      }

      await withButtonLock(
        elSubmitBtn,
        async () => {
          // 1. 逐張上傳照片（紙本詢問單先、帽款照片後）
          const allPicked = pickedPaper.concat(pickedPhotos);
          for (let i = 0; i < allPicked.length; i++) {
            const p = allPicked[i];
            if (p.fileId) continue;
            elSubmitBtn.textContent = `上傳照片 ${i + 1}/${allPicked.length}…`;
            const upRes = await api({
              action: 'upload',
              mimeType: p.mimeType,
              data: p.base64
            });
            if (!upRes.ok) {
              if (!upRes.handled) {
                elErr.textContent = upRes.message;
                elErr.classList.remove('hidden');
              }
              return;
            }
            p.fileId = upRes.fileId;
            state.photoCache[upRes.fileId] = p.dataUrl;
          }
          const fileIds = pickedPhotos.map((p) => p.fileId);
          const paperIds = pickedPaper.map((p) => p.fileId);

          // 2. 送出建檔 act
          elSubmitBtn.textContent = '處理中…';
          const actRes = await api({
            action: 'act',
            '動作': '建檔',
            '資料': {
              '客人姓名': name,
              '電話': phone,
              'Line': line,
              '詢問商品': product,
              '詢問內容': content,
              '照片': fileIds,
              '紙本照片': paperIds,
              '是否測試單': isTest,
              ...(pickedStore ? { '店別': pickedStore } : {})
            }
          });
          if (!actRes.ok) {
            if (!actRes.handled) {
              elErr.textContent = actRes.message;
              elErr.classList.remove('hidden');
            }
            return;
          }

          // 3. 若有勾選「存為常用提問」，建檔成功後儲存
          let tplNotice = '';
          if (wantSaveTpl) {
            const tplRes = await api({
              action: 'template',
              op: 'save',
              '類別': '門市提問',
              '標題': tplTitle,
              '內文': content
            });
            if (tplRes.ok && tplRes.template) {
              state.templates.unshift(tplRes.template);
              tplNotice = `已同步存為常用提問：「${tplTitle}」`;
            } else if (!tplRes.handled) {
              tplNotice = `（提醒：常用提問儲存失敗：${tplRes.message}）`;
            }
          }

          state.createdCase = {
            id: actRes.id,
            summary: actRes.case,
            tplNotice,
            // 確認訊息用（規格 4.0b）
            shareCase: { '單號': actRes.id, '店別': (state.user && state.user.store) || pickedStore, '客人姓名': name,
              '詢問商品': product, '詢問內容': content, 'Line': line, '是否測試單': isTest }
          };
          if (viewDraft) { await viewDraft.done(); viewDraft = null; }
          renderNewSuccessView();
        },
        '處理中…'
      );
    });
  }

  function renderNewSuccessView() {
    const info = state.createdCase;
    if (!info) {
      navigateToHome();
      return;
    }

    state.view = 'new_success';
    state.currentCaseId = info.id;
    updateChrome();

    const queryUrl = trackUrl(info.shareCase);
    const showQueryUrl = Boolean(queryUrl);

    elMain.innerHTML = `
      <div class="narrow-container">
        <div class="card success-hero">
          <div class="success-check">✓</div>
          <h1 class="page-title">詢問單建檔完成</h1>
          <p style="margin:6px 0 0; color:var(--text-muted);">請將下方單號告知客人或備註於聯絡紀錄</p>
          <div class="big-case-id mono">${escapeHtml(info.id)}</div>

          <div style="margin-bottom:14px; display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button type="button" id="copy-created-id-btn" class="btn btn-soft">複製單號</button>
            ${info.shareCase ? '<button type="button" id="share-confirm-btn" class="btn btn-primary">傳確認訊息給客人</button>' : ''}
          </div>

          ${
            info.tplNotice
              ? `<p style="color:var(--success); font-weight:700; margin:10px 0;">${escapeHtml(info.tplNotice)}</p>`
              : ''
          }

          ${
            showQueryUrl
              ? `
            <div class="query-url-box">
              <div class="kv-label">客人查詢網址</div>
              <div style="margin:4px 0 10px; font-weight:700;">
                <a href="${escapeHtml(queryUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(queryUrl)}</a>
              </div>
              <button type="button" id="copy-query-url-btn" class="btn btn-outline btn-sm">複製查詢網址</button>
            </div>
          `
              : ''
          }

          <div style="display:flex; flex-direction:column; gap:10px; max-width:360px; margin:22px auto 0;">
            <button type="button" id="goto-created-case-btn" class="btn btn-primary btn-lg">查看這張案件詳情</button>
            <button type="button" id="create-another-btn" class="btn btn-soft btn-lg">再新增一張詢問單</button>
            <button type="button" id="created-back-home-btn" class="btn btn-outline btn-lg">返回待辦面板</button>
          </div>
        </div>
      </div>
    `;

    const shareConfirmBtn = document.getElementById('share-confirm-btn');
    if (shareConfirmBtn) shareConfirmBtn.addEventListener('click', () => openShareModal({
      title: '傳確認訊息給客人', text: buildConfirmText(info.shareCase),
      showLineName: true, lineName: info.shareCase['Line']
    }));

    document.getElementById('copy-created-id-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await copyText(info.id);
      if (ok) {
        btn.textContent = '已複製單號';
        setTimeout(() => {
          if (document.body.contains(btn)) btn.textContent = '複製單號';
        }, 1800);
      }
    });

    const copyUrlBtn = document.getElementById('copy-query-url-btn');
    if (copyUrlBtn) {
      copyUrlBtn.addEventListener('click', async () => {
        const ok = await copyText(queryUrl);
        if (ok) {
          copyUrlBtn.textContent = '已複製';
          setTimeout(() => {
            if (document.body.contains(copyUrlBtn)) copyUrlBtn.textContent = '複製查詢網址';
          }, 1800);
        }
      });
    }

    document.getElementById('goto-created-case-btn').addEventListener('click', () => {
      state.backTarget = 'home';
      navigateToCase(info.id);
    });
    document.getElementById('create-another-btn').addEventListener('click', renderNewCaseView);
    document.getElementById('created-back-home-btn').addEventListener('click', navigateToHome);
  }

  // ===== 畫面 4：案件詳情（呼叫一次 case） =====

  async function navigateToCase(caseId) {
    state.view = 'case';
    state.currentCaseId = caseId;
    showBanner('');
    updateChrome();

    elMain.innerHTML = `<div class="narrow-container"><div class="card loading-box">正在載入案件 ${escapeHtml(caseId)}…</div></div>`;

    const res = await api({ action: 'case', id: caseId });
    if (!res.ok) {
      if (!res.handled) {
        showBanner(res.message, 'error');
        elMain.innerHTML = `
          <div class="narrow-container">
            <div class="card empty-state">
              <p>${escapeHtml(res.message)}</p>
              <button type="button" id="case-err-back" class="btn btn-outline">返回</button>
            </div>
          </div>
        `;
        document.getElementById('case-err-back').addEventListener('click', goBackFromCase);
      }
      return;
    }

    state.currentCaseData = res;
    if (res.options) state.options = Object.assign({}, DEFAULT_OPTIONS, state.options, res.options);
    renderCaseDetailView();
  }

  function goBackFromCase() {
    if (state.backTarget === 'search') {
      renderSearchView();
    } else {
      navigateToHome();
    }
  }

  function renderPhotoSlots(fileIds, labelPrefix) {
    if (!Array.isArray(fileIds) || fileIds.length === 0) return '';
    return `
      <div class="photo-grid" style="margin-top:10px;">
        ${fileIds
          .map((fid, i) => {
            const cached = state.photoCache[fid];
            if (cached) {
              return `
                <div class="photo-thumb-card">
                  <img src="${cached}" alt="${escapeHtml(labelPrefix)} ${i + 1}" data-zoom-src="${escapeHtml(fid)}" />
                  <div class="photo-thumb-footer">
                    <span>${escapeHtml(labelPrefix)} ${i + 1}</span>
                    <span style="color:var(--primary); font-weight:700;">放大</span>
                  </div>
                </div>
              `;
            }
            return `
              <button type="button" class="photo-lazy-btn" data-load-photo="${escapeHtml(fid)}" data-photo-label="${escapeHtml(labelPrefix)} ${i + 1}">
                <span style="font-size:20px;">🖼</span>
                <span>點擊載入${escapeHtml(labelPrefix)} ${i + 1}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderCaseDetailView() {
    const data = state.currentCaseData;
    if (!data || !data.case) return;

    const c = data.case;
    const history = Array.isArray(data.history) ? data.history : [];
    const contacts = Array.isArray(data.contacts) ? data.contacts : [];
    const responses = Array.isArray(data.responses) ? data.responses : [];
    const actions = Array.isArray(data.actions) ? data.actions : [];

    const status = c['目前狀態'] || '';
    const overdue = Boolean(c['逾時']);
    const isTest = Boolean(c['是否測試單']);

    // 動作按鈕樣式對應
    const actionBtnMeta = {
      '記錄聯絡': { cls: 'btn-primary', label: '記錄聯絡' },
      '補件完成': { cls: 'btn-primary', label: '補件完成' },
      '轉回店長': { cls: 'btn-soft', label: '轉回店長（客人追問）' },
      '結案': { cls: 'btn-success', label: '結案' },
      '轉客訂單': { cls: 'btn-primary', label: '轉客訂單' },
      '填客訂單號': { cls: 'btn-primary', label: c['關聯單號'] ? '更正客訂單號' : '填客訂單號' },
      '修改基本資料': { cls: 'btn-outline', label: '修改基本資料' },
      '答覆': { cls: 'btn-primary', label: '答覆' },
      '待問廠商': { cls: 'btn-soft', label: '待問廠商' },
      '已問廠商': { cls: 'btn-soft', label: '已問廠商' },
      '記錄廠商回覆': { cls: 'btn-primary', label: '記錄廠商回覆' },
      '退回補件': { cls: 'btn-outline', label: '退回補件' },
      '作廢': { cls: 'btn-danger-outline', label: '作廢' }
    };

    const actionsHtml =
      actions.length > 0
        ? `
        <div class="card">
          <h2 class="card-title">可執行的動作</h2>
          <div class="action-bar">
            ${actions
              .map((act) => {
                const meta = actionBtnMeta[act] || { cls: 'btn-outline', label: act };
                return `<button type="button" class="btn ${meta.cls} btn-lg" data-case-action="${escapeHtml(act)}">${escapeHtml(meta.label)}</button>`;
              })
              .join('')}
          </div>
        </div>
      `
        : '';

    // 處理紀錄依輪次時間軸呈現
    const editHist = (data.editable && data.editable.history) || [];
    let timelineHtml = '';
    if (history.length === 0) {
      timelineHtml = `<p style="color:var(--text-soft); margin:0;">尚無處理紀錄</p>`;
    } else {
      let lastRound = null;
      timelineHtml =
        '<div class="timeline">' +
        history
          .map((h, idx) => {
            const round = h['第幾輪'] || 1;
            let divider = '';
            if (round !== lastRound) {
              lastRound = round;
              divider = `<div class="round-divider">第 ${escapeHtml(round)} 輪</div>`;
            }
            const act = h['動作'] || '';
            const transition =
              h['前狀態'] && h['後狀態'] && h['前狀態'] !== h['後狀態']
                ? `${h['前狀態']} → ${h['後狀態']}`
                : h['後狀態'] || '';
            const opts = Array.isArray(h['提供給客人的選項']) ? h['提供給客人的選項'] : [];
            const attachPhotos = Array.isArray(h['附加照片']) ? h['附加照片'] : [];

            return `
              ${divider}
              <div class="timeline-item act-${escapeHtml(act)}">
                <div class="timeline-head">
                  <span class="timeline-act">
                    ${escapeHtml(act)}
                    ${transition ? `<span style="font-weight:600; font-size:13.5px; color:var(--text-muted); margin-left:6px;">（${escapeHtml(transition)}）</span>` : ''}
                  </span>
                  <span class="timeline-time">人員 ${escapeHtml(h['人員代碼'] || '—')}・${escapeHtml(formatTWTime(h['時間']))}</span>
                </div>
                ${h['已修改'] || editHist.includes(idx) ? `
                  <div class="timeline-edit-row">
                    ${h['已修改'] ? `<span class="badge badge-edited">${act === '答覆' ? '店長已修改' : '已修改'}</span>` : ''}
                    ${editHist.includes(idx) ? `<button type="button" class="btn btn-outline btn-sm edit-btn" data-edit-hist="${idx}">修改</button>` : ''}
                  </div>` : ''}
                ${
                  h['內部說明']
                    ? `<div class="timeline-note"><strong>說明：</strong>${escapeHtml(h['內部說明'])}</div>`
                    : ''
                }
                ${
                  h['給客人的訊息']
                    ? `
                  <div style="margin-top:10px; padding:10px 12px; background:#ffffff; border:1px solid var(--primary-border); border-radius:8px;">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
                      <strong style="color:var(--primary); font-size:14px;">給客人的訊息</strong>
                      <button type="button" class="btn btn-soft btn-sm" data-copy-history-idx="${idx}">複製</button>
                    </div>
                    <div style="white-space:pre-wrap;">${escapeHtml(h['給客人的訊息'])}</div>
                  </div>
                `
                    : ''
                }
                ${
                  opts.length > 0
                    ? `
                  <div class="option-chips">
                    ${opts.map((o) => `<span class="option-chip">${escapeHtml(o)}</span>`).join('')}
                  </div>
                `
                    : ''
                }
                ${renderPhotoSlots(attachPhotos, '附加照片')}
                ${renderVersions(h['修改紀錄'])}
              </div>
            `;
          })
          .join('') +
        '</div>';
    }

    // 客人回應區塊
    const responsesHtml =
      responses.length > 0
        ? `
        <div class="card">
          <h2 class="card-title">客人回應（${responses.length}）</h2>
          <div class="response-list">
            ${responses
              .map(
                (r) => `
              <div class="response-row">
                <div class="timeline-head">
                  <span class="timeline-act" style="color:var(--purple);">第 ${escapeHtml(r['第幾輪'] || 1)} 輪・${escapeHtml(r['類型'] || '')}</span>
                  <span class="timeline-time">${escapeHtml(formatTWTime(r['時間']))}</span>
                </div>
                ${
                  r['選擇的選項']
                    ? `<div style="margin-top:6px;"><strong>選擇的選項：</strong><span style="font-weight:800; color:var(--purple);">${escapeHtml(r['選擇的選項'])}</span></div>`
                    : ''
                }
                ${
                  r['意見']
                    ? `<div style="margin-top:4px; white-space:pre-wrap;"><strong>客人意見：</strong>${escapeHtml(r['意見'])}</div>`
                    : ''
                }
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `
        : '';

    // 聯絡紀錄區塊
    const contactsHtml = `
      <div class="card">
        <h2 class="card-title">聯絡紀錄（${contacts.length}）</h2>
        ${
          contacts.length === 0
            ? `<p style="color:var(--text-soft); margin:0;">尚無聯絡紀錄</p>`
            : `<div class="contact-list">
                ${contacts
                  .map(
                    (ct) => `
                  <div class="contact-row">
                    <div class="timeline-head">
                      <span class="timeline-act">
                        第 ${escapeHtml(ct['第幾輪'] || 1)} 輪・${escapeHtml(ct['管道'])}：${escapeHtml(ct['結果'])}
                      </span>
                      <span class="timeline-time">人員 ${escapeHtml(ct['人員代碼'] || '—')}・${escapeHtml(formatTWTime(ct['時間']))}</span>
                    </div>
                    ${
                      ct['備註']
                        ? `<div class="timeline-note" style="color:var(--text-muted);">備註：${escapeHtml(ct['備註'])}</div>`
                        : ''
                    }
                  </div>
                `
                  )
                  .join('')}
              </div>`
        }
      </div>
    `;

    // 轉客訂單區塊（規格 3.6）：客訂資料可複製、客訂單號
    const orderHtml = c['結案類型'] === '轉客訂單'
      ? `
        <div class="card order-box">
          <div class="customer-msg-head">
            <h2 class="card-title" style="margin:0;">已轉客訂單</h2>
            ${data.orderDraft ? '<button type="button" id="copy-order-btn" class="btn btn-primary btn-sm">複製客訂資料</button>' : ''}
          </div>
          <div class="order-id-line">客訂單號：${
            c['關聯單號']
              ? `<strong class="mono">${escapeHtml(c['關聯單號'])}</strong>`
              : '<span class="order-id-missing">尚未填寫（輸入客訂單後，按下方「填客訂單號」）</span>'
          }</div>
          ${data.orderDraft ? `<pre class="order-draft">${escapeHtml(data.orderDraft)}</pre>` : ''}
        </div>
      `
      : '';

    // 傳給客人（規格 4.0b）：門市（有「門市操作」）才有
    const canShareToCustomer = (state.perms || []).includes('門市操作');
    const customerShareHtml = canShareToCustomer ? `
      <div class="card share-box">
        <h2 class="card-title" style="margin-bottom:10px;">傳給客人（LINE）</h2>
        <div class="action-bar">
          <button type="button" id="share-confirm-detail" class="btn btn-outline btn-lg">傳確認訊息</button>
          ${c['最新給客人的訊息'] ? '<button type="button" id="share-reply" class="btn btn-primary btn-lg">傳店長的回覆</button>' : ''}
          ${trackUrl(c) ? '<button type="button" id="copy-track-url" class="btn btn-outline btn-lg">複製客人查詢網址</button>' : ''}
        </div>
      </div>` : '';

    // 最新給客人的訊息區塊
    const latestMsgHtml = c['最新給客人的訊息']
      ? `
        <div class="card customer-msg-box">
          <div class="customer-msg-head">
            <h2 class="card-title" style="margin:0; color:var(--primary);">給客人的訊息（可直接複製轉貼）</h2>
            <button type="button" id="copy-latest-msg-btn" class="btn btn-primary btn-sm">複製</button>
          </div>
          <div class="customer-msg-body">${escapeHtml(c['最新給客人的訊息'])}</div>
          ${
            Array.isArray(c['本輪選項']) && c['本輪選項'].length > 0
              ? `
            <div style="margin-top:12px;">
              <div class="kv-label">本輪提供給客人的選項</div>
              <div class="option-chips">
                ${c['本輪選項'].map((o) => `<span class="option-chip">${escapeHtml(o)}</span>`).join('')}
              </div>
            </div>
          `
              : ''
          }
        </div>
      `
      : '';

    elMain.innerHTML = `
      <div class="narrow-container">
        <div class="detail-topbar">
          <button type="button" id="case-back-btn" class="btn btn-outline btn-sm">
            ← ${state.backTarget === 'search' ? '返回查詢' : '返回待辦'}
          </button>
          <button type="button" id="case-refresh-btn" class="btn btn-outline btn-sm">重新整理</button>
        </div>

        ${c['已封存'] ? `<div class="card archived-note">這張單已封存（結案超過 ${escapeHtml(String(state.options && state.options['封存天數'] || 60))} 天），只能查看，不能重開或修改。客人若再詢問，請建一張新單。</div>` : ''}

        <!-- 基本資料 -->
        <div class="card ${overdue ? 'is-overdue' : ''}" style="${overdue ? 'border-color:var(--danger-border);' : ''}">
          <div class="case-card-top" style="margin-bottom:14px;">
            <span class="mono" style="font-size:24px; font-weight:900;">${escapeHtml(c['單號'])}</span>
            <div class="case-badges">
              ${overdue ? '<span class="badge badge-overdue">逾時</span>' : ''}
              ${isTest ? '<span class="badge badge-test">測試單</span>' : ''}
              ${c['已封存'] ? '<span class="badge badge-status-default">已封存</span>' : ''}
              <span class="badge ${statusBadgeClass(status)}" style="font-size:14px; padding:4px 12px;">${escapeHtml(status)}</span>
              <span class="badge badge-status-default">第 ${escapeHtml(c['目前第幾輪'] || 1)} 輪</span>
            </div>
          </div>

          ${
            c['建議下一步'] || c['下次聯絡時間']
              ? `
            <div class="next-step-box" style="margin-top:0; margin-bottom:16px;">
              ${c['建議下一步'] ? `<div>建議下一步：${escapeHtml(c['建議下一步'])}</div>` : ''}
              ${c['下次聯絡時間'] ? `<div class="next-step-time">下次聯絡時間：${escapeHtml(formatTWTime(c['下次聯絡時間']))}</div>` : ''}
            </div>
          `
              : ''
          }

          <div class="kv-grid">
            <div class="kv-item">
              <span class="kv-label">客人姓名</span>
              <span class="kv-value">${escapeHtml(c['客人姓名'])}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">電話</span>
              <span class="kv-value mono"><a href="tel:${escapeHtml(c['電話'])}">${escapeHtml(c['電話'])}</a></span>
            </div>
            <div class="kv-item">
              <span class="kv-label">Line</span>
              <span class="kv-value">${escapeHtml(c['Line'] || '（未填寫）')}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">詢問商品</span>
              <span class="kv-value">${escapeHtml(c['詢問商品'] || '（未填寫）')}</span>
            </div>
            <div class="kv-item full">
              <span class="kv-label">詢問內容</span>
              <span class="kv-value">${escapeHtml(c['詢問內容'])}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">建檔時間</span>
              <span class="kv-value">${escapeHtml(formatTWTime(c['建檔時間']))}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">到期時間</span>
              <span class="kv-value" style="${overdue ? 'color:var(--danger); font-weight:800;' : ''}">${escapeHtml(formatTWTime(c['到期時間']))}</span>
            </div>
            ${
              c['結案類型']
                ? `
              <div class="kv-item">
                <span class="kv-label">結案類型</span>
                <span class="kv-value">${escapeHtml(c['結案類型'])}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">結案時間</span>
                <span class="kv-value">${escapeHtml(formatTWTime(c['結案時間']))}</span>
              </div>
            `
                : ''
            }
          </div>

          ${
            Array.isArray(c['紙本照片']) && c['紙本照片'].length > 0
              ? `
            <div style="margin-top:16px;">
              <div class="kv-label">紙本詢問單（點選才載入；只給門市、店長、老闆看）</div>
              ${renderPhotoSlots(c['紙本照片'], '紙本詢問單')}
            </div>
          `
              : ''
          }

          ${
            (Array.isArray(c['照片']) && c['照片'].length > 0) || (data.editable && data.editable.photos)
              ? `
            <div style="margin-top:16px;">
              <div class="kv-label-row">
                <div class="kv-label">案件照片${(c['照片'] || []).length ? '（點選才載入）' : '（目前沒有）'}</div>
                ${data.editable && data.editable.photos
                  ? '<button type="button" id="btn-manage-photos" class="btn btn-outline btn-sm">補加／移除照片</button>' : ''}
              </div>
              ${renderPhotoSlots(c['照片'], '照片')}
            </div>
          `
              : ''
          }
          ${
            Array.isArray(c['已移除照片']) && c['已移除照片'].length > 0
              ? `
            <details class="versions" style="margin-top:12px;">
              <summary>門市移除的照片（${c['已移除照片'].length}，只有店長、老闆看得到）</summary>
              ${renderPhotoSlots(c['已移除照片'], '移除的照片')}
            </details>
          `
              : ''
          }
        </div>

        ${orderHtml}
        ${customerShareHtml}
        ${latestMsgHtml}
        ${actionsHtml}
        ${responsesHtml}
        ${renderVendorHtml(data.vendor, data.editable)}
        ${contactsHtml}

        <div class="card">
          <h2 class="card-title">處理紀錄時間軸（${history.length}）</h2>
          ${timelineHtml}
        </div>
      </div>
    `;

    // 綁定返回與重新整理
    document.getElementById('case-back-btn').addEventListener('click', goBackFromCase);
    document.getElementById('case-refresh-btn').addEventListener('click', (e) => {
      withButtonLock(e.currentTarget, () => navigateToCase(c['單號']), '載入中…');
    });

    // 綁定複製最新給客人的訊息
    const copyLatestBtn = document.getElementById('copy-latest-msg-btn');
    if (copyLatestBtn) {
      copyLatestBtn.addEventListener('click', async () => {
        const ok = await copyText(c['最新給客人的訊息']);
        if (ok) {
          copyLatestBtn.textContent = '已複製';
          showToast('已複製給客人的訊息', 'success');
          setTimeout(() => {
            if (document.body.contains(copyLatestBtn)) copyLatestBtn.textContent = '複製';
          }, 2000);
        } else {
          showToast('複製失敗，請手動選取複製', 'error');
        }
      });
    }

    const shareConfirmDetail = document.getElementById('share-confirm-detail');
    if (shareConfirmDetail) shareConfirmDetail.addEventListener('click', () => openShareModal({
      title: '傳確認訊息給客人', text: buildConfirmText(c), showLineName: true, lineName: c['Line']
    }));
    const copyTrack = document.getElementById('copy-track-url');
    if (copyTrack) copyTrack.addEventListener('click', async () => {
      if (await copyText(trackUrl(c))) {
        copyTrack.textContent = '已複製';
        setTimeout(() => { copyTrack.textContent = '複製客人查詢網址'; }, 1500);
      }
    });
    const shareReply = document.getElementById('share-reply');
    if (shareReply) shareReply.addEventListener('click', () => openShareModal({
      title: '傳店長的回覆給客人', text: buildReplyText(c), photoIds: replyPhotoIds(data),
      filePrefix: c['單號'] + '_回覆', showLineName: true, lineName: c['Line'],
      recordContact: actions.includes('記錄聯絡') ? { c } : null
    }));

    const copyOrderBtn = document.getElementById('copy-order-btn');
    if (copyOrderBtn) {
      copyOrderBtn.addEventListener('click', async () => {
        const ok = await copyText(data.orderDraft);
        if (ok) {
          copyOrderBtn.textContent = '已複製';
          showToast('已複製客訂資料，請貼到客訂單', 'success');
          setTimeout(() => {
            if (document.body.contains(copyOrderBtn)) copyOrderBtn.textContent = '複製客訂資料';
          }, 2000);
        } else {
          showToast('複製失敗，請手動選取複製', 'error');
        }
      });
    }

    // 綁定歷史紀錄內「給客人的訊息」複製按鈕
    elMain.querySelectorAll('[data-copy-history-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.getAttribute('data-copy-history-idx'));
        const text = history[idx] && history[idx]['給客人的訊息'];
        if (!text) return;
        const ok = await copyText(text);
        if (ok) {
          btn.textContent = '已複製';
          showToast('已複製給客人的訊息', 'success');
          setTimeout(() => {
            if (document.body.contains(btn)) btn.textContent = '複製';
          }, 2000);
        }
      });
    });

    // 綁定照片點擊載入與燈箱放大
    bindCasePhotoEvents(elMain);
    bindVendorButtons(elMain, data);
    bindEditButtons(elMain, data);

    // 綁定動作按鈕（僅限回應 actions 有的動作）
    elMain.querySelectorAll('[data-case-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-case-action');
        if (act === '記錄聯絡') openContactModal(c);
        else if (act === '補件完成') openNotePhotoModal(c, '補件完成', '補件說明', '請說明補上的資訊內容…');
        else if (act === '轉回店長') openNotePhotoModal(c, '轉回店長', '客人追問內容', '請填寫客人追問了什麼問題…');
        else if (act === '結案') openCloseCaseModal(c);
        else if (act === '修改基本資料') openEditCaseModal(c);
        else if (act === '轉客訂單') openToOrderModal(c);
        else if (act === '填客訂單號') openOrderIdModal(c);
        else if (MANAGER_ACTION_FORMS[act]) openManagerActionModal(c, act);
      });
    });
  }

  function bindCasePhotoEvents(container) {
    container.querySelectorAll('[data-load-photo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fid = btn.getAttribute('data-load-photo');
        const label = btn.getAttribute('data-photo-label') || '照片';
        await withButtonLock(
          btn,
          async () => {
            const res = await api({ action: 'photo', fileId: fid });
            if (!res.ok) {
              if (!res.handled) showToast(res.message, 'error');
              return;
            }
            const dataUrl = `data:${res.mimeType || 'image/jpeg'};base64,${res.data}`;
            state.photoCache[fid] = dataUrl;
            const card = document.createElement('div');
            card.className = 'photo-thumb-card';
            card.innerHTML = `
              <img src="${dataUrl}" alt="${escapeHtml(label)}" />
              <div class="photo-thumb-footer">
                <span>${escapeHtml(label)}</span>
                <span style="color:var(--primary); font-weight:700;">放大</span>
              </div>
            `;
            card.querySelector('img').addEventListener('click', () => openLightbox(dataUrl));
            btn.replaceWith(card);
          },
          '載入照片中…'
        );
      });
    });

    container.querySelectorAll('[data-zoom-src]').forEach((img) => {
      img.addEventListener('click', () => {
        const fid = img.getAttribute('data-zoom-src');
        if (state.photoCache[fid]) openLightbox(state.photoCache[fid]);
      });
    });
  }

  // ===== 動作 Modal：記錄聯絡 =====

  function openContactModal(c) {
    nextDraftDesc = { type: 'contact', caseId: c['單號'], title: '記錄聯絡' };
    const contactMap = state.options['聯絡結果'] || DEFAULT_OPTIONS['聯絡結果'];
    const channels = Object.keys(contactMap);
    let selectedChannel = '';
    let selectedResult = '';

    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">記錄聯絡（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>

      <div class="form-group">
        <label class="form-label">1. 選擇聯絡管道<span class="req">*</span></label>
        <div id="ct-channels" class="choice-grid">
          ${channels
            .map(
              (ch) =>
                `<button type="button" class="choice-btn" data-channel="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">2. 選擇聯絡結果<span class="req">*</span></label>
        <div id="ct-results" class="choice-grid">
          <p class="form-hint" style="grid-column:1/-1; margin:0;">請先選擇上方的聯絡管道</p>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="ct-memo">備註（選填）</label>
        <textarea id="ct-memo" class="form-control" rows="3" placeholder="例如：已傳回覆訊息、客人表示傍晚會回電…"></textarea>
      </div>

      <div id="ct-error" class="form-error hidden"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="ct-submit-btn" class="btn btn-primary">送出聯絡紀錄</button>
      </div>
    `,
      (box) => {
        const resultsEl = box.querySelector('#ct-results');
        const errEl = box.querySelector('#ct-error');
        const submitBtn = box.querySelector('#ct-submit-btn');

        function renderResultButtons(ch) {
          const results = contactMap[ch] || [];
          selectedResult = results.length === 1 ? results[0] : '';
          resultsEl.innerHTML = results
            .map(
              (r) =>
                `<button type="button" class="choice-btn ${selectedResult === r ? 'selected' : ''}" data-result="${escapeHtml(r)}">${escapeHtml(r)}</button>`
            )
            .join('');
          resultsEl.querySelectorAll('[data-result]').forEach((rb) => {
            rb.addEventListener('click', () => {
              selectedResult = rb.getAttribute('data-result');
              resultsEl.querySelectorAll('[data-result]').forEach((x) => {
                x.classList.toggle('selected', x === rb);
              });
            });
          });
        }

        box.querySelectorAll('[data-channel]').forEach((cb) => {
          cb.addEventListener('click', () => {
            selectedChannel = cb.getAttribute('data-channel');
            box.querySelectorAll('[data-channel]').forEach((x) => {
              x.classList.toggle('selected', x === cb);
            });
            renderResultButtons(selectedChannel);
          });
        });

        submitBtn.addEventListener('click', async () => {
          errEl.classList.add('hidden');
          if (!selectedChannel) {
            errEl.textContent = '請先選擇聯絡管道';
            errEl.classList.remove('hidden');
            return;
          }
          if (!selectedResult) {
            errEl.textContent = '請選擇聯絡結果';
            errEl.classList.remove('hidden');
            return;
          }
          const memo = box.querySelector('#ct-memo').value.trim();

          await withButtonLock(
            submitBtn,
            async () => {
              const res = await api({
                action: 'act',
                id: c['單號'],
                '動作': '記錄聯絡',
                '資料': {
                  '管道': selectedChannel,
                  '結果': selectedResult,
                  '備註': memo
                }
              });
              if (!res.ok) {
                if (!res.handled) {
                  errEl.textContent = res.message;
                  errEl.classList.remove('hidden');
                }
                return;
              }
              finishModalDraft();
              closeModal();
              if (selectedResult === '已聯絡到') {
                showToast('已記錄「已聯絡到」，請接著結案或轉回店長', 'success');
              } else {
                showToast('聯絡紀錄已儲存', 'success');
              }
              await navigateToCase(c['單號']);
            },
            '處理中…'
          );
        });
      }
    );
  }

  // ===== 動作 Modal：補件完成／轉回店長（說明必填＋可加照片） =====

  function openNotePhotoModal(c, actionName, fieldLabel, placeholder) {
    nextDraftDesc = { type: 'note', caseId: c['單號'], action: actionName, label: fieldLabel, placeholder, title: actionName };
    const maxPhotos = Number(state.options['照片上限']) || 3;
    const picked = [];

    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(actionName)}（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>

      <div class="form-group">
        <label class="form-label" for="np-note">${escapeHtml(fieldLabel)}<span class="req">*</span></label>
        <textarea id="np-note" class="form-control" rows="4" placeholder="${escapeHtml(placeholder)}"></textarea>
      </div>

      <div class="form-group">
        <label class="form-label">附加照片（選填，最多 ${maxPhotos} 張）</label>
        <div class="photo-actions">
          <button type="button" id="np-camera-btn" class="btn btn-soft btn-sm">拍照</button>
          <button type="button" id="np-gallery-btn" class="btn btn-outline btn-sm">從相簿選擇</button>
        </div>
        <input id="np-camera-input" type="file" accept="image/*" capture="environment" class="hidden" />
        <input id="np-gallery-input" type="file" accept="image/*" multiple class="hidden" />
        <div id="np-photo-grid" class="photo-grid"></div>
      </div>

      <div id="np-error" class="form-error hidden"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="np-submit-btn" class="btn btn-primary">確認送出</button>
      </div>
    `,
      (box) => {
        const noteEl = box.querySelector('#np-note');
        const camInput = box.querySelector('#np-camera-input');
        const galInput = box.querySelector('#np-gallery-input');
        const gridEl = box.querySelector('#np-photo-grid');
        const errEl = box.querySelector('#np-error');
        const submitBtn = box.querySelector('#np-submit-btn');

        function renderPicked() {
          gridEl.innerHTML = picked
            .map(
              (p, i) => `
            <div class="photo-thumb-card">
              <img src="${p.dataUrl}" alt="附加照片 ${i + 1}" />
              <div class="photo-thumb-footer">
                <span>${formatBytes(p.bytes)}</span>
                <button type="button" class="photo-del-btn" data-del-i="${i}">刪除</button>
              </div>
            </div>
          `
            )
            .join('');
          gridEl.querySelectorAll('[data-del-i]').forEach((b) => {
            b.addEventListener('click', () => {
              picked.splice(Number(b.getAttribute('data-del-i')), 1);
              renderPicked();
            });
          });
        }

        async function addFiles(files) {
          errEl.classList.add('hidden');
          for (const f of Array.from(files || [])) {
            if (picked.length >= maxPhotos) {
              showToast(`最多附加 ${maxPhotos} 張照片`, 'error');
              break;
            }
            try {
              const comp = await compressImageFile(f);
              if (!comp) continue; // 取消編輯
              picked.push(comp);
              renderPicked();
            } catch (err) {
              errEl.textContent = err.message || '圖片壓縮失敗';
              errEl.classList.remove('hidden');
            }
          }
        }

        box._draftPhotos = { get: () => picked, set: (arr) => { picked.splice(0, picked.length, ...arr); renderPicked(); } };

        box.querySelector('#np-camera-btn').addEventListener('click', () => {
          camInput.value = '';
          camInput.click();
        });
        box.querySelector('#np-gallery-btn').addEventListener('click', () => {
          galInput.value = '';
          galInput.click();
        });
        camInput.addEventListener('change', (e) => addFiles(e.target.files));
        galInput.addEventListener('change', (e) => addFiles(e.target.files));

        submitBtn.addEventListener('click', async () => {
          errEl.classList.add('hidden');
          const note = noteEl.value.trim();
          if (!note) {
            errEl.textContent = `請填寫${fieldLabel}`;
            errEl.classList.remove('hidden');
            return;
          }

          await withButtonLock(
            submitBtn,
            async () => {
              const fileIds = [];
              for (let i = 0; i < picked.length; i++) {
                const p = picked[i];
                if (p.fileId) {
                  fileIds.push(p.fileId);
                  continue;
                }
                submitBtn.textContent = `上傳照片 ${i + 1}/${picked.length}…`;
                const upRes = await api({
                  action: 'upload',
                  mimeType: p.mimeType,
                  data: p.base64
                });
                if (!upRes.ok) {
                  if (!upRes.handled) {
                    errEl.textContent = upRes.message;
                    errEl.classList.remove('hidden');
                  }
                  return;
                }
                p.fileId = upRes.fileId;
                state.photoCache[upRes.fileId] = p.dataUrl;
                fileIds.push(upRes.fileId);
              }

              submitBtn.textContent = '處理中…';
              const payloadData = { '內部說明': note };
              if (fileIds.length > 0) payloadData['照片'] = fileIds;

              const res = await api({
                action: 'act',
                id: c['單號'],
                '動作': actionName,
                '資料': payloadData
              });
              if (!res.ok) {
                if (!res.handled) {
                  errEl.textContent = res.message;
                  errEl.classList.remove('hidden');
                }
                return;
              }
              finishModalDraft();
              closeModal();
              showToast(`已完成「${actionName}」`, 'success');
              await navigateToCase(c['單號']);
            },
            '處理中…'
          );
        });
      }
    );
  }

  // ===== 動作 Modal：結案（下拉選單＋二次確認視窗） =====

  function openCloseCaseModal(c) {
    nextDraftDesc = { type: 'close', caseId: c['單號'], title: '結案' };
    const closeTypes = state.options['結案類型'] || DEFAULT_OPTIONS['結案類型'];

    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">案件結案（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>

      <div id="close-step-1">
        <div class="form-group">
          <label class="form-label" for="close-type-select">選擇結案類型<span class="req">*</span></label>
          <select id="close-type-select" class="form-control">
            <option value="">— 請選擇結案類型 —</option>
            ${closeTypes.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
          </select>
        </div>
        <div id="close-err-1" class="form-error hidden"></div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-close-modal>取消</button>
          <button type="button" id="close-next-btn" class="btn btn-success">下一步</button>
        </div>
      </div>

      <div id="close-step-2" class="hidden">
        <div style="padding:14px; border-radius:10px; background:var(--warning-soft); border:1px solid var(--warning-border); margin-bottom:14px;">
          <div style="font-weight:800; color:var(--warning); margin-bottom:6px;">請再次確認結案</div>
          <div>單號：<strong class="mono">${escapeHtml(c['單號'])}</strong>（${escapeHtml(c['客人姓名'])}）</div>
          <div>結案類型：<strong id="close-confirm-type"></strong></div>
          <p class="form-hint" style="margin-top:8px;">確認後本單將移出待辦面板；若客人之後有追問，仍可透過查詢頁重開第 2 輪。</p>
        </div>
        <div id="close-err-2" class="form-error hidden"></div>
        <div class="modal-footer">
          <button type="button" id="close-prev-btn" class="btn btn-outline">回上一步</button>
          <button type="button" id="close-confirm-btn" class="btn btn-success">確定結案</button>
        </div>
      </div>
    `,
      (box) => {
        const selectEl = box.querySelector('#close-type-select');
        const step1 = box.querySelector('#close-step-1');
        const step2 = box.querySelector('#close-step-2');
        const err1 = box.querySelector('#close-err-1');
        const err2 = box.querySelector('#close-err-2');
        const confirmTypeEl = box.querySelector('#close-confirm-type');
        const confirmBtn = box.querySelector('#close-confirm-btn');

        box.querySelector('#close-next-btn').addEventListener('click', () => {
          err1.classList.add('hidden');
          const val = selectEl.value;
          if (!val) {
            err1.textContent = '請先選擇結案類型';
            err1.classList.remove('hidden');
            return;
          }
          confirmTypeEl.textContent = val;
          step1.classList.add('hidden');
          step2.classList.remove('hidden');
        });

        box.querySelector('#close-prev-btn').addEventListener('click', () => {
          err2.classList.add('hidden');
          step2.classList.add('hidden');
          step1.classList.remove('hidden');
        });

        confirmBtn.addEventListener('click', async () => {
          err2.classList.add('hidden');
          const closeType = selectEl.value;
          await withButtonLock(
            confirmBtn,
            async () => {
              const res = await api({
                action: 'act',
                id: c['單號'],
                '動作': '結案',
                '資料': { '結案類型': closeType }
              });
              if (!res.ok) {
                if (!res.handled) {
                  err2.textContent = res.message;
                  err2.classList.remove('hidden');
                }
                return;
              }
              finishModalDraft();
              closeModal();
              showToast(`案件 ${c['單號']} 已結案（${closeType}）`, 'success');
              await navigateToCase(c['單號']);
            },
            '處理中…'
          );
        });
      }
    );
  }

  // ===== 動作 Modal：轉客訂單（規格 3.6，二次確認） =====

  function openToOrderModal(c) {
    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">轉客訂單（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      <div style="padding:14px; border-radius:10px; background:var(--warning-soft); border:1px solid var(--warning-border); margin-bottom:14px;">
        <div style="font-weight:800; color:var(--warning); margin-bottom:6px;">客人決定訂購了嗎？</div>
        <div>確認後這張詢問單會<strong>結案</strong>（結案類型：轉客訂單），之後不能再轉回店長。</div>
        <p class="form-hint" style="margin-top:8px;">接下來畫面會出現「客訂資料」，按「複製客訂資料」貼到客訂單；輸入完再把客訂單號填回來。</p>
      </div>
      <div id="to-order-err" class="form-error hidden"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="to-order-confirm" class="btn btn-primary">確定轉客訂單</button>
      </div>
    `,
      (box) => {
        const errEl = box.querySelector('#to-order-err');
        const btn = box.querySelector('#to-order-confirm');
        btn.addEventListener('click', () => {
          errEl.classList.add('hidden');
          withButtonLock(btn, async () => {
            const res = await api({ action: 'act', id: c['單號'], '動作': '轉客訂單', '資料': {} });
            if (!res.ok) {
              if (!res.handled) {
                errEl.textContent = res.message;
                errEl.classList.remove('hidden');
              }
              return;
            }
            finishModalDraft();
            closeModal();
            showToast(`${c['單號']} 已轉客訂單，請複製客訂資料`, 'success');
            await navigateToCase(c['單號']);
          }, '處理中…');
        });
      }
    );
  }

  // ===== 動作 Modal：填客訂單號（可重填更正） =====

  function openOrderIdModal(c) {
    nextDraftDesc = { type: 'orderid', caseId: c['單號'], title: '填客訂單號' };
    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">${c['關聯單號'] ? '更正' : '填寫'}客訂單號（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>
      <div class="form-group">
        <label class="form-label" for="order-id-input">客訂單號<span class="req">*</span></label>
        <input id="order-id-input" class="form-control mono" type="text" autocomplete="off" autocapitalize="characters"
               placeholder="例：CS26120201" value="${escapeHtml(c['關聯單號'] || '')}" />
        <p class="form-hint">輸入客訂單後拿到的單號（C 開頭）。填錯可以再按一次更正，系統會留紀錄。</p>
      </div>
      <div id="order-id-err" class="form-error hidden"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="order-id-save" class="btn btn-primary">儲存</button>
      </div>
    `,
      (box) => {
        const input = box.querySelector('#order-id-input');
        const errEl = box.querySelector('#order-id-err');
        const btn = box.querySelector('#order-id-save');
        btn.addEventListener('click', () => {
          errEl.classList.add('hidden');
          const val = input.value.trim().toUpperCase().replace(/\s+/g, '');
          if (!val) {
            errEl.textContent = '請輸入客訂單號';
            errEl.classList.remove('hidden');
            return;
          }
          withButtonLock(btn, async () => {
            const res = await api({ action: 'act', id: c['單號'], '動作': '填客訂單號', '資料': { '客訂單號': val } });
            if (!res.ok) {
              if (!res.handled) {
                errEl.textContent = res.message;
                errEl.classList.remove('hidden');
              }
              return;
            }
            finishModalDraft();
            closeModal();
            showToast(`已記錄客訂單號 ${val}`, 'success');
            await navigateToCase(c['單號']);
          }, '儲存中…');
        });
      }
    );
  }

  // ===== 動作 Modal：修改基本資料（只送有改的欄位） =====

  function openEditCaseModal(c) {
    nextDraftDesc = { type: 'editcase', caseId: c['單號'], title: '修改基本資料' };
    const orig = {
      '客人姓名': c['客人姓名'] || '',
      '電話': c['電話'] || '',
      'Line': c['Line'] || '',
      '詢問商品': c['詢問商品'] || '',
      '詢問內容': c['詢問內容'] || ''
    };

    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">修改基本資料（${escapeHtml(c['單號'])}）</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>

      <div class="form-group">
        <label class="form-label" for="ed-name">客人姓名<span class="req">*</span></label>
        <input id="ed-name" type="text" class="form-control" value="${escapeHtml(orig['客人姓名'])}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="ed-phone">電話<span class="req">*</span></label>
        <input id="ed-phone" type="tel" inputmode="tel" class="form-control" value="${escapeHtml(orig['電話'])}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="ed-line">Line</label>
        <input id="ed-line" type="text" class="form-control" value="${escapeHtml(orig['Line'])}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="ed-product">詢問商品</label>
        <input id="ed-product" type="text" class="form-control" value="${escapeHtml(orig['詢問商品'])}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="ed-content">詢問內容<span class="req">*</span></label>
        <textarea id="ed-content" class="form-control" rows="4">${escapeHtml(orig['詢問內容'])}</textarea>
      </div>

      <div id="ed-error" class="form-error hidden"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="ed-submit-btn" class="btn btn-primary">儲存修改</button>
      </div>
    `,
      (box) => {
        const errEl = box.querySelector('#ed-error');
        const submitBtn = box.querySelector('#ed-submit-btn');

        submitBtn.addEventListener('click', async () => {
          errEl.classList.add('hidden');
          const next = {
            '客人姓名': box.querySelector('#ed-name').value.trim(),
            '電話': box.querySelector('#ed-phone').value.trim(),
            'Line': box.querySelector('#ed-line').value.trim(),
            '詢問商品': box.querySelector('#ed-product').value.trim(),
            '詢問內容': box.querySelector('#ed-content').value.trim()
          };

          if (!next['客人姓名'] || !next['電話'] || !next['詢問內容']) {
            errEl.textContent = '客人姓名、電話與詢問內容不可為空';
            errEl.classList.remove('hidden');
            return;
          }

          // 只收集有變動的欄位
          const changed = {};
          Object.keys(next).forEach((k) => {
            if (next[k] !== orig[k]) changed[k] = next[k];
          });

          if (Object.keys(changed).length === 0) {
            errEl.textContent = '尚未修改任何欄位';
            errEl.classList.remove('hidden');
            return;
          }

          await withButtonLock(
            submitBtn,
            async () => {
              const res = await api({
                action: 'act',
                id: c['單號'],
                '動作': '修改基本資料',
                '資料': changed
              });
              if (!res.ok) {
                if (!res.handled) {
                  errEl.textContent = res.message;
                  errEl.classList.remove('hidden');
                }
                return;
              }
              finishModalDraft();
              closeModal();
              showToast('基本資料已更新', 'success');
              await navigateToCase(c['單號']);
            },
            '處理中…'
          );
        });
      }
    );
  }

  // ===== 畫面 5：查詢案件 =====

  function renderSearchView() {
    state.view = 'search';
    state.currentCaseId = '';
    showBanner('');
    updateChrome();

    elMain.innerHTML = `
      <div class="narrow-container">
        <div class="detail-topbar">
          <button type="button" id="search-back-btn" class="btn btn-outline btn-sm">← 返回待辦</button>
          <h1 class="page-title">查詢本店案件</h1>
          <span style="width:80px;"></span>
        </div>

        <form id="search-form" class="card" novalidate>
          <div class="search-bar">
            <input
              id="search-q"
              type="search"
              class="form-control"
              placeholder="輸入單號、電話、客人姓名或商品關鍵字"
              value="${escapeHtml(state.searchQuery)}"
            />
            <button type="submit" id="search-submit-btn" class="btn btn-primary">查詢</button>
          </div>
          <div style="margin-top:12px;">
            <label class="checkbox-row">
              <input type="checkbox" id="search-include-closed" ${state.searchIncludeClosed ? 'checked' : ''} />
              <span>包含已結案與舊案</span>
            </label>
          </div>
          <div id="search-error" class="form-error hidden"></div>
        </form>

        <div id="search-results" style="margin-top:16px;"></div>
      </div>
    `;

    const qInput = document.getElementById('search-q');
    const closedCb = document.getElementById('search-include-closed');
    const submitBtn = document.getElementById('search-submit-btn');
    const errEl = document.getElementById('search-error');
    const resultsEl = document.getElementById('search-results');

    document.getElementById('search-back-btn').addEventListener('click', navigateToHome);

    function renderResultsList(list) {
      if (list === null) {
        resultsEl.innerHTML = `<div class="card empty-state">請輸入關鍵字或直接按「查詢」列出本店案件。</div>`;
        return;
      }
      if (list.length === 0) {
        resultsEl.innerHTML = `<div class="card empty-state">找不到符合條件的案件。</div>`;
        return;
      }
      resultsEl.innerHTML = `
        <div style="margin-bottom:10px; font-weight:700; color:var(--text-muted);">共找到 ${list.length} 筆案件（點選查看詳情）</div>
        <div class="todo-grid">
          ${list.map(renderCaseSummaryCard).join('')}
        </div>
      `;
      resultsEl.querySelectorAll('[data-open-case]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.backTarget = 'search';
          navigateToCase(btn.getAttribute('data-open-case'));
        });
      });
    }

    renderResultsList(state.searchResults);

    document.getElementById('search-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      state.searchQuery = qInput.value.trim();
      state.searchIncludeClosed = closedCb.checked;

      await withButtonLock(
        submitBtn,
        async () => {
          const res = await api({
            action: 'search',
            q: state.searchQuery,
            includeClosed: state.searchIncludeClosed
          });
          if (!res.ok) {
            if (!res.handled) {
              errEl.textContent = res.message;
              errEl.classList.remove('hidden');
            }
            return;
          }
          state.searchResults = Array.isArray(res.results) ? res.results : [];
          renderResultsList(state.searchResults);
        },
        '查詢中…'
      );
    });
  }

  // ===== 畫面 6：回報問題 Modal（所有登入後畫面右下角固定） =====

  function openReportModal() {
    nextDraftDesc = { type: 'report', title: '回報問題' };
    const viewName = state.view || 'home';
    const currentId = state.currentCaseId || '';

    openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">回報系統問題</h3>
        <button type="button" class="modal-close" data-close-modal aria-label="關閉">✕</button>
      </div>

      <p class="form-hint" style="margin-top:0; margin-bottom:14px;">
        系統將自動帶入目前畫面（<code>${escapeHtml(viewName)}</code>）${currentId ? `與單號（<code class="mono">${escapeHtml(currentId)}</code>）` : ''}。
      </p>

      <div class="form-group">
        <label class="form-label" for="rp-id">相關單號（選填）</label>
        <input id="rp-id" type="text" class="form-control mono" value="${escapeHtml(currentId)}" placeholder="若與特定詢問單有關可填寫單號" />
      </div>

      <div class="form-group">
        <label class="form-label" for="rp-content">問題描述<span class="req">*</span></label>
        <textarea id="rp-content" class="form-control" rows="4" placeholder="請描述遇到的情況，例如：按結案沒反應、照片傳不上去…"></textarea>
      </div>

      <div id="rp-error" class="form-error hidden"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-close-modal>取消</button>
        <button type="button" id="rp-submit-btn" class="btn btn-primary">送出回報</button>
      </div>
    `,
      (box) => {
        const idEl = box.querySelector('#rp-id');
        const contentEl = box.querySelector('#rp-content');
        const errEl = box.querySelector('#rp-error');
        const submitBtn = box.querySelector('#rp-submit-btn');

        contentEl.focus();

        submitBtn.addEventListener('click', async () => {
          errEl.classList.add('hidden');
          const content = contentEl.value.trim();
          const relatedId = idEl.value.trim();
          if (!content) {
            errEl.textContent = '請填寫問題描述';
            errEl.classList.remove('hidden');
            return;
          }

          await withButtonLock(
            submitBtn,
            async () => {
              const res = await api({
                action: 'report',
                id: relatedId,
                '內容': content,
                '畫面': viewName
              });
              if (!res.ok) {
                if (!res.handled) {
                  errEl.textContent = res.message;
                  errEl.classList.remove('hidden');
                }
                return;
              }
              finishModalDraft();
              closeModal();
              showToast(`已送出回報（編號：${res['回報編號'] || '已登錄'}）`, 'success');
            },
            '送出中…'
          );
        });
      }
    );
  }

  // ===== 全域事件與啟動流程 =====

  elBrandHome.addEventListener('click', () => {
    if (getSession()) navigateToHome();
  });

  elLogoutBtn.addEventListener('click', async () => {
    await withButtonLock(
      elLogoutBtn,
      async () => {
        const sess = getSession();
        if (sess) {
          await api({ action: 'logout' }, { ignoreExpired: true, ignoreDeviceInvalid: true });
        }
        clearSession();
        closeModal();
        renderLoginView('您已成功登出', 'info');
      },
      '登出中…'
    );
  });

  elFabReport.addEventListener('click', openReportModal);

  elModalRoot.addEventListener('click', (e) => {
    if (e.target === elModalRoot) dismissModal();
  });

  elLightboxClose.addEventListener('click', closeLightbox);
  elLightbox.addEventListener('click', (e) => {
    if (e.target === elLightbox) closeLightbox();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!elLightbox.classList.contains('hidden')) closeLightbox();
      else if (!elModalRoot.classList.contains('hidden')) dismissModal();
    }
  });

  // 註冊 PWA Service Worker（僅限 http/https，只快取靜態畫面檔案，不快取 API）
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // 應用程式啟動
  async function boot() {
    registerServiceWorker();
    bindIdleListeners();

    // 已登入時點了另一個單號連結（同一個分頁換網址）
    window.addEventListener('hashchange', () => {
      if (!getSession() || !state.homeLoaded) return;
      const id = takeDeepLinkCaseId();
      if (id) navigateToCase(id);
    });

    // 若網址帶 ?mock=1&mockDevice=1，自動啟用模擬裝置方便測試（不寫入 localStorage）
    if (state.isMock) {
      const params = new URLSearchParams(location.search);
      if (params.get('mockDevice') === '1') {
        state.mockDeviceToken = 'mock_zhongyou_tablet';
      } else if (params.get('mockDevice') === 'boss') {
        state.mockDeviceToken = 'mock_boss_device'; // 沒綁門市的裝置（店長、老闆用）
      }
    }

    // 若 sessionStorage 已有登入階段，直接載入待辦面板（一次 home 請求；過期會自動回登入頁）
    const existingSession = getSession();
    if (existingSession) {
      try {
        const savedIdle = Number(sessionStorage.getItem(IDLE_MINUTES_KEY));
        if (savedIdle > 0) state.idleMinutes = savedIdle;
      } catch (e) {
        // 忽略
      }
      resetIdleTimer();
      await navigateToHome();
      return;
    }

    // 尚未登入：檢查裝置並顯示登入頁或未登記說明
    await initDeviceAndLogin();
  }

  boot();
})();
