/**
 * 核心：封存（規格 5 封存）。
 * 結案超過「封存天數」的案件，連同明細移到「封存_表名」；封存後唯讀。
 * 實際搬移由 store.archiveCases(ids) 做（試算表版在 gas_store.js，測試版在 tests/harness.js）。
 */

var Z_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 這張單從什麼時候算結案：結案時間，空白就用進入目前狀態時間 */
function Z_closedAt(c) {
  return Z_toDate(c.結案時間) || Z_toDate(c.進入目前狀態時間);
}

/** 該封存的單號：已結案、結案時間早於「現在 − 封存天數」 */
function Z_archivePick(cases, now, settings) {
  // 空白或看不懂一律當 60 天（不能因為設定被清空就把剛結案的單全搬走）
  var raw = String(settings['封存天數'] === undefined ? '' : settings['封存天數']).trim();
  var days = raw === '' ? NaN : Number(raw);
  if (!(days >= 0)) days = 60;
  var cutoff = now.getTime() - days * 86400000;
  return cases.filter(function (c) {
    if (c.目前狀態 !== Z_CLOSED) return false;
    var t = Z_closedAt(c);
    return Boolean(t) && t.getTime() < cutoff;
  }).map(function (c) { return String(c.單號); });
}

/** 執行封存；dryRun 只回傳會搬哪些單 */
function Z_runArchive(store, now, dryRun) {
  var ids = Z_archivePick(store.table('案件'), now, store.settings());
  if (dryRun || !ids.length) return { 件數: ids.length, 單號: ids, 明細: {} };
  return store.withLock(function () {
    // 拿到鎖之後重算一次（等鎖期間可能有人重開了某張單）
    ids = Z_archivePick(store.table('案件'), now, store.settings());
    if (!ids.length) return { 件數: 0, 單號: [], 明細: {} };
    var moved = store.archiveCases(ids);
    return { 件數: ids.length, 單號: ids, 明細: moved };
  });
}

/** 封存排程的星期與整點（試算表設定；看不懂就用週一 4 點） */
function Z_archiveSchedule(settings) {
  var w = String(settings['封存_星期'] || '').replace(/^(週|星期)/, '').trim();
  var day = Z_WEEKDAYS.indexOf(w === '天' ? '日' : w);
  var rawHour = String(settings['封存_整點'] === undefined ? '' : settings['封存_整點']).trim();
  var hour = rawHour === '' ? NaN : Number(rawHour);
  return {
    星期: day >= 0 ? day : 1,
    整點: (hour >= 0 && hour <= 23 && Math.floor(hour) === hour) ? hour : 4
  };
}

/** 封存表裡找一張單（唯讀）；找不到回傳 null */
function Z_getArchivedCase(store, id) {
  var hit = store.table(Z_ARCHIVE_PREFIX + '案件').filter(function (c) { return String(c.單號) === String(id); });
  return hit.length ? hit[0] : null;
}
