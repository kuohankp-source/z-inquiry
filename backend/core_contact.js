/**
 * 核心：聯絡客人規則引擎。
 * 依「聯絡規則」表與本輪聯絡紀錄，算出下一步做什麼、什麼時候做。
 *
 * 聯絡規則表欄位：步驟、管道、間隔（「隔天第一班」或「13 小時」）、下一步（步驟編號 或 「建議結案:無法聯絡」）
 * 一天最多聯絡一次：初始間隔都是「隔天第一班」。
 * 聯絡紀錄結果：
 *   已傳送（Line）         → 間隔到了再查看是否已讀
 *   已傳送（簡訊）         → 簡訊看不到已讀，直接往下一步，時間從這次傳送算
 *   未讀（Line 查看後）    → 往下一步，時間從那次「已傳送」算
 *   未接通（電話）          → 往下一步，時間從這次撥打算
 *   已讀未回               → 視同已通知，等「已讀未回等待」後建議以「已答覆」結案
 *   已聯絡到               → 完成，請門市結案或轉回店長
 *
 * opts = { hasLine, readNoReplyWait, nextTime(at, 間隔) }（nextTime 由呼叫端依班次表提供）
 * 回傳：{ 類型: '聯絡'|'查看結果'|'建議結案'|'完成', 管道, 時間(Date|null), 結案類型, 說明 }
 */

var Z_CONTACT_RESULTS = {
  'Line': ['已傳送', '未讀', '已讀未回', '已聯絡到'],
  '電話': ['未接通', '已聯絡到'],
  '簡訊': ['已傳送', '已聯絡到'],
  '現場／客人來電': ['已聯絡到']
};

function Z_validateContact(channel, result) {
  var allowed = Z_CONTACT_RESULTS[channel];
  if (!allowed) throw new Error('聯絡管道不正確：' + channel);
  if (allowed.indexOf(result) < 0) throw new Error(channel + ' 不能選「' + result + '」，可選：' + allowed.join('、'));
}

function Z_sortedRules(rules) {
  return (rules || []).slice().sort(function (a, b) { return Number(a['步驟']) - Number(b['步驟']); });
}

/** 從 idx 開始，跳過不能用的管道（客人沒留 Line 就跳過 Line）；防止規則表設成循環 */
function Z_skipUnusable(rules, idx, hasLine) {
  var guard = 0;
  while (idx >= 0 && idx < rules.length && !hasLine && rules[idx]['管道'] === 'Line') {
    if (++guard > rules.length) throw new Error('聯絡規則的「下一步」繞成圈了，請檢查聯絡規則表');
    var nx = Z_parseNext(rules, rules[idx]);
    if (nx.end) return { idx: -1, endType: nx.endType };
    idx = nx.idx;
  }
  return { idx: idx, endType: null };
}

function Z_parseNext(rules, rule) {
  var s = String(rule['下一步'] === undefined ? '' : rule['下一步']).trim();
  var m = s.match(/^建議結案[:：](.+)$/);
  if (m) return { end: true, endType: m[1].trim() };
  if (s === '' || s === '建議結案') return { end: true, endType: '無法聯絡' };
  for (var i = 0; i < rules.length; i++) {
    if (String(rules[i]['步驟']) === s) return { end: false, idx: i };
  }
  throw new Error('聯絡規則「下一步」找不到步驟：' + s);
}

function Z_contactPlan(rules, records, opts) {
  opts = opts || {};
  rules = Z_sortedRules(rules);
  if (!rules.length) throw new Error('聯絡規則表是空的');
  var readWait = opts.readNoReplyWait === undefined || opts.readNoReplyWait === '' ? '隔天第一班' : opts.readNoReplyWait;
  var next = opts.nextTime || function (at, spec) { return Z_addHours(at, Number(String(spec).replace(/[^\d.]/g, ''))); };
  var hasLine = opts.hasLine !== false;

  var start = Z_skipUnusable(rules, 0, hasLine);
  var idx = start.idx, endType = start.endType;
  var lastSent = null, pending = false, nextDue = null, readNoReplyAt = null;

  var recs = (records || []).slice().sort(function (a, b) {
    return Z_toDate(a['時間']).getTime() - Z_toDate(b['時間']).getTime();
  });

  for (var i = 0; i < recs.length; i++) {
    var r = recs[i], res = r['結果'], t = Z_toDate(r['時間']);
    if (res === '已聯絡到') {
      return { 類型: '完成', 管道: '', 時間: null, 結案類型: '', 說明: '已聯絡到客人，請結案或轉回店長' };
    }
    if (res === '已讀未回') { readNoReplyAt = t; pending = false; continue; }
    readNoReplyAt = null;
    // 只有 Line 看得到已讀：傳 Line 後先等時間到再查看；簡訊看不到，傳出去就當作這一步做完了
    if (res === '已傳送' && r['管道'] === 'Line') { lastSent = t; pending = true; continue; }
    if (res === '未讀' || res === '未接通' || res === '已傳送') {
      if (idx < 0) continue; // 已經走完規則，後面的紀錄不再推進
      var attempt = (res === '未讀' && pending && lastSent) ? lastSent : t;
      nextDue = next(attempt, rules[idx]['間隔']);
      var nx = Z_parseNext(rules, rules[idx]);
      if (nx.end) { idx = -1; endType = nx.endType; }
      else {
        var sk = Z_skipUnusable(rules, nx.idx, hasLine);
        idx = sk.idx; if (sk.endType) endType = sk.endType;
      }
      pending = false; lastSent = null;
    }
  }

  if (readNoReplyAt) {
    return {
      類型: '建議結案', 管道: '', 時間: next(readNoReplyAt, readWait), 結案類型: '已答覆',
      說明: '客人已讀未回，視同已通知；時間到仍未回覆可用「已答覆」結案'
    };
  }
  if (pending && idx >= 0) {
    return { 類型: '查看結果', 管道: 'Line', 時間: next(lastSent, rules[idx]['間隔']), 結案類型: '',
      說明: '時間到請查看Line是否已讀／已回覆，再記錄結果' };
  }
  if (idx < 0) {
    return { 類型: '建議結案', 管道: '', 時間: nextDue, 結案類型: endType || '無法聯絡',
      說明: '聯絡流程已走完，可用「' + (endType || '無法聯絡') + '」結案' };
  }
  return { 類型: '聯絡', 管道: rules[idx]['管道'], 時間: nextDue, 結案類型: '',
    說明: '請用' + rules[idx]['管道'] + '聯絡客人' };
}
