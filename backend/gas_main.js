/**
 * Apps Script 專用：初始化試算表、每小時排程、Discord 發送、試算表選單。
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Z專案')
    .addItem('清除快取（改完設定後按）', 'Z_clearCache')
    .addItem('立刻檢查一次通知排程', 'Z_hourlyTickMenu')
    .addItem('發測試訊息到 Discord（確認 webhook）', 'Z_testDiscord')
    .addItem('自我檢查（跑一張測試單後自動刪除）', 'Z_selfTest')
    .addSeparator()
    .addItem('初始化／補齊工作表', 'setupZ')
    .addItem('安裝排程（每小時通知＋每週封存）', 'Z_installTriggers')
    .addItem('立刻執行一次封存', 'Z_archiveNow')
    .addToUi();
}

/**
 * 已停用的工作表：只有在裡面沒有新增資料時才自動刪除，否則停下來請老闆處理。
 * 人員 → 改讀店面知識系統 users（例外寫在「角色調整」）；裝置 → 改讀店面知識系統 devices。
 */
var Z_RETIRED_SHEETS = { '人員': 3, '裝置': 1 };

/** 這些表的初始資料若有新項目（依第一欄），補到最下面，不動既有的列 */
var Z_SEED_TOP_UP = ['系統設定', '權限', '流程'];

/**
 * 建立所有工作表與欄名；空的表填入初始資料。
 * 可重複執行：已有資料不會被覆蓋；之後規格新增欄位，會補在最右邊；新增的設定項目補在最下面。
 */
function setupZ() {
  var ss = Z_ss();
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  var made = [], added = [], removed = [], topped = [];

  Object.keys(Z_RETIRED_SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    if (sh.getLastRow() > Z_RETIRED_SHEETS[name]) {
      throw new Error('工作表「' + name + '」已停用，但裡面有新資料，請確認後手動刪除這個分頁再執行一次');
    }
    ss.deleteSheet(sh);
    removed.push(name);
  });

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
    if (!seed) return;
    var rows = seed;
    if (sh.getLastRow() >= 2 && Z_SEED_TOP_UP.indexOf(name) >= 0) {
      var keyCols = name === '流程' ? 2 : 1;
      var have = {};
      sh.getRange(2, 1, sh.getLastRow() - 1, keyCols).getValues().forEach(function (r) { have[r.join('|')] = true; });
      rows = seed.filter(function (r) { return !have[r.slice(0, keyCols).map(String).join('|')]; });
      rows.forEach(function (r) { topped.push(name + '.' + r[keyCols - 1]); });
    } else if (sh.getLastRow() >= 2) {
      rows = [];
    }
    if (rows.length) {
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setNumberFormat('@')
        .setValues(rows.map(function (r) { return r.map(String); }));
    }
  });

  ['工作表1', 'Sheet1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  // v1.2 調整：轉回店長的條件「未作廢」→「可重開」（轉客訂單的單也不能重開）
  Z_clearCache();
  var fixStore = Z_sheetStore();
  fixStore.table('流程').forEach(function (r) {
    if (String(r['單據類型']).trim() === 'Q' && String(r['動作']).trim() === '轉回店長' && String(r['條件']).trim() === '未作廢') {
      Z_migrateFlowCondition('轉回店長', '可重開');
      topped.push('流程.轉回店長 條件改為可重開');
    }
  });

  // 2026-12-03：帽款照片改選填（必填欄位拿掉「照片」），改成必附紙本詢問單照片
  if (Z_migrateFlowRequired('建檔', '照片')) topped.push('流程.建檔 帽款照片改選填');
  if (Z_migrateFlowRequired('建檔', '紙本照片', true)) topped.push('流程.建檔 紙本照片必附');

  // 照片資料夾（老闆的雲端硬碟，私人）
  Z_clearCache();
  var folderNote = Z_ensurePhotoFolder();
  Z_clearCache();

  var msg = '完成。\n新建工作表：' + (made.join('、') || '（無）') +
    '\n移除停用工作表：' + (removed.join('、') || '（無）') +
    '\n補上新設定：' + (topped.join('、') || '（無）') +
    '\n照片資料夾：' + folderNote;
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert('初始化完成', msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* 編輯器執行時沒有畫面 */ }
  return msg;
}

