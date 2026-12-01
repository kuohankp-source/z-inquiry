/**
 * 核心：Discord 定時通知（內容與時間判斷；實際發送在 gas_main.js）。
 * 只有 1 個每小時觸發器：每次醒來檢查有沒有「到點且還沒發」的排程。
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
 * 現在該發哪些排程：[{ 名稱, 日期, 小時, key }]
 * sentKeys：已完成的 key 集合（排程紀錄）
 * 容許延遲：Google 觸發器可能晚到或某小時沒跑；在「時間 ~ 時間+容許延遲小時」內補發，
 * 可跨午夜（23 點的排程在 00:xx 仍可補發，算前一天的）。
 */
function Z_schedulesDue(now, settings, sentKeys, hmap) {
  var today = Z_ymd(now), hour = Z_hourOf(now);
  var yesterday = Z_addDaysYmd(today, -1);
  var windowH = Number(settings['發送容許延遲小時'] || 2);
  var due = [];
  Z_SCHEDULES.forEach(function (s) {
    Z_parseHours(settings[s.時間設定]).forEach(function (h) {
      [[today, hour], [yesterday, hour + 24]].forEach(function (d) {
        var ymd = d[0], hh = d[1];
        if (hh < h || hh >= h + windowH) return;
        if (s.只在工作日 && !Z_isWorkday(ymd, hmap)) return;
        var key = Z_scheduleKey(s.名稱, ymd, h);
        if (!sentKeys[key]) due.push({ 名稱: s.名稱, 日期: ymd, 小時: h, key: key });
      });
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

function Z_storeNameMap(stores) {
  var m = {};
  (stores || []).forEach(function (s) { m[s.代碼] = s.名稱; });
  return m;
}

function Z_caseLine(c, settings, now, extra) {
  return '• ' + (c.是否測試單 === '是' ? '【測試】' : '') + c.單號 + ' ' + Z_surname(c.客人姓名) +
    ' ' + (c.詢問商品 || '') + '｜' + c.目前狀態 + (extra ? '（' + extra + '）' : '') +
    (Z_isOverdue(c, now) ? ' ⚠️逾時' : '') + Z_caseLink(c.單號, settings);
}

/** 門市今天要做的事：聯絡中只列下次聯絡時間在今天（含之前）的 */
function Z_storeTodos(cases, storeCode, now) {
  return cases.filter(function (c) {
    if (c.店別 !== storeCode) return false;
    switch (c.目前狀態) {
      case '待補件': case '待聯絡客人': case '客人已回應': return true;
      case '聯絡中':
        // 一天最多聯絡一次，下次聯絡都排在某天的班次；今天之內到時間的都列出來
        var t = Z_toDate(c.下次聯絡時間);
        return !t || t.getTime() <= Z_endOfDay(Z_ymd(now)).getTime();
      default: return false;
    }
  });
}

function Z_msgStore(list, storeName, now, settings) {
  return '📋 **' + storeName + ' 今天要做的事**（' + list.length + ' 件）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, c.目前狀態 === '聯絡中' ? c.建議下一步 : ''); }).join('\n');
}

function Z_msgVendor(list, now, settings, names) {
  return '📞 **待詢問廠商**（' + list.length + ' 件，趁廠商下班前詢問）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, (names[c.店別] || c.店別) + '店'); }).join('\n');
}

/** 店長每天總結：0 件也發，兼作系統正常運作的確認 */
function Z_msgSummary(list, ymd, now, settings, names) {
  if (!list.length) return '✅ **' + ymd + ' 今日已清空**（店長手上 0 件）';
  return '🌙 **' + ymd + ' 店長手上案件**（' + list.length + ' 件）\n' +
    list.map(function (c) { return Z_caseLine(c, settings, now, (names[c.店別] || c.店別) + '店'); }).join('\n');
}

/**
 * 依排程產生要發的訊息：[{ webhook, 內容, 件數 }]
 * stores：[{代碼:'S', 名稱:'中友'}...]；ymd：排程所屬日期（跨午夜補發時是前一天）
 */
function Z_buildMessages(scheduleName, cases, now, settings, stores, ymd) {
  var out = [], names = Z_storeNameMap(stores);
  ymd = ymd || Z_ymd(now);
  if (scheduleName === '門市待辦') {
    stores.forEach(function (s) {
      var list = Z_storeTodos(cases, s.代碼, now);
      if (list.length) out.push({ webhook: 'webhook_' + s.代碼, 內容: Z_msgStore(list, s.名稱, now, settings), 件數: list.length });
    });
  } else if (scheduleName === '店長待問廠商') {
    var v = cases.filter(function (c) { return c.目前狀態 === '待詢問廠商'; });
    if (v.length) out.push({ webhook: 'webhook_店長', 內容: Z_msgVendor(v, now, settings, names), 件數: v.length });
  } else if (scheduleName === '店長總結') {
    var m = cases.filter(function (c) { return Z_MANAGER_STATES.indexOf(c.目前狀態) >= 0; });
    out.push({ webhook: 'webhook_店長', 內容: Z_msgSummary(m, ymd, now, settings, names), 件數: m.length });
  }
  return out;
}

/** Discord 單則上限 2000 字，切段（單行太長也硬切） */
function Z_chunk(text, size) {
  size = size || 1900;
  var parts = [], cur = '';
  String(text).split('\n').forEach(function (ln) {
    while (ln.length > size) {
      if (cur) { parts.push(cur); cur = ''; }
      parts.push(ln.slice(0, size));
      ln = ln.slice(size);
    }
    if (cur && (cur + '\n' + ln).length > size) { parts.push(cur); cur = ln; }
    else cur = cur ? cur + '\n' + ln : ln;
  });
  if (cur) parts.push(cur);
  return parts;
}
