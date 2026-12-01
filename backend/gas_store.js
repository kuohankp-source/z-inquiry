/**
 * Apps Script 專用：用試算表實作 core_flow.js 需要的 store 介面。
 * 固定資料（流程、權限、聯絡規則、假日、系統設定、店別、人員）用 CacheService 快取 6 小時；
 * 老闆在試算表改設定後，執行選單「Z專案 → 清除快取」立即生效。
 */

var Z_CACHED_TABLES = ['流程', '權限', '聯絡規則', '假日', '系統設定', '店別', '人員'];
var Z_CACHE_SEC = 21600;

function Z_ss() { return SpreadsheetApp.getActive(); }

function Z_sheet(name) {
  var sh = Z_ss().getSheetByName(name);
  if (!sh) throw new Error('找不到工作表「' + name + '」，請先執行 setupZ');
  return sh;
}

/** 讀整張表 → 物件陣列（第一列是欄名） */
function Z_readRows(name) {
  var values = Z_sheet(name).getDataRange().getValues();
  var head = values.shift() || [];
  return values.filter(function (r) { return r.join('') !== ''; }).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  });
}

function Z_rowFromObj(name, obj) {
  var textCols = Z_TEXT_COLUMNS[name] || [];
  return Z_SCHEMA[name].map(function (h) {
    var v = obj[h];
    if (v === undefined || v === null) return '';
    // 純文字欄：前面加 ' 讓試算表當文字存（電話的 0、日期字串不會被轉掉）
    if (textCols.indexOf(h) >= 0 && typeof v === 'string' && v !== '' && v.charAt(0) !== "'") return "'" + v;
    return v;
  });
}

function Z_cachedTable(name) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('Z_tbl_' + name);
  if (hit) return JSON.parse(hit);
  var rows = Z_readRows(name).map(function (r) {
    Object.keys(r).forEach(function (k) { if (r[k] instanceof Date) r[k] = Z_ymd(r[k]); });
    return r;
  });
  try { cache.put('Z_tbl_' + name, JSON.stringify(rows), Z_CACHE_SEC); } catch (e) { /* 太大就不快取 */ }
  return rows;
}

function Z_clearCache() {
  CacheService.getScriptCache().removeAll(Z_CACHED_TABLES.map(function (n) { return 'Z_tbl_' + n; }));
}

function Z_sheetStore() {
  return {
    withLock: function (fn) {
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try { return fn(); } finally { lock.releaseLock(); }
    },
    settings: function () {
      var m = {};
      Z_cachedTable('系統設定').forEach(function (r) { m[String(r['設定名稱']).trim()] = r['值']; });
      return m;
    },
    table: function (name) {
      return Z_CACHED_TABLES.indexOf(name) >= 0 ? Z_cachedTable(name) : Z_readRows(name);
    },
    getCase: function (id) {
      var sh = Z_sheet('案件');
      var hit = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
      if (!hit || hit.getRow() === 1) return null;
      var head = Z_SCHEMA['案件'];
      var vals = sh.getRange(hit.getRow(), 1, 1, head.length).getValues()[0];
      var o = { _row: hit.getRow() };
      head.forEach(function (h, i) { o[h] = vals[i]; });
      return o;
    },
    caseIdsWithPrefix: function (prefix) {
      var sh = Z_sheet('案件');
      var last = sh.getLastRow();
      if (last < 2) return [];
      // 新單都在最下面，只看最後 300 列就夠（同一天同一店不會超過）
      var start = Math.max(2, last - 299);
      return sh.getRange(start, 1, last - start + 1, 1).getValues()
        .map(function (r) { return String(r[0]); })
        .filter(function (id) { return id.indexOf(prefix) === 0; });
    },
    insertCase: function (obj) {
      Z_sheet('案件').appendRow(Z_rowFromObj('案件', obj));
    },
    updateCase: function (obj) {
      if (!obj._row) throw new Error('更新案件缺少列號');
      Z_sheet('案件').getRange(obj._row, 1, 1, Z_SCHEMA['案件'].length).setValues([Z_rowFromObj('案件', obj)]);
    },
    append: function (name, obj) {
      Z_sheet(name).appendRow(Z_rowFromObj(name, obj));
    },
    contactRecords: function (id, round) {
      return Z_readRows('聯絡客人紀錄').filter(function (r) {
        return String(r['單號']) === String(id) && Number(r['第幾輪']) === Number(round);
      });
    },
    openCases: function () {
      return Z_readRows('案件').filter(function (c) { return c['目前狀態'] !== Z_CLOSED; });
    }
  };
}
