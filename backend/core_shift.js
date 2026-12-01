/**
 * 核心：門市班次。
 * 班次表：名稱、開始、結束（例：早班 11:30～17:00、晚班 17:00～22:30）
 * 門市休業表：日期、店別（空白＝三店都休）、說明（過年、颱風等臨時休業）
 *
 * ctx = { shifts, closures, store }：shifts 由 Z_shifts() 產生、closures 由 Z_closureMap() 產生
 */

function Z_parseHM(s) {
  var m = String(s === undefined || s === null ? '' : s).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) throw new Error('班次時間看不懂：「' + s + '」（請寫成 11:30）');
  return Number(m[1]) * 60 + Number(m[2]);
}

function Z_shifts(rows) {
  var list = (rows || []).filter(function (r) { return String(r['名稱'] || '').trim() !== ''; })
    .map(function (r) {
      var s = { 名稱: String(r['名稱']).trim(), 開始: Z_parseHM(r['開始']), 結束: Z_parseHM(r['結束']) };
      if (s.結束 <= s.開始) throw new Error('班次「' + s.名稱 + '」結束時間要晚於開始時間');
      return s;
    })
    .sort(function (a, b) { return a.開始 - b.開始; });
  if (!list.length) throw new Error('班次表是空的');
  return list;
}

/** 門市休業表 → { 'YYYY-MM-DD': ['S','D'] 或 ['*'] } */
function Z_closureMap(rows) {
  var map = {};
  (rows || []).forEach(function (r) {
    var d = Z_holidayMap([{ 日期: r['日期'], 類型: '休假' }]);
    Object.keys(d).forEach(function (ymd) {
      var stores = Z_splitList(r['店別']);
      map[ymd] = (map[ymd] || []).concat(stores.length ? stores : ['*']);
    });
  });
  return map;
}

function Z_storeOpen(ymd, ctx) {
  var c = ctx.closures && ctx.closures[ymd];
  return !c || (c.indexOf('*') < 0 && c.indexOf(ctx.store) < 0);
}

function Z_minuteOfDay(d) {
  var t = new Date(Z_toDate(d).getTime() + Z_TZ_OFFSET_MS);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

function Z_atMinute(ymd, min) {
  return Z_fromYmd(ymd, Math.floor(min / 60), min % 60, 0);
}

/** 從 ymd（含）往後找第一個營業日 */
function Z_nextOpenDay(ymd, ctx) {
  for (var i = 0; i < 60; i++) {
    if (Z_storeOpen(ymd, ctx)) return ymd;
    ymd = Z_addDaysYmd(ymd, 1);
  }
  throw new Error('門市休業表設定異常：60 天內沒有營業日');
}

/**
 * 「當班次」到期：at 落在某一班內 → 那一班結束；
 * 落在班與班之間、開門前 → 下一班結束；打烊後或休業日 → 下一個營業日第一班結束。
 */
function Z_shiftDeadline(at, ctx) {
  var ymd = Z_ymd(at), m = Z_minuteOfDay(at), shifts = ctx.shifts;
  if (Z_storeOpen(ymd, ctx)) {
    for (var i = 0; i < shifts.length; i++) {
      if (m < shifts[i].結束) return Z_atMinute(ymd, shifts[i].結束);
    }
  }
  return Z_atMinute(Z_nextOpenDay(Z_addDaysYmd(ymd, 1), ctx), shifts[0].結束);
}

/** 隔天（下一個營業日）第一班的開始時間 */
function Z_nextDayFirstShift(at, ctx) {
  return Z_atMinute(Z_nextOpenDay(Z_addDaysYmd(Z_ymd(at), 1), ctx), ctx.shifts[0].開始);
}

/**
 * 依間隔設定算下一次時間：
 *   '隔天第一班' → 下一個營業日第一班開始；'13 小時' 或 13 → 加 13 小時
 */
function Z_nextTime(at, spec, ctx) {
  var s = String(spec === undefined || spec === null ? '' : spec).trim();
  if (s === '隔天第一班') return Z_nextDayFirstShift(at, ctx);
  var m = s.match(/^(\d+(?:\.\d+)?)\s*(小時)?$/);
  if (m) return Z_addHours(at, Number(m[1]));
  throw new Error('間隔看不懂：「' + s + '」（請寫「隔天第一班」或「13 小時」）');
}
