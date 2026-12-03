/**
 * 核心：前台 API（規格/API.md）。
 * 不直接碰 Google 服務，全部透過 env，Apps Script 與本機測試各自提供：
 *   env.store      ：core_flow 的 store 介面（另需 updateRow、allCases）
 *   env.knowledge  ：{ users(), devices() } 讀店面知識系統
 *   env.sessions   ：{ create(user, minutes) → token, get(token, minutes) → user|null（順便延長）, drop(token) }
 *   env.guard      ：{ blocked(key, limit), fail(key), reset(key) } 登入錯誤次數
 *   env.files      ：{ save(mime, base64) → fileId, read(fileId) → {mimeType, data} }
 *   env.notify     ：function(webhook設定名稱, 文字)
 *   env.now        ：Date（可省略）
 */

var Z_API_PUBLIC = ['device', 'login', 'track', 'track_act'];

function Z_api(req, env) {
  var action = String(req && req.action || '');
  var handler = Z_API_HANDLERS[action];
  if (!handler) throw Z_err('invalid', '不認得的動作：' + action);
  var now = env.now || new Date();
  var settings = env.store.settings();
  var ctx = { env: env, now: now, settings: settings, req: req };
  if (Z_API_PUBLIC.indexOf(action) < 0) {
    var user = env.sessions.get(String(req.session || ''), Z_idleMinutes(settings));
    if (!user) throw Z_err('session_expired', '閒置太久已自動登出，請重新登入');
    ctx.user = user;
    ctx.perms = Z_permsOf(env.store.table('權限'), user.role);
  }
  var out = handler(ctx);
  out.ok = true;
  return out;
}

/** 裝置清單有快取；找不到裝置時重讀一次（剛在知識系統登記的新裝置馬上能用） */
function Z_withFreshDevices(ctx, fn) {
  try { return fn(ctx.env.knowledge.devices()); }
  catch (e) {
    if (e.code !== 'device_invalid') throw e;
    return fn(ctx.env.knowledge.devices(true));
  }
}

function Z_idleMinutes(settings) {
  return Number(settings['閒置登出分鐘'] || 30);
}

function Z_iso(v) {
  var d = Z_toDate(v);
  return d ? d.toISOString() : '';
}

function Z_caseSummary(c, now) {
  return {
    單號: String(c.單號), 店別: String(c.店別), 是否測試單: c.是否測試單 === '是',
    客人姓名: String(c.客人姓名 || ''), 電話: String(c.電話 || ''), 詢問商品: String(c.詢問商品 || ''),
    目前狀態: String(c.目前狀態), 目前第幾輪: Number(c.目前第幾輪 || 1),
    到期時間: Z_iso(c.到期時間), 下次聯絡時間: Z_iso(c.下次聯絡時間), 建議下一步: String(c.建議下一步 || ''),
    逾時: Z_isOverdue(c, now), 建檔時間: Z_iso(c.建檔時間)
  };
}

/** 這個人看得到這張單嗎（門市只看本店） */
function Z_canSee(ctx, c) {
  return ctx.perms.indexOf('看三店案件') >= 0 || String(c.店別) === ctx.user.store;
}

function Z_mustSee(ctx, c) {
  if (!c) throw Z_err('invalid', '找不到這張單');
  if (!Z_canSee(ctx, c)) throw Z_err('forbidden', '只能看本店案件');
}

function Z_actor(ctx) {
  return { 人員代碼: ctx.user.code, 角色: ctx.user.role, 店別: ctx.user.store };
}

/**
 * 轉客訂單時給同事複製的客訂資料（試用期手動輸入客訂單；之後改成直接寫入）。
 * 只放客人與商品資訊，不放廠商紀錄。
 */
