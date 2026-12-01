/**
 * Apps Script 專用：初始化試算表、每小時排程、Discord 發送、試算表選單。
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Z專案')
    .addItem('清除快取（改完設定後按）', 'Z_clearCache')
    .addItem('立刻檢查一次排程', 'Z_hourlyTick')
    .addSeparator()
    .addItem('初始化／補齊工作表', 'setupZ')
    .addItem('安裝每小時排程', 'Z_installTriggers')
    .addToUi();
}

/**
 * 建立所有工作表與欄名；空的表填入初始資料。可重複執行，不會覆蓋既有資料。
 */
function setupZ() {
  var ss = Z_ss();
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  var made = [];
  Object.keys(Z_SCHEMA).forEach(function (name) {
    var head = Z_SCHEMA[name];
    var sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); made.push(name); }
    var cur = sh.getRange(1, 1, 1, head.length).getValues()[0];
    if (cur.join('') === '') {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      // 已有欄名：補上缺少的欄（往右加），不動既有欄
      var existing = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
      head.forEach(function (h, i) {
        if (existing[i] !== h) throw new Error('工作表「' + name + '」第 ' + (i + 1) + ' 欄應為「' + h + '」，目前是「' + existing[i] + '」');
      });
    }
    // 純文字欄：避免電話開頭的 0 被吃掉、「10,16」被當成數字
    (Z_TEXT_COLUMNS[name] || []).forEach(function (h) {
      var col = head.indexOf(h) + 1;
      if (col > 0) sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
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
  return '完成。新建工作表：' + (made.join('、') || '（無）');
}

/** 每小時觸發一次：到點且今天還沒發過的排程才發 */
function Z_hourlyTick() {
  var store = Z_sheetStore();
  var now = new Date();
  var settings = store.settings();
  var hmap = Z_holidayMap(store.table('假日'));
  var today = Z_ymd(now);

  var sent = {};
  Z_readRows('排程紀錄').forEach(function (r) {
    var d = r['日期'] instanceof Date ? Z_ymd(r['日期']) : String(r['日期']);
    if (d === today) sent[Z_scheduleKey(r['排程'], d, Number(r['小時']))] = true;
  });

  var due = Z_schedulesDue(now, settings, sent, hmap);
  if (!due.length) return '沒有要發的排程';

  var cases = store.openCases();
  var stores = store.table('店別').map(function (r) { return { 代碼: r['代碼'], 名稱: r['名稱'] }; });
  var report = [];
  due.forEach(function (d) {
    var msgs = Z_buildMessages(d.名稱, cases, now, settings, stores);
    var notes = [];
    msgs.forEach(function (m) {
      var url = String(settings[m.webhook] || '').trim();
      if (!url) { notes.push(m.webhook + ' 未設定'); return; }
      notes.push(m.webhook + (Z_sendDiscord(url, m.內容) ? ' 已發' : ' 失敗'));
    });
    store.append('排程紀錄', {
      排程: d.名稱, 日期: today, 小時: d.小時, 實際發送時間: now,
      件數: msgs.length, 備註: notes.join('；') || '0 件不發'
    });
    report.push(d.名稱 + '：' + (notes.join('；') || '0 件不發'));
  });
  return report.join('\n');
}

function Z_sendDiscord(url, text) {
  var ok = true;
  Z_chunk(text).forEach(function (part) {
    var res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ content: part, allowed_mentions: { parse: [] } }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 300) ok = false;
  });
  return ok;
}

/** 安裝（或重裝）每小時排程；只保留 1 個，省額度 */
function Z_installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'Z_hourlyTick') ScriptApp.deleteTrigger(t);
  });
  var b = ScriptApp.newTrigger('Z_hourlyTick').timeBased().everyHours(1);
  try { b.nearMinute(1).create(); } catch (e) { ScriptApp.newTrigger('Z_hourlyTick').timeBased().everyHours(1).create(); }
  return '已安裝每小時排程';
}
