/**
 * 核心：Discord 定時通知（內容與時間判斷；實際發送在 gas_main.js）。
 * 只有 1 個每小時觸發器：每次醒來檢查有沒有「到點且今天還沒發」的排程。
 */

var Z_SCHEDULES = [
  { 名稱: '門市待辦', 時間設定: '發送時間_門市', 只在工作日: false },
  { 名稱: '店長待問廠商', 時間設定: '發送時間_店長廠商', 只在工作日: true },
  { 名稱: '店長總結', 時間設定: '發送時間_店長總結', 只在工作日: false }
];

var Z_MANAGER_STATES = ['待店長處理', '待詢問廠商', '等廠商回覆'];

function Z_parseHours(s) {
  return Z_splitList(s).map(Number).filter(function (h) { return h >= 0 && h <= 23 && Math.floor(h) === h; });
}

function Z_scheduleKey(name, ymd, hour) {
  return name + '|' + ymd + '|' + hour;
}

/**
 * 現在該發哪些排程。
 * sentKeys：今天已發過的 key 集合（排程紀錄）
 * 容許延遲：Google 觸發器可能晚到，或某小時沒跑；在「時間 ~ 時間+容許延遲小時」內補發，過了就不發。
 */
function Z_schedulesDue(now, settings, sentKeys, hmap) {
  var ymd = Z_ymd(now), hour = Z_hourOf(now);
  var windowH = Number(settings['發送容許延遲小時'] || 2);
  var due = [];
  Z_SCHEDULES.forEach(function (s) {
    if (s.只在工作日 && !Z_isWorkday(ymd, hmap)) return;
    Z_parseHours(settings[s.時間設定]).forEach(function (h) {
      var key = Z_scheduleKey(s.名稱, ymd, h);
      if (hour >= h && hour < h + windowH && !sentKeys[key]) due.push({ 名稱: s.名稱, 小時: h, key: key });
    });
  });
  return due;
}

function Z_surname(name) {
  name = String(name || '').trim();
  return name ? name.charAt(0) + '○' : '（未填）';
}

function Z_caseLink(id, settings) {
  var base = String(settings['前台網址'] || '').trim();
  return base ? ' ' + base.replace(/\/$/, '') + '/#/case/' + encodeURIComponent(id) : '';
}

function Z_caseLine(c, settings, now, extra) {
  return '• ' + (c.是否測試單 === '是' ? '【測試】' : '') + c.單號 + ' ' + Z_surname(c.客人姓名) +
    ' ' + (c.詢問商品 || '') + '｜' + c.目前狀態 + (extra ? '（' + extra + '）' : '') +
    (Z_isOverdue(c, now) ? ' ⚠️逾時' : '') + Z_caseLink(c.單號, settings);
}

/** 門市今天要做的事；沒有就回傳 null（不發） */
function Z_storeTodos(cases, storeCode, now) {
  return cases.filter(function (c) {
    if (c.店別 !== storeCode) return false;
    switch (c.目前狀態) {
      case '待補件': case '待聯絡客人': case '客人已回應': return true;
      case '聯絡中':
        var t = Z_toDate(c.下次聯絡時間);
        return !t || t.getTime() <= Z_endOfDay(Z_ymd(now)).getTime();
      default: return false;
    }
  });
}

function Z_msgStore(cases, storeCode, storeName, now, settings) {
  var list = Z_storeTodos(cases, storeCode, now);
  if (!list.length) return null;
  return '📋 **' + storeName + ' 今天要做的事**（' + list.length + ' 件）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, c.目前狀態 === '聯絡中' ? c.建議下一步 : ''); }).join('\n');
}

function Z_msgVendor(cases, now, settings) {
  var list = cases.filter(function (c) { return c.目前狀態 === '待詢問廠商'; });
  if (!list.length) return null;
  return '📞 **待詢問廠商**（' + list.length + ' 件，趁廠商下班前詢問）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, c.店別 + '店'); }).join('\n');
}

/** 店長每天總結：0 件也發，兼作系統正常運作的確認 */
function Z_msgSummary(cases, now, settings) {
  var list = cases.filter(function (c) { return Z_MANAGER_STATES.indexOf(c.目前狀態) >= 0; });
  if (!list.length) return '✅ **' + Z_ymd(now) + ' 今日已清空**（店長手上 0 件）';
  return '🌙 **' + Z_ymd(now) + ' 店長手上案件**（' + list.length + ' 件）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, c.店別 + '店'); }).join('\n');
}

/**
 * 依排程產生要發的訊息：[{ webhook設定名稱, 內容 }]
 * stores：[{代碼:'S', 名稱:'中友'}...]
 */
function Z_buildMessages(scheduleName, cases, now, settings, stores) {
  var out = [];
  if (scheduleName === '門市待辦') {
    stores.forEach(function (s) {
      var m = Z_msgStore(cases, s.代碼, s.名稱, now, settings);
      if (m) out.push({ webhook: 'webhook_' + s.代碼, 內容: m });
    });
  } else if (scheduleName === '店長待問廠商') {
    var v = Z_msgVendor(cases, now, settings);
    if (v) out.push({ webhook: 'webhook_店長', 內容: v });
  } else if (scheduleName === '店長總結') {
    out.push({ webhook: 'webhook_店長', 內容: Z_msgSummary(cases, now, settings) });
  }
  return out;
}

/** Discord 單則上限 2000 字，切段 */
function Z_chunk(text, size) {
  size = size || 1900;
  var lines = String(text).split('\n'), parts = [], cur = '';
  lines.forEach(function (ln) {
    if (cur && (cur + '\n' + ln).length > size) { parts.push(cur); cur = ln; }
    else cur = cur ? cur + '\n' + ln : ln;
  });
  if (cur) parts.push(cur);
  return parts;
}