function Z_orderDraft(c, responses, storeRows) {
  var storeName = String(c.店別);
  (storeRows || []).forEach(function (r) { if (String(r['代碼']).trim() === storeName) storeName = String(r['名稱'] || storeName); });
  var round = Number(c.目前第幾輪 || 1);
  var pick = (responses || []).filter(function (r) { return r.第幾輪 === round && r.類型 === '挑選項'; }).pop();
  var lines = [
    '【詢問單轉客訂】',
    '詢問單號：' + c.單號,
    '店別：' + storeName,
    '客人姓名：' + (c.客人姓名 || ''),
    '電話：' + (c.電話 || ''),
    'Line：' + (c.Line || '（無）'),
    '商品：' + (c.詢問商品 || '（未填）')
  ];
  if (pick) lines.push('客人選擇：' + pick.選擇的選項 + (pick.意見 ? '（' + pick.意見 + '）' : ''));
  if (c.最新給客人的訊息) lines.push('店長答覆：' + c.最新給客人的訊息);
  lines.push('詢問內容：' + (c.詢問內容 || ''));
  lines.push('照片：' + Z_parseJson(c.照片連結, []).length + ' 張（在詢問單 ' + c.單號 + ' 裡）');
  return lines.join('\n');
}

/** 現在這個人對這張單可以按哪些動作（建檔與客人動作除外） */
function Z_allowedActions(c, ctx) {
  var store = ctx.env.store;
  var flow = store.table('流程');
  return flow.filter(function (t) {
    if (String(t['單據類型']).trim() !== String(c.單據類型)) return false;
    var action = String(t['動作']).trim();
    if (action === '建檔') return false;
    if (ctx.perms.indexOf(String(t['需要的權限']).trim()) < 0) return false;
    if (Z_splitList(t['可從哪些狀態']).indexOf(String(c.目前狀態)) < 0) return false;
    try {
      return Z_splitList(t['條件']).every(function (cond) { return Z_checkCondition(cond, c, ctx.settings, store); });
    } catch (e) { return false; }
  }).map(function (t) { return String(t['動作']).trim(); });
}

function Z_sortTodos(list) {
  return list.slice().sort(function (a, b) {
    if (a.逾時 !== b.逾時) return a.逾時 ? -1 : 1;
    var da = a.到期時間 || '9999', db = b.到期時間 || '9999';
    return da < db ? -1 : da > db ? 1 : 0;
  });
}

function Z_publicTemplates(rows) {
  return (rows || []).filter(function (r) { return r['啟用'] === '' || r['啟用'] === undefined || Z_truthy(r['啟用']); })
    .map(function (r) {
      return { id: String(r['編號'] || ''), 類別: String(r['類別']), 標題: String(r['標題'] || ''),
        內文: String(r['內文'] || ''), 使用次數: Number(r['使用次數'] || 0) };
    })
    .filter(function (t) { return t.id; })
    .sort(function (a, b) { return b.使用次數 - a.使用次數; });
}

/** 前台需要的選項（home 與 case 都附上，從通知連結直接開詳情也拿得到） */
function Z_frontOptions(s) {
  var open = Z_truthy(s['查詢頁對外開放']);
  return {
    結案類型: Z_splitList(s['門市可用結案類型']),
    聯絡結果: Z_CONTACT_RESULTS,
    照片上限: Number(s['照片上限'] || 3),
    紙本照片上限: Number(s['紙本照片上限'] || 2),
    廠商照片上限: Number(s['廠商照片上限'] || 8),
    封存天數: Number(s['封存天數'] || 60),
    店家名稱: String(s['店家名稱'] || '真田騎士用品'),
    確認訊息結尾: String(s['確認訊息結尾'] || '我們會盡快為您確認，有結果會立即通知您，謝謝！'),
    查詢頁對外開放: open,
    // 測試單在未開放時也要附網址，所以網址一律給；前台依「開放或測試單」決定要不要用
    查詢頁網址: String(s['查詢頁網址'] || '')
  };
}

function Z_rowsFor(store, table, id) {
  return store.table(table).filter(function (r) { return String(r['單號']) === String(id); });
}

/** 店長的四類常用回覆（規格 4.2.3） */
var Z_MANAGER_TEMPLATE_CATEGORIES = ['對廠商', '對門市（答覆）', '對門市（退回補件）', '對客人'];
var Z_MANAGER_TODO_STATES = ['待店長處理', '待詢問廠商', '等廠商回覆'];