/** 沒有照片資料夾就建一個，把 ID 寫回系統設定 */
function Z_ensurePhotoFolder() {
  var store = Z_sheetStore();
  var id = String(store.settings()['照片資料夾ID'] || '').trim();
  if (id) {
    try { return DriveApp.getFolderById(id).getName() + '（已存在）'; } catch (e) { /* 找不到就重建 */ }
  }
  var folder = DriveApp.createFolder('Z專案 詢問單照片（請勿分享）');
  store.updateRow('系統設定', '設定名稱', '照片資料夾ID', { 值: folder.getId() });
  return folder.getName() + '（新建立）';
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
/** 選單版：跑一次排程檢查，並把結果跳出來給老闆看 */
function Z_hourlyTickMenu() {
  var r = Z_hourlyTick();
  if (r === '這個小時沒有排程') {
    var s = Z_sheetStore().settings();
    r = '現在不在發送時間內，所以沒有發。' + '\n' + '\n' + '發送時間（整點，晚到 ' + (s['發送容許延遲小時'] || 2) + ' 小時內都會補發）：' + '\n' +
      '・門市待辦：' + (s['發送時間_門市'] || '') + ' 點' + '\n' +
      '・店長待問廠商（工作日）：' + (s['發送時間_店長廠商'] || '') + ' 點' + '\n' +
      '・店長總結：' + (s['發送時間_店長總結'] || '') + ' 點' + '\n' + '\n' +
      '想馬上確認 Discord 收不收得到，請按「發測試訊息到 Discord」。';
  }
  try { SpreadsheetApp.getUi().alert('通知排程', r || '完成', SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* 觸發器執行時沒有畫面 */ }
  return r;
}

/** 對每個有填 webhook 的頻道發一則測試訊息，回報哪些成功（不寫排程紀錄、不影響正式排程） */
function Z_testDiscord() {
  Z_clearCache();
  var store = Z_sheetStore(), s = store.settings();
  var names = {};
  store.table('店別').forEach(function (r) { names['webhook_' + r['代碼']] = r['名稱'] + '門市'; });
  names['webhook_店長'] = '店長'; names['webhook_老闆'] = '老闆';
  var lines = [];
  Object.keys(names).forEach(function (key) {
    var url = String(s[key] || '').trim();
    if (!url) { lines.push('・' + names[key] + '：沒填 webhook，略過'); return; }
    if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(url)) { lines.push('・' + names[key] + '：網址看起來不是 Discord webhook，請重新複製'); return; }
    var ok = Z_sendDiscord(url, '✅ Z專案測試訊息：這裡是「' + names[key] + '」的通知頻道，收到代表設定成功。');
    lines.push('・' + names[key] + '：' + (ok ? '已發出' : '發送失敗（webhook 可能被刪除或網址不完整）'));
  });
  var msg = lines.join('\n');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert('Discord 測試', msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* 編輯器執行時沒有畫面 */ }
  return msg;
}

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

/** 安裝（或重裝）排程：每小時通知、每週封存各 1 個，省額度 */
function Z_installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'Z_hourlyTick' || fn === 'Z_weeklyArchive') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('Z_hourlyTick').timeBased().everyHours(1).create();
  Z_clearCache();
  var sch = Z_archiveSchedule(Z_sheetStore().settings());
  var days = [ScriptApp.WeekDay.SUNDAY, ScriptApp.WeekDay.MONDAY, ScriptApp.WeekDay.TUESDAY, ScriptApp.WeekDay.WEDNESDAY,
    ScriptApp.WeekDay.THURSDAY, ScriptApp.WeekDay.FRIDAY, ScriptApp.WeekDay.SATURDAY];
  ScriptApp.newTrigger('Z_weeklyArchive').timeBased().onWeekDay(days[sch.星期]).atHour(sch.整點).create();
  var msg = '已安裝排程：\n・通知：每小時一次（Google 會在每小時的固定某分鐘執行）\n' +
    '・封存：每週' + Z_WEEKDAYS[sch.星期] + ' ' + sch.整點 + ' 點左右';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert('排程已安裝', msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* 編輯器執行時沒有畫面 */ }
  return msg;
}

