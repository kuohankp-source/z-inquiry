/**
 * 核心：日期、工作日、到期時間。
 * 一律用「台灣時間」計算（台灣沒有日光節約，固定 UTC+8），
 * 不依賴執行環境的時區，Apps Script 與本機測試結果一致。
 */

var Z_TZ_OFFSET_MS = 8 * 3600 * 1000;
var Z_DAY_MS = 86400000;

/** Date → 'YYYY-MM-DD'（台灣日期） */
function Z_ymd(d) {
  var t = Z_toDate(d);
  if (!t) throw new Error('日期看不懂：「' + d + '」');
  return new Date(t.getTime() + Z_TZ_OFFSET_MS).toISOString().slice(0, 10);
}

/** 台灣時間的「幾點」(0-23) */
function Z_hourOf(d) {
  return new Date(Z_toDate(d).getTime() + Z_TZ_OFFSET_MS).getUTCHours();
}

/** 'YYYY-MM-DD' + 時分秒（台灣時間）→ Date */
function Z_fromYmd(ymd, h, m, s) {
  var p = String(ymd).split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], h || 0, m || 0, s || 0) - Z_TZ_OFFSET_MS);
}

/** 該日 23:59:59（台灣時間） */
function Z_endOfDay(ymd) {
  return Z_fromYmd(ymd, 23, 59, 59);
}

function Z_addDaysYmd(ymd, n) {
  return Z_ymd(new Date(Z_fromYmd(ymd, 12).getTime() + n * Z_DAY_MS));
}

/** 0=日 1=一 … 6=六 */
function Z_weekday(ymd) {
  var p = String(ymd).split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
}

function Z_addHours(d, h) {
  return new Date(Z_toDate(d).getTime() + Number(h) * 3600000);
}

function Z_isDateObj(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

/**
 * 試算表讀出的值可能是 Date 或字串，統一成 Date。
 * 空值或看不懂的值回傳 null。沒有時區的字串（如 '2026-12-09 10:00'）一律當台灣時間。
 */
function Z_toDate(v) {
  if (v === null || v === undefined || v === '') return null;
  var d;
  if (Z_isDateObj(v)) d = new Date(v.getTime());
  else {
    var s = String(v).trim();
    var m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - Z_TZ_OFFSET_MS)
      : new Date(s);
  }
  return isNaN(d.getTime()) ? null : d;
}

/** 假日表列 → { 'YYYY-MM-DD': '休假' | '補班' }；類型空白視為休假 */
function Z_holidayMap(rows) {
  var map = {};
  (rows || []).forEach(function (r) {
    var raw = r['日期'];
    if (raw === undefined || raw === null || String(raw).trim() === '') return;
    var ymd;
    if (Z_isDateObj(raw)) ymd = Z_ymd(raw);
    else {
      var m = String(raw).trim().match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
      if (!m) throw new Error('假日表日期看不懂：「' + raw + '」');
      ymd = m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    }
    var type = String(r['類型'] === undefined || r['類型'] === null ? '' : r['類型']).trim();
    map[ymd] = type || '休假';
  });
  return map;
}

/** 工作日：假日表優先（休假→否、補班→是），表內沒有則看週一～週五 */
function Z_isWorkday(ymd, hmap) {
  var t = hmap && hmap[ymd];
  if (t === '休假') return false;
  if (t === '補班') return true;
  var w = Z_weekday(ymd);
  return w >= 1 && w <= 5;
}

/** 日曆天到期：進入日 + N 天的 23:59:59 */
function Z_dueCalendar(at, days) {
  return Z_endOfDay(Z_addDaysYmd(Z_ymd(at), Number(days)));
}

/** 工作日到期：從下一個工作日開始數第 N 個工作日的 23:59:59 */
function Z_dueWorkdays(at, n, hmap) {
  var y = Z_ymd(at), count = 0, guard = 0;
  n = Number(n);
  while (count < n) {
    y = Z_addDaysYmd(y, 1);
    if (Z_isWorkday(y, hmap)) count++;
    if (++guard > 400) throw new Error('假日表設定異常：400 天內找不到足夠的工作日');
  }
  return Z_endOfDay(y);
}

/**
 * 依系統設定的時限字串算到期時間。ctx = { hmap, shifts, closures, store }
 *   '2 工作日' / '2 天' / '當班次' → Date
 *   '沿用'、'依聯絡規則' → undefined（不在這裡改，沿用原值或由聯絡規則決定）
 *   空白 → null（無時限）
 */
function Z_dueFromRule(rule, at, ctx) {
  var s = String(rule === undefined || rule === null ? '' : rule).trim();
  if (s === '') return null;
  if (s === '沿用' || s === '依聯絡規則') return undefined;
  if (s === '當班次') return Z_shiftDeadline(at, ctx);
  var m = s.match(/^(\d+)\s*(工作日|天)$/);
  if (!m) throw new Error('時限格式看不懂：「' + s + '」（請寫「2 工作日」「2 天」「當班次」「沿用」或留空）');
  return m[2] === '工作日' ? Z_dueWorkdays(at, +m[1], ctx.hmap) : Z_dueCalendar(at, +m[1]);
}