/**
 * 店長／老闆首頁（規格 4.2.1、4.2.4）：
 *   todos：三店「待店長處理、待詢問廠商、等廠商回覆」
 *   hints：「客人已回應」（提示，門市會處理）
 *   board：所有運作中案件（有「看老闆面板」權限才給），逾時突顯由前台做
 */
function Z_managerHome(ctx) {
  var store = ctx.env.store;
  var open = store.openCases();
  var sum = function (c) { return Z_caseSummary(c, ctx.now); };
  var out = {
    now: ctx.now.toISOString(), user: ctx.user, perms: ctx.perms,
    todos: Z_sortTodos(open.filter(function (c) { return Z_MANAGER_TODO_STATES.indexOf(String(c.目前狀態)) >= 0; }).map(sum)),
    hints: Z_sortTodos(open.filter(function (c) { return String(c.目前狀態) === '客人已回應'; }).map(sum)),
    stores: store.table('店別').map(function (r) { return { code: String(r['代碼']), name: String(r['名稱'] || r['代碼']) }; }),
    templates: Z_publicTemplates(store.table('常用模組')).filter(function (t) {
      return ctx.perms.indexOf(Z_templatePerm(t.類別)) >= 0 || t.類別 === '門市提問';
    }),
    options: Z_frontOptions(ctx.settings)
  };
  if (ctx.perms.indexOf('看老闆面板') >= 0) out.board = Z_sortTodos(open.map(sum));
  // 到店值班用：三店的門市待辦（有門市操作權限才給）
  if (ctx.perms.indexOf('門市操作') >= 0) {
    var storeTodos = [];
    out.stores.forEach(function (s) {
      Z_storeTodos(open, s.code, ctx.now).forEach(function (c) { storeTodos.push(sum(c)); });
    });
    out.storeTodos = Z_sortTodos(storeTodos);
  }
  return out;
}

/** 依權限：常用模組各類別要什麼權限 */
function Z_templatePerm(category) {
  return category === '門市提問' ? '管理常用提問' : '管理常用回覆';
}

