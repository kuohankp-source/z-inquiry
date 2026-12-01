/**
 * Apps Script 專用：初始化試算表、每小時排程、Discord 發送、試算表選單。
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Z專案')
    .addItem('清除快取（改完設定後按）', 'Z_clearCache')
    .addItem('立刻檢查一次排程', 'Z_hourlyTick')
    .addItem('自我檢查（跑一張測試單後自動刪除）', 'Z_selfTest')
    .addSeparator()
    .addItem('初始化／補齊工作表', 'setupZ')
    .addItem('安裝每小時排程', 'Z_installTriggers')
    .addToUi();
}

/**
 * 建立所有工作表與欄名；空的表填入初始資料。
 * 可重複執行：已有資料不會被覆蓋；之後規格新增欄位，會補在最右邊。
 */
function setupZ() {
  var ss = Z_ss();
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  var made = [], added = [];
  Object.keys(Z_SCHEMA).forEach(function (name) {
    var head = Z_SCHEMA[name];
    var sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); made.push(name); }
    if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());

    var existing = sh.getRange(1, 1, 1, head.length).getValues()[0];
    head.forEach(function (h, i) {
      var cur = String(existing[i]).trim();
      if (cur === '') { added.push(name + '.' + h); return; }
      if (cur !== h) throw new Error('工作表「' + name + '」第 ' + (i + 1) + ' 欄應為「' + h + '」，目前是「' + cur + '」，請勿手動搬動欄位');
    });
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    Z_applyTextFormats(sh, name, 2);

    var seed = Z_SEED[name];
    if (seed && sh.getLastRow() < 2) {
      sh.getRange(2, 1, seed.length, seed[0].length).setNumberFormat('@')
        .setValues(seed.map(function (r) { return r.map(String); }));
    }
  });
  ['工作表1', 'Sheet1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  Z_clearCache();
  var msg = '完成。新建工作表：' + (made.join('、') || '（無）') +
    (made.length ? '' : '；補上欄位：' + (added.join('、') || '（無）'));
  Logger.log(msg);
  return msg;
}

/** 每小時觸發一次：到點且還沒發過的才發；每則訊息成功才記錄，失敗下個小時（容許延遲內）重試 */
function Z_hourlyTick() {
  var store = Z_sheetStore();
  var now = new Date();
  var settings = store.settings();
  var hmap = Z_holidayMap(store.table('假日'));

  // 先看這個小時有沒有排程；沒有就直接結束，不讀其他表（省額度）
  if (!Z_schedulesDue(now, settings, {}, hmap).length) return '這個小時沒有排程';

  return Z_withScriptLock(function () {
    var sent = {};
    Z_readLastRows('排程紀錄', 80).forEach(function (r) {
      var d = Z_isDateObj(r['日期']) ? Z_ymd(r['日期']) : String(r['日期']).trim();
      sent[Z_scheduleKey(r['排程'], d, Number(r['小時']))] = true;
    });
    var due = Z_schedulesDue(now, settings, sent, hmap);
    if (!due.length) return '排程都已發過';

    var cases = store.openCases();
    var stores = store.table('店別').map(function (r) { return { 代碼: r['代碼'], 名稱: r['名稱'] }; });
    var report = [];
    due.forEach(function (d) {
      var msgs = Z_buildMessages(d.名稱, cases, now, settings, stores, d.日期);
      if (!msgs.length) {
        store.append('排程紀錄', { 排程: d.名稱, 日期: d.日期, 小時: d.小時, 實際發送時間: now, 件數: 0, 備註: '0 件不發' });
        report.push(d.名稱 + '：0 件不發');
        return;
      }
      var failed = false;
      msgs.forEach(function (m) {
        var name = d.名稱 + '/' + m.webhook;
        if (sent[Z_scheduleKey(name, d.日期, d.小時)]) return; // 上次已發成功的頻道不重發
        var url = String(settings[m.webhook] || '').trim();
        var note;
        if (!url) note = '未設定 webhook，略過';
        else if (Z_sendDiscord(url, m.內容)) note = '已發';
        else { failed = true; report.push(name + '：發送失敗，下個小時重試'); return; }
        store.append('排程紀錄', { 排程: name, 日期: d.日期, 小時: d.小時, 實際發送時間: now, 件數: m.件數, 備註: note });
        report.push(name + '：' + note);
      });
      // 全部頻道都處理完，才標記整個排程完成
      if (!failed) store.append('排程紀錄', { 排程: d.名稱, 日期: d.日期, 小時: d.小時, 實際發送時間: now, 件數: msgs.length, 備註: '完成' });
    });
    Logger.log(report.join('\n'));
    return report.join('\n');
  });
}

/** 發 Discord；任何錯誤都回傳 false，不讓一個頻道出錯影響其他頻道 */
function Z_sendDiscord(url, text) {
  var parts = Z_chunk(text);
  for (var i = 0; i < parts.length; i++) {
    try {
      var res = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json',
        payload: JSON.stringify({ content: parts[i], allowed_mentions: { parse: [] } }),
        muteHttpExceptions: true
      });
      if (res.getResponseCode() >= 300) return false;
    } catch (e) {
      return false;
    }
    if (i < parts.length - 1) Utilities.sleep(600); // 避免 Discord 限流
  }
  return true;
}

/** 安裝（或重裝）每小時排程；只保留 1 個，省額度 */
function Z_installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'Z_hourlyTick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('Z_hourlyTick').timeBased().everyHours(1).create();
  return '已安裝每小時排程（Google 會在每小時的固定某分鐘執行）';
}
