/**
 * Apps Script 專用：用試算表實作 core_flow.js 需要的 store 介面。
 * 固定資料（流程、權限、聯絡規則、假日、系統設定、店別、人員）用 CacheService 快取 6 小時；
 * 老闆在試算表改設定後，執行選單「Z專案 → 清除快取」立即生效。
 */

var Z_CACHED_TABLES = ['流程', '權限', '聯絡規則', '假日', '系統設定', '店別', '人員', '班次', '門市休業'];
var Z_CACHE_SEC = 21600;
var Z_GROW_ROWS = 500;

function Z_ss() { return SpreadsheetApp.getActive(); }

function Z_sheet(name) {
  var sh = Z_ss().getSheetByName(name);
  if (!sh) throw new Error('找不到工作表「' + name + '」，請先執行「Z專案 → 初始化／補齊工作表」');
  return sh;
}

function Z_rowHasData(r) {
  return r.some(function (x) { return String(x).trim() !== ''; });
}

function Z_rowsToObjects(head, values) {
  return values.filter(Z_rowHasData).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  });
}

/** 讀整張表 → 物件陣列（第一列是欄名） */
function Z_readRows(name) {
  var values = Z_sheet(name).getDataRange().getValues();
  var head = values.shift() || [];
  return Z_rowsToObjects(head, values);
}

/** 只讀最後 n 列（排程紀錄這種只會越來越長的表用） */
function Z_readLastRows(name, n) {
  var sh = Z_sheet(name), last = sh.getLastRow();
  if (last < 2) return [];
  var start = Math.max(2, last - n + 1);
  var head = Z_SCHEMA[name];
  return Z_rowsToObjects(head, sh.getRange(start, 1, last - start + 1, head.length).getValues());
}

function Z_rowFromObj(name, obj) {
  return Z_SCHEMA[name].map(function (h) {
    var v = obj[h];
    return v === undefined || v === null ? '' : v;
  });
}

/** 把純文字欄設成文字格式（電話開頭的 0、日期字串不會被轉掉） */
function Z_applyTextFormats(sh, name, fromRow) {
  var head = Z_SCHEMA[name];
  var n = sh.getMaxRows() - fromRow + 1;
  if (n < 1) return;
  (Z_TEXT_COLUMNS[name] || []).forEach(function (h) {
    var col = head.indexOf(h) + 1;
    if (col > 0) sh.getRange(fromRow, col, n, 1).setNumberFormat('@');
  });
}

/** 新增一列：寫在最後一列下面；列數不夠先加 500 列並設好文字格式 */
function Z_appendObj(name, obj) {
  var sh = Z_sheet(name);
  var row = sh.getLastRow() + 1;
  if (row > sh.getMaxRows()) {
    var oldMax = sh.getMaxRows();
    sh.insertRowsAfter(oldMax, Z_GROW_ROWS);
    Z_applyTextFormats(sh, name, oldMax + 1);
  }
  sh.getRange(row, 1, 1, Z_SCHEMA[name].length).setValues([Z_rowFromObj(name, obj)]);
}

function Z_cachedTable(name) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('Z_tbl_' + name);
  if (hit) return JSON.parse(hit);
  var rows = Z_readRows(name).map(function (r) {
    Object.keys(r).forEach(function (k) {
      if (!Z_isDateObj(r[k])) return;
      // 班次時間被試算表轉成時間格式時，取「時:分」；其他日期取「年-月-日」
      r[k] = (name === '班次') ? Utilities.formatDate(r[k], Z_ss().getSpreadsheetTimeZone(), 'HH:mm') : Z_ymd(r[k]);
    });
    return r;
  });
  try { cache.put('Z_tbl_' + name, JSON.stringify(rows), Z_CACHE_SEC); } catch (e) { /* 太大就不快取 */ }
  return rows;
}

function Z_clearCache() {
  CacheService.getScriptCache().removeAll(Z_CACHED_TABLES.map(function (n) { return 'Z_tbl_' + n; }));
}