var Z_API_HANDLERS = {
  // 客人查詢頁（規格 4.3，實作在 core_track.js）
  track: function (ctx) { return Z_track(ctx); },
  track_act: function (ctx) { return Z_trackAct(ctx); },

  device: function (ctx) {
    return { device: Z_withFreshDevices(ctx, function (devices) {
      return Z_findDevice(devices, ctx.req.deviceToken, ctx.env.store.table('店別'));
    }) };
  },

  login: function (ctx) {
    var env = ctx.env, req = ctx.req;
    var key = 'login|' + String(req.deviceToken || '').slice(-16);
    var limit = Number(ctx.settings['登入錯誤上限'] || 5);
    if (env.guard.blocked(key, limit)) throw Z_err('login_locked', '密碼錯太多次，請 15 分鐘後再試');
    var r;
    try {
      var users = env.knowledge.users();
      r = Z_withFreshDevices(ctx, function (devices) {
        return Z_checkLogin({
          users: users, devices: devices,
          overrides: env.store.table('角色調整'), settings: ctx.settings, stores: env.store.table('店別')
        }, req.deviceToken, req.code, req.password);
      });
    } catch (e) {
      if (e.code === 'login_failed') env.guard.fail(key);
      throw e;
    }
    env.guard.reset(key);
    var minutes = Z_idleMinutes(ctx.settings);
    return {
      session: env.sessions.create(r.user, minutes), idleMinutes: minutes, user: r.user,
      perms: Z_permsOf(env.store.table('權限'), r.user.role)
    };
  },

  logout: function (ctx) {
    ctx.env.sessions.drop(String(ctx.req.session || ''));
    return {};
  },

  home: function (ctx) {
    if (ctx.perms.indexOf('看三店案件') >= 0) return Z_managerHome(ctx);
    var store = ctx.env.store, s = ctx.settings;
    var open = store.openCases().filter(function (c) { return Z_canSee(ctx, c); });
    var stores = ctx.user.store ? [ctx.user.store]
      : store.table('店別').map(function (r) { return String(r['代碼']); });
    var todos = [];
    stores.forEach(function (code) {
      Z_storeTodos(open, code, ctx.now).forEach(function (c) { todos.push(Z_caseSummary(c, ctx.now)); });
    });
    return {
      now: ctx.now.toISOString(), user: ctx.user, perms: ctx.perms, todos: Z_sortTodos(todos),
      templates: Z_publicTemplates(store.table('常用模組')).filter(function (t) { return t.類別 === '門市提問'; }),
      options: Z_frontOptions(s)
    };
  },

  search: function (ctx) {
    var q = String(ctx.req.q || '').trim().toLowerCase();
    var digits = q.replace(/[^\d]/g, '');
    var store = ctx.env.store;
    var pool = ctx.req.includeClosed ? store.allCases() : store.openCases();
    if (ctx.req.includeClosed) {
      pool = pool.concat(store.table(Z_ARCHIVE_PREFIX + '案件').map(function (c) {
        return Object.assign({ _archived: true }, c);
      }));
    }
    var list = pool
      .filter(function (c) { return Z_canSee(ctx, c); })
      .filter(function (c) {
        if (q === '') return true;
        if (String(c.單號).toLowerCase().indexOf(q) >= 0) return true;
        if (digits.length >= 3 && String(c.電話 || '').indexOf(digits) >= 0) return true;
        return (String(c.客人姓名 || '') + ' ' + String(c.詢問商品 || '') + ' ' + String(c.詢問內容 || ''))
          .toLowerCase().indexOf(q) >= 0;
      })
      .map(function (c) {
        var sm = Z_caseSummary(c, ctx.now);
        if (c._archived) sm.已封存 = true;
        return sm;
      })
      .sort(function (a, b) { return a.建檔時間 < b.建檔時間 ? 1 : a.建檔時間 > b.建檔時間 ? -1 : 0; })
      .slice(0, 50);
    return { results: list };
  },

  'case': function (ctx) {
    var store = ctx.env.store, id = String(ctx.req.id || '');
    var c = store.getCase(id);
    var archived = false;
    if (!c) {
      c = Z_getArchivedCase(store, id);
      archived = Boolean(c);
    }
    Z_mustSee(ctx, c);
    var T = function (name) { return archived ? Z_ARCHIVE_PREFIX + name : name; };
    var detail = Z_caseSummary(c, ctx.now);
    if (archived) detail.已封存 = true;
    detail.Line = String(c.Line || '');
    detail.詢問內容 = String(c.詢問內容 || '');
    detail.照片 = Z_parseJson(c.照片連結, []);
    detail.紙本照片 = Z_parseJson(c.紙本照片, []);
    detail.最新給客人的訊息 = String(c.最新給客人的訊息 || '');
    detail.本輪選項 = Z_parseJson(c.本輪選項, []);
    detail.結案類型 = String(c.結案類型 || '');
    detail.結案時間 = Z_iso(c.結案時間);
    detail.關聯單號 = String(c.關聯單號 || '');
    var backOffice = ctx.perms.indexOf('看三店案件') >= 0;
    var removed = Z_parseJson(c.已移除照片, []);
    if (backOffice) detail.已移除照片 = removed;
    var histRows = Z_rowsFor(store, T('處理紀錄'), id);
    var vendorRows = Z_rowsFor(store, T('廠商紀錄'), id);
    var out = {
      case: detail,
      history: histRows.map(function (r) {
        var versions = Z_parseJson(r['修改紀錄'], []);
        var h = { 第幾輪: Number(r['第幾輪']), 動作: String(r['動作']), 前狀態: String(r['前狀態'] || ''),
          後狀態: String(r['後狀態'] || ''), 內部說明: String(r['內部說明'] || ''),
          給客人的訊息: String(r['給客人的訊息'] || ''), 提供給客人的選項: Z_parseJson(r['提供給客人的選項'], []),
          附加照片: Z_parseJson(r['附加照片連結'], []).filter(function (f) { return backOffice || removed.indexOf(f) < 0; }),
          人員代碼: String(r['人員代碼'] || ''), 時間: Z_iso(r['時間']), 已修改: versions.length };
        if (backOffice && versions.length) h.修改紀錄 = versions;
        return h;
      }),
      contacts: Z_rowsFor(store, T('聯絡客人紀錄'), id).map(function (r) {
        return { 第幾輪: Number(r['第幾輪']), 管道: String(r['管道']), 結果: String(r['結果']),
          備註: String(r['備註'] || ''), 人員代碼: String(r['人員代碼'] || ''), 時間: Z_iso(r['時間']) };
      }),
      responses: Z_rowsFor(store, T('客人回應'), id).map(function (r) {
        return { 第幾輪: Number(r['第幾輪']), 類型: String(r['類型']), 選擇的選項: String(r['選擇的選項'] || ''),
          意見: String(r['意見'] || ''), 時間: Z_iso(r['時間']) };
      }),
      // 封存的單唯讀：不能重開、不能修改
      actions: archived ? [] : Z_allowedActions(c, ctx),
      editable: archived ? { history: [], vendor: [], photos: false } : Z_editRules(c, histRows, vendorRows, store, ctx.perms),
      options: Z_frontOptions(ctx.settings)
    };
    if (detail.結案類型 === '轉客訂單') out.orderDraft = Z_orderDraft(c, out.responses, store.table('店別'));
    if (ctx.perms.indexOf('看廠商細節') >= 0) {
      out.vendor = vendorRows.map(function (r) {
        var versions = Z_parseJson(r['修改紀錄'], []);
        return { 第幾輪: Number(r['第幾輪']), 類型: String(r['類型']), 廠商: String(r['廠商'] || ''),
          內容: String(r['內容'] || ''), 人員代碼: String(r['人員代碼'] || ''), 時間: Z_iso(r['時間']),
          照片: Z_parseJson(r['照片'], []), 已修改: versions.length, 修改紀錄: versions };
      });
    }
    return out;
  },

  act: function (ctx) {
    var req = ctx.req;
    var r;
    try {
      r = Z_doAction(ctx.env.store, { 單號: req.id, 動作: req.動作, 資料: req.資料 || {}, 操作者: Z_actor(ctx), now: ctx.now });
    } catch (e) {
      if (e.code) throw e;
      throw Z_err(/沒有權限|只能處理本店/.test(e.message) ? 'forbidden' : /忙碌/.test(e.message) ? 'busy' : 'invalid', e.message);
    }
    return { id: r.單號, case: Z_caseSummary(r.案件, ctx.now) };
  },

  /** 修改已送出的內容（規格 3.2.1） */
  edit: function (ctx) {
    var req = ctx.req;
    var c = ctx.env.store.getCase(String(req.id || ''));
    Z_mustSee(ctx, c);
    var r;
    try {
      r = Z_doEdit(ctx.env.store, { 單號: c.單號, 目標: req.目標, 序號: req.序號, 資料: req.資料 || {},
        操作者: Z_actor(ctx), perms: ctx.perms, now: ctx.now });
    } catch (e) {
      if (e.code) throw e;
      throw Z_err(/忙碌/.test(e.message) ? 'busy' : 'invalid', e.message);
    }
    return { id: r.單號, case: Z_caseSummary(r.案件, ctx.now) };
  },

  upload: function (ctx) {
    var canUpload = ['門市操作', '答覆', '退回補件'].some(function (p) { return ctx.perms.indexOf(p) >= 0; });
    if (!canUpload) throw Z_err('forbidden', '沒有權限上傳照片');
    var mime = String(ctx.req.mimeType || '');
    var data = String(ctx.req.data || '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw Z_err('invalid', '只接受 JPEG、PNG、WebP 照片');
    if (data === '' || data.length > 2800000) throw Z_err('invalid', '照片太大，請重新拍攝（上限約 2MB）');
    return { fileId: ctx.env.files.save(mime, data) };
  },

  photo: function (ctx) {
    var id = String(ctx.req.fileId || '');
    if (id === '') throw Z_err('invalid', '缺少照片編號');
    // 只能看自己看得到的案件裡的照片
    var store = ctx.env.store;
    var backOffice = ctx.perms.indexOf('看三店案件') >= 0;
    var caseHas = function (c) {
      if (!Z_canSee(ctx, c)) return false;
      if (Z_parseJson(c.照片連結, []).indexOf(id) >= 0) return true;
      if (Z_parseJson(c.紙本照片, []).indexOf(id) >= 0) return true;
      return backOffice && Z_parseJson(c.已移除照片, []).indexOf(id) >= 0;
    };
    var vendorHas = function (r) {
      if (Z_parseJson(r['照片'], []).indexOf(id) >= 0) return true;
      return Z_parseJson(r['修改紀錄'], []).some(function (ver) { return ((ver.舊 || {}).照片 || []).indexOf(id) >= 0; });
    };
    var canVendor = ctx.perms.indexOf('看廠商細節') >= 0;
    var ok = store.allCases().some(caseHas);
    // 廠商紀錄的照片：只有看得到廠商細節的人
    if (!ok && canVendor) ok = store.table('廠商紀錄').some(vendorHas);
    // 找不到再看封存表（舊案才會走到這裡）
    if (!ok) ok = store.table(Z_ARCHIVE_PREFIX + '案件').some(caseHas);
    if (!ok && canVendor) ok = store.table(Z_ARCHIVE_PREFIX + '廠商紀錄').some(vendorHas);
    if (!ok) throw Z_err('forbidden', '看不到這張照片');
    return ctx.env.files.read(id);
  },

  template: function (ctx) {
    var store = ctx.env.store, req = ctx.req;
    if (req.op === 'save' && String(req.類別 || '').trim() !== '門市提問' &&
        Z_MANAGER_TEMPLATE_CATEGORIES.indexOf(String(req.類別 || '').trim()) < 0) {
      throw Z_err('invalid', '常用文字的類別不對');
    }
    if (req.op === 'use') {
      var row = store.table('常用模組').filter(function (r) { return String(r['編號']) === String(req.id); })[0];
      if (!row) throw Z_err('invalid', '找不到這則常用文字');
      store.withLock(function () {
        store.updateRow('常用模組', '編號', String(req.id), { 使用次數: Number(row['使用次數'] || 0) + 1 });
      });
      return {};
    }
    if (req.op === 'save') {
      var category = String(req.類別 || '').trim();
      var title = String(req.標題 || '').trim();
      var body = String(req.內文 || '').trim();
      if (!category || !title || !body) throw Z_err('invalid', '請填寫標題和內文');
      if (ctx.perms.indexOf(Z_templatePerm(category)) < 0) throw Z_err('forbidden', '沒有權限新增這類常用文字');
      var t = store.withLock(function () {
        var max = 0;
        store.table('常用模組').forEach(function (r) {
          var n = parseInt(String(r['編號'] || '').replace(/^T/, ''), 10);
          if (n > max) max = n;
        });
        var rec = { 編號: 'T' + (max + 1), 類別: category, 標題: title, 內文: body, 建立者: ctx.user.code,
          建立時間: ctx.now, 使用次數: 0, 啟用: '是' };
        store.append('常用模組', rec);
        return rec;
      });
      return { template: { id: t.編號, 類別: t.類別, 標題: t.標題, 內文: t.內文, 使用次數: 0 } };
    }
    throw Z_err('invalid', '常用模組的 op 只能是 use 或 save');
  },

  report: function (ctx) {
    var store = ctx.env.store, req = ctx.req;
    var text = String(req.內容 || '').trim();
    if (text === '') throw Z_err('invalid', '請寫下遇到的問題');
    var rec = store.withLock(function () {
      var n = store.table('回報問題').length + 1;
      var r = { 回報編號: 'R' + ('000' + n).slice(-4), 時間: ctx.now, 店別: ctx.user.store,
        人員代碼: ctx.user.code, 相關單號: String(req.id || ''),
        問題內容: text + (req.畫面 ? '（畫面：' + req.畫面 + '）' : ''), 處理狀態: '未處理', 統整備註: '', 處理時間: '' };
      store.append('回報問題', r);
      return r;
    });
    try {
      ctx.env.notify('webhook_老闆', '🆘 **回報問題 ' + rec.回報編號 + '**（' + (ctx.user.storeName || '無店別') + ' ' +
        ctx.user.name + '）' + (rec.相關單號 ? ' 單號 ' + rec.相關單號 : '') + '\n' + text);
    } catch (e) { /* 通知失敗不影響回報 */ }
    return { 回報編號: rec.回報編號 };
  }
};