/** 每週封存（觸發器呼叫） */
function Z_weeklyArchive() {
  return Z_archiveAndLog(new Date());
}

function Z_archiveAndLog(now) {
  var store = Z_sheetStore();
  var r = Z_runArchive(store, now, false);
  var detail = Object.keys(r.明細).map(function (k) { return k + ' ' + r.明細[k] + ' 列'; }).join('、');
  var note = r.件數 ? '封存 ' + r.件數 + ' 張：' + detail : '沒有要封存的單';
  store.append('排程紀錄', { 排程: '封存', 日期: Z_ymd(now), 小時: Z_hourOf(now), 實際發送時間: now, 件數: r.件數, 備註: note });
  Logger.log(note);
  return note;
}

/** 選單：先告訴老闆會搬幾張，按「是」才搬 */
function Z_archiveNow() {
  var ui = SpreadsheetApp.getUi();
  var now = new Date();
  var store = Z_sheetStore();
  var days = Number(store.settings()['封存天數'] || 60);
  var preview = Z_runArchive(store, now, true);
  if (!preview.件數) {
    ui.alert('封存', '目前沒有結案超過 ' + days + ' 天的單，不用封存。', ui.ButtonSet.OK);
    return;
  }
  var list = preview.單號.slice(0, 20).join('、') + (preview.件數 > 20 ? '…' : '');
  var ans = ui.alert('封存', '有 ' + preview.件數 + ' 張結案超過 ' + days + ' 天的單會移到封存表：\n' + list +
    '\n\n封存後只能查看、不能重開或修改。要現在執行嗎？', ui.ButtonSet.YES_NO);
  if (ans !== ui.Button.YES) return;
  ui.alert('封存完成', Z_archiveAndLog(now), ui.ButtonSet.OK);
}

/** 流程表某個動作（單據類型 Q）的必填欄位拿掉一項（add＝true 改成補上一項）；有改回傳 true */
function Z_migrateFlowRequired(action, field, add) {
  var sh = Z_ss().getSheetByName('流程');
  var head = Z_SCHEMA['流程'];
  var colAction = head.indexOf('動作'), colReq = head.indexOf('必填欄位'), colType = head.indexOf('單據類型');
  var n = sh.getLastRow() - 1;
  if (n < 1) return false;
  var changed = false;
  sh.getRange(2, 1, n, head.length).getValues().forEach(function (r, i) {
    if (String(r[colType]).trim() !== 'Q' || String(r[colAction]).trim() !== action) return;
    var list = Z_splitList(r[colReq]);
    var has = list.indexOf(field) >= 0;
    if (add ? has : !has) return;
    var next = add ? list.concat([field]) : list.filter(function (x) { return x !== field; });
    sh.getRange(i + 2, colReq + 1).setValue(next.join(','));
    changed = true;
  });
  if (changed) Z_clearCache();
  return changed;
}

/** 改流程表某個動作（單據類型 Q）的條件欄 */
function Z_migrateFlowCondition(action, cond) {
  var sh = Z_ss().getSheetByName('流程');
  var head = Z_SCHEMA['流程'];
  var colAction = head.indexOf('動作') + 1, colCond = head.indexOf('條件') + 1, colType = head.indexOf('單據類型') + 1;
  var n = sh.getLastRow() - 1;
  if (n < 1) return;
  var vals = sh.getRange(2, 1, n, head.length).getValues();
  vals.forEach(function (r, i) {
    if (String(r[colType - 1]).trim() === 'Q' && String(r[colAction - 1]).trim() === action) {
      sh.getRange(i + 2, colCond).setValue(cond);
    }
  });
}
