/**
 * 核心：客人查詢頁（規格 4.3）。不需要登入，用「單號＋完整手機號碼」驗證。
 * 回給客人的資料與內部隔離：不含照片、電話、內部說明、廠商紀錄、人員代碼。
 */

var Z_CUSTOMER_ACTIONS = ['已知悉', '挑選項'];

function Z_digits(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[^\d]/g, '');
}

/**
 * 驗證客人：回傳 { c, archived }；錯了記一次失敗。
 * 先驗證再看「查詢頁對外開放」，避免從錯誤訊息猜出單號存不存在。
 */
function Z_trackAuth(ctx) {
  var env = ctx.env, store = env.store;
  var id = String(ctx.req.id || '').trim().toUpperCase();
  var phone = Z_digits(ctx.req.phone);
  var key = 'track|' + id;
  var limit = Number(ctx.settings['查詢錯誤上限'] || 5);
  if (!id || !phone) throw Z_err('track_failed', '請輸入單號和手機號碼');
  if (env.guard.blocked(key, limit)) throw Z_err('login_locked', '輸入錯誤太多次，請 15 分鐘後再試');

  var c = store.getCase(id), archived = false;
  if (!c) {
    c = Z_getArchivedCase(store, id);
    archived = Boolean(c);
  }
  if (!c || phone.length < 8 || Z_digits(c.電話) !== phone) {
    env.guard.fail(key);
    throw Z_err('track_failed', '單號或手機號碼不正確');
  }
  env.guard.reset(key);
  if (!Z_truthy(ctx.settings['查詢頁對外開放']) && c.是否測試單 !== '是') {
    throw Z_err('not_open', '查詢功能尚未開放，進度請直接與門市聯絡');
  }
  return { c: c, archived: archived };
}

/** 進度條：設定「對外進度_類型」，每步可用「/」寫幾種說法；回傳 { 步驟, 位置 } */
function Z_trackProgress(status, settings, type) {
  var steps = Z_splitList(settings['對外進度_' + type] || settings['對外進度_Q'] || '').map(function (s) {
    return s.split('/').map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
  }).filter(function (a) { return a.length; });
  var pos = 0;
  steps.forEach(function (aliases, i) { if (aliases.indexOf(status) >= 0) pos = i; });
  return { 步驟: steps.map(function (a) { return a[0]; }), 位置: pos };
}

/** 客人看到的內容 */
function Z_trackView(ctx, c, archived) {
  var store = ctx.env.store, s = ctx.settings;
  var T = function (name) { return archived ? Z_ARCHIVE_PREFIX + name : name; };
  var type = String(c.單據類型 || 'Q');
  var state = archived ? Z_CLOSED : String(c.目前狀態);
  var status = Z_publicStatus(state, s, type);
  var prog = Z_trackProgress(status, s, type);
  var shop = store.table('店別').filter(function (r) { return String(r['代碼']) === String(c.店別); })[0] || {};
  var round = Number(c.目前第幾輪 || 1);

  var messages = Z_rowsFor(store, T('處理紀錄'), c.單號)
    .filter(function (r) { return String(r['給客人的訊息'] || '').trim() !== ''; })
    .map(function (r) { return { 第幾輪: Number(r['第幾輪']), 時間: Z_iso(r['時間']), 內容: String(r['給客人的訊息']) }; })
    .sort(function (a, b) { return a.時間 < b.時間 ? 1 : a.時間 > b.時間 ? -1 : 0; });

  var answered = Z_rowsFor(store, T('客人回應'), c.單號).filter(function (r) { return Number(r['第幾輪']) === round; })[0];

  var actions = [];
  if (!archived) {
    actions = Z_allowedActions(c, { env: ctx.env, settings: s, perms: Z_permsOf(store.table('權限'), '客人') })
      .filter(function (a) { return Z_CUSTOMER_ACTIONS.indexOf(a) >= 0; });
  }
  var shopName = String(shop['名稱'] || c.店別 || '');
  return {
    單號: String(c.單號), 單據類型: type, 是否測試單: c.是否測試單 === '是',
    店家名稱: String(s['店家名稱'] || ''), 門市: shopName ? shopName + '店' : '',
    門市電話: String(shop['電話'] || ''), 門市LINE: String(shop['LINE網址'] || ''),
    客人: Z_surname(c.客人姓名), 詢問商品: String(c.詢問商品 || ''),
    建檔日期: c.建檔時間 ? Z_ymd(Z_toDate(c.建檔時間)) : '',
    對外狀態: status, 進度: prog.步驟, 進度位置: prog.位置, 已結案: state === Z_CLOSED,
    訊息: messages,
    可執行: actions,
    選項: actions.indexOf('挑選項') >= 0 ? Z_parseJson(c.本輪選項, []) : [],
    已回應: answered ? { 類型: String(answered['類型']), 選項: String(answered['選擇的選項'] || ''), 意見: String(answered['意見'] || '') } : null
  };
}

function Z_track(ctx) {
  var a = Z_trackAuth(ctx);
  return { view: Z_trackView(ctx, a.c, a.archived) };
}

/** 客人在查詢頁按「已知悉」或挑選項 */
function Z_trackAct(ctx) {
  var a = Z_trackAuth(ctx);
  var action = String(ctx.req.動作 || '');
  if (a.archived || Z_CUSTOMER_ACTIONS.indexOf(action) < 0) throw Z_err('invalid', '這張單目前不能執行這個動作');
  var data = { 選項: String(ctx.req.選項 || '').trim(), 意見: String(ctx.req.意見 || '').trim().slice(0, 500) };
  try {
    Z_doAction(ctx.env.store, { 單號: a.c.單號, 動作: action, 資料: data, 操作者: { 角色: '客人', 人員代碼: '客人' }, now: ctx.now });
  } catch (e) {
    if (e.code) throw e;
    throw Z_err(/忙碌/.test(e.message) ? 'busy' : 'invalid', e.message);
  }
  return { view: Z_trackView(ctx, ctx.env.store.getCase(a.c.單號), false) };
}