function Z_withScriptLock(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('系統忙碌中，請稍後再試一次');
  try {
    var result = fn();
    SpreadsheetApp.flush(); // 放鎖前確實寫入，下一個人才讀得到
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 把這些單號在 5 張表的列搬到「封存_表名」（規格 5 封存）。呼叫端要先拿到鎖。
 * 每張表：先寫進封存表，再把原表剩下的列一次寫回（整理掉空白列）。
 * 中途失敗下次重跑：封存表已經有的單號不再重複寫入。
 * 回傳每張表搬了幾列。
 */
function Z_archiveMove(ids) {
  var set = {};
  ids.forEach(function (id) { set[String(id).trim()] = true; });
  var moved = {};
  Z_ARCHIVE_TABLES.forEach(function (name) {
    var sh = Z_sheet(name), w = Z_SCHEMA[name].length, last = sh.getLastRow();
    moved[name] = 0;
    if (last < 2) return;
    var vals = sh.getRange(2, 1, last - 1, w).getValues();
    var move = [], keep = [];
    vals.forEach(function (r) {
      if (set[String(r[0]).trim()]) move.push(r);
      else if (Z_rowHasData(r)) keep.push(r);
    });
    if (!move.length) return;

    var ar = Z_sheet(Z_ARCHIVE_PREFIX + name);
    var aLast = ar.getLastRow();
    var already = {};
    if (aLast >= 2) ar.getRange(2, 1, aLast - 1, 1).getValues().forEach(function (r) { already[String(r[0]).trim()] = true; });
    var add = move.filter(function (r) { return !already[String(r[0]).trim()]; });
    if (add.length) {
      var need = aLast + add.length;
      if (need > ar.getMaxRows()) {
        var oldMax = ar.getMaxRows();
        ar.insertRowsAfter(oldMax, need - oldMax + Z_GROW_ROWS);
        Z_applyTextFormats(ar, Z_ARCHIVE_PREFIX + name, oldMax + 1);
      }
      ar.getRange(aLast + 1, 1, add.length, w).setValues(add);
    }
    SpreadsheetApp.flush(); // 確定封存表寫好了，才動原表

    sh.getRange(2, 1, last - 1, w).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, w).setValues(keep);
    moved[name] = move.length;
  });
  return moved;
}

function Z_sheetStore() {
  return {
    withLock: Z_withScriptLock,
    settings: function () {
      var m = {};
      Z_cachedTable('系統設定').forEach(function (r) { m[String(r['設定名稱']).trim()] = r['值']; });
      return m;
    },
    table: function (name) {
      // 封存表還沒建（老闆還沒執行初始化）時當作空的，不讓查詢出錯
      if (name.indexOf(Z_ARCHIVE_PREFIX) === 0 && !Z_ss().getSheetByName(name)) return [];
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
      // 搜尋整個單號欄（就算有人手動排序過也不會漏看）；封存表也看，避免撞號
      var ids = [];
      ['案件', Z_ARCHIVE_PREFIX + '案件'].forEach(function (name) {
        var sh = Z_ss().getSheetByName(name);
        if (!sh) return;
        sh.getRange('A:A').createTextFinder(prefix).findAll().forEach(function (r) {
          var id = String(r.getValue());
          if (id.indexOf(prefix) === 0) ids.push(id);
        });
      });
      return ids;
    },
    archiveCases: Z_archiveMove,
    insertCase: function (obj) { Z_appendObj('案件', obj); },
    updateCase: function (obj) {
      if (!obj._row) throw new Error('更新案件缺少列號');
      Z_sheet('案件').getRange(obj._row, 1, 1, Z_SCHEMA['案件'].length).setValues([Z_rowFromObj('案件', obj)]);
    },
    append: function (name, obj) { Z_appendObj(name, obj); },
    contactRecords: function (id, round) {
      return Z_readRows('聯絡客人紀錄').filter(function (r) {
        return String(r['單號']) === String(id) && Number(r['第幾輪']) === Number(round);
      });
    },
    openCases: function () {
      return Z_readRows('案件').filter(function (c) { return c['目前狀態'] !== Z_CLOSED; });
    },
    allCases: function () {
      return Z_readRows('案件');
    },
    /** 找 keyCol 等於 keyVal 的那一列，只改 patch 裡的欄位 */
    /** 更新某張單在該表的第 n 筆（照試算表順序，第一欄是單號） */
    updateNthFor: function (name, id, n, patch) {
      var sh = Z_sheet(name), head = Z_SCHEMA[name];
      var hits = sh.getRange(1, 1, sh.getMaxRows(), 1).createTextFinder(String(id)).matchEntireCell(true).findAll()
        .filter(function (r) { return r.getRow() > 1; })
        .sort(function (a, b) { return a.getRow() - b.getRow(); });
      var hit = hits[Number(n)];
      if (!hit) throw new Error('找不到 ' + name + ' 第 ' + (Number(n) + 1) + ' 筆');
      Object.keys(patch).forEach(function (k) {
        var col = head.indexOf(k) + 1;
        if (col > 0) sh.getRange(hit.getRow(), col).setValue(patch[k]);
      });
    },
    updateRow: function (name, keyCol, keyVal, patch) {
      var sh = Z_sheet(name), head = Z_SCHEMA[name];
      var col = head.indexOf(keyCol) + 1;
      var hit = sh.getRange(1, col, sh.getMaxRows(), 1).createTextFinder(String(keyVal)).matchEntireCell(true).findNext();
      if (!hit || hit.getRow() === 1) throw new Error('找不到 ' + keyCol + '＝' + keyVal);
      Object.keys(patch).forEach(function (k) {
        var c = head.indexOf(k) + 1;
        if (c > 0) sh.getRange(hit.getRow(), c).setValue(patch[k]);
      });
      if (Z_CACHED_TABLES.indexOf(name) >= 0) Z_clearCache();
    }
  };
}
