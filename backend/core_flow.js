/**
 * 核心：狀態流轉。
 * 所有動作都照「流程」表（白名單）檢查：權限、可從哪些狀態、條件、必填欄位。
 * 核心不綁定單據類型——新增單據類型＝在流程表新增幾列。
 *
 * store 介面（Apps Script 用試算表實作，測試用記憶體實作）：
 *   withLock(fn)、settings()、table(name)、getCase(id)、caseIdsWithPrefix(prefix)、
 *   insertCase(obj)、updateCase(obj)、append(tableName, row)、contactRecords(id, round)
 *
 * 責任邊界：人員代碼是否在「人員」表且啟用、店長／老闆是否已登入、客人的單號＋電話，
 * 由階段 2 的前台 API 層驗證；這裡相信傳進來的操作者身分。
 *
 * 寫入順序：先在記憶體完成所有檢查與計算，全部通過才寫入試算表，失敗不會留下半套紀錄。
 */

var Z_CLOSED = '結案';
var Z_CONTACT_STATES = ['待聯絡客人', '聯絡中'];
var Z_EDITABLE_FIELDS = ['客人姓名', '電話', 'Line', '詢問商品', '詢問內容'];
var Z_REQUIRED_FIELDS = ['客人姓名', '電話', '詢問內容'];
var Z_PHOTO_ACTIONS = ['建檔', '補件完成', '轉回店長', '答覆', '退回補件', '待問廠商', '已問廠商', '記錄廠商回覆'];
/** 照片只存在廠商紀錄（門市看不到），不加進案件照片 */
var Z_VENDOR_ACTIONS = ['待問廠商', '已問廠商', '記錄廠商回覆'];
/** 必填欄位的提示文字（沒列的用「請填寫「欄位」」） */
var Z_REQUIRED_MSG = { 紙本照片: '請拍紙本詢問單照片' };

function Z_splitList(s) {
  return String(s === undefined || s === null ? '' : s).split(/[,，、]/)
    .map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
}

function Z_isEmpty(v) {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.filter(function (x) { return !Z_isEmpty(x); }).length === 0;
  return String(v).trim() === '';
}

function Z_parseJson(s, fallback) {
  if (s === undefined || s === null || s === '') return fallback;
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch (e) { return fallback; }
}

function Z_cleanPhone(v) {
  return String(v === undefined || v === null ? '' : v).replace(/[^\d+]/g, '');
}

function Z_cleanList(v) {
  if (v === undefined || v === null) return [];
  return [].concat(v).map(function (x) { return String(x).trim(); }).filter(function (x) { return x !== ''; });
}

function Z_findTransition(flowRows, docType, action) {
  for (var i = 0; i < flowRows.length; i++) {
    var r = flowRows[i];
    if (String(r['單據類型']).trim() === docType && String(r['動作']).trim() === action) return r;
  }
  throw new Error('流程表沒有這個動作：' + docType + '／' + action);
}

/** 條件不符時給人看的說明（沒列的用通用說明） */
var Z_CONDITION_MSG = {
  '可重開': '已作廢或已轉客訂單的單不能重開',
  '已聯絡到客人': '要先記錄「已聯絡到」客人，才能轉客訂單',
  '已轉客訂單': '這張單沒有轉客訂單，不能填客訂單號'
};

/** 條件檢查。條件是固定的幾種關鍵字，流程表可組合使用。store 只有「已聯絡到客人」會用到。 */
function Z_checkCondition(cond, c, settings, store) {
  var opts = Z_parseJson(c['本輪選項'], []);
  var optionOn = Z_truthy(settings['選項挑選功能']);
  switch (cond) {
    case '本輪有選項': return opts.length > 0;
    // 選項功能關閉時，有選項也當作沒有，客人仍可按已知悉（避免卡死）
    case '本輪無選項': return opts.length === 0 || !optionOn;
    case '選項功能開啟': return optionOn;
    case '查詢頁對外開放或測試單': return Z_truthy(settings['查詢頁對外開放']) || c['是否測試單'] === '是';
    case '未作廢': return c['結案類型'] !== '作廢';
    // 作廢、轉客訂單的單不能重開（轉客訂後的追問歸客訂單）
    case '可重開': return c['結案類型'] !== '作廢' && c['結案類型'] !== '轉客訂單';
    case '已轉客訂單': return c['結案類型'] === '轉客訂單';
    // 客人已回應（查詢頁挑了選項），或本輪聯絡紀錄有「已聯絡到」
    case '已聯絡到客人':
      if (String(c['目前狀態']) === '客人已回應') return true;
      if (!store) return false;
      return store.contactRecords(c['單號'], Number(c['目前第幾輪'] || 1))
        .some(function (r) { return String(r['結果']) === '已聯絡到'; });
    default: throw new Error('流程表的條件看不懂：' + cond);
  }
}

/**
 * 執行一個動作。
 * req = { 單號, 單據類型(建檔用), 動作, 資料:{...}, 操作者:{人員代碼, 角色, 店別}, now }
 * 回傳 { 單號, 案件 }
 */
function Z_doAction(store, req) {
  return store.withLock(function () {
    var now = req.now || new Date();
    var settings = store.settings();
    var flow = store.table('流程');
    var perm = store.table('權限');
    var hmap = Z_holidayMap(store.table('假日'));
    var actor = req.操作者 || {};
    var data = req.資料 || {};
    var action = req.動作;
    var isCreate = action === '建檔';
    var writes = []; // 明細表的寫入，全部檢查通過才執行

    if (Z_isEmpty(actor.角色)) throw new Error('缺少操作者角色');
    if (Z_isEmpty(actor.人員代碼)) throw new Error('請輸入人員代碼');

    var c;
    if (isCreate) {
      var storeCode = String(actor.店別 || data.店別 || '').trim();
      if (storeCode === '') throw new Error('建檔需要店別');
      var known = store.table('店別').map(function (r) { return String(r['代碼']).trim(); });
      if (known.indexOf(storeCode) < 0) throw new Error('店別代碼不存在：' + storeCode);
      c = { 單據類型: req.單據類型 || 'Q', 店別: storeCode, 目前狀態: '', 目前第幾輪: 1 };
    } else {
      c = store.getCase(req.單號);
      if (!c) throw new Error('找不到單號：' + req.單號);
    }

    var t = Z_findTransition(flow, String(c.單據類型), action);
    var ctx = Z_timeCtx(store, c.店別, hmap);

    // 權限
    if (!Z_can(perm, actor.角色, String(t['需要的權限']).trim())) {
      throw new Error('沒有權限執行「' + action + '」');
    }
    // 只能動本店案件（客人身分由查詢頁的單號＋電話驗證，不在這裡檢查）
    if (actor.角色 !== '客人' && !Z_can(perm, actor.角色, '看三店案件') && c.店別 !== actor.店別) {
      throw new Error('只能處理本店案件');
    }
    // 狀態
    var fromList = Z_splitList(t['可從哪些狀態']);
    if (isCreate) {
      if (fromList.length && fromList[0] !== '—' && fromList[0] !== '-') throw new Error('流程表「建檔」的可從狀態應為「—」');
    } else if (fromList.indexOf(String(c.目前狀態)) < 0) {
      throw new Error('目前狀態「' + c.目前狀態 + '」不能執行「' + action + '」');
    }
    // 條件
    Z_splitList(t['條件']).forEach(function (cond) {
      if (!Z_checkCondition(cond, c, settings, store)) throw new Error(Z_CONDITION_MSG[cond] || ('「' + action + '」條件不符：' + cond));
    });
    // 必填
    Z_splitList(t['必填欄位']).forEach(function (k) {
      if (Z_isEmpty(data[k])) throw new Error(Z_REQUIRED_MSG[k] || ('請填寫「' + k + '」'));
    });
    // 照片
    var photos = Z_cleanList(data.照片);
    if (photos.length && Z_PHOTO_ACTIONS.indexOf(action) < 0) throw new Error('「' + action + '」不能附照片');
    var isVendor = Z_VENDOR_ACTIONS.indexOf(action) >= 0;
    var maxPhotos = Number((isVendor ? settings['廠商照片上限'] : settings['照片上限']) || (isVendor ? 8 : 3));
    if (photos.length > maxPhotos) throw new Error('照片最多 ' + maxPhotos + ' 張');
    // 紙本詢問單照片：只有建檔能附（規格 4.1）
    var paper = Z_cleanList(data.紙本照片);
    if (paper.length && action !== '建檔') throw new Error('「' + action + '」不能附紙本照片');
    var maxPaper = Number(settings['紙本照片上限'] || 2);
    if (paper.length > maxPaper) throw new Error('紙本照片最多 ' + maxPaper + ' 張');

    var before = isCreate ? '' : String(c.目前狀態);
    var to = String(t['變成什麼狀態']).trim();
    var after = to === '不變' ? before : to;
    var log = { 內部說明: data.內部說明 || '', 給客人的訊息: '', 提供給客人的選項: '', 附加照片連結: '' };

    if (Z_truthy(t['輪次加一'])) c.目前第幾輪 = Number(c.目前第幾輪 || 1) + 1;
    var round = Number(c.目前第幾輪 || 1);

    switch (action) {
      case '建檔':
        Z_EDITABLE_FIELDS.forEach(function (f) { c[f] = data[f] === undefined ? '' : String(data[f]).trim(); });
        c.電話 = Z_cleanPhone(c.電話);
        if (c.電話 === '') throw new Error('電話格式不正確');
        c.是否測試單 = Z_truthy(data.是否測試單) ? '是' : '';
        c.照片連結 = JSON.stringify(photos);
        c.紙本照片 = JSON.stringify(paper);
        c.建檔時間 = now;
        c.建檔人員代碼 = actor.人員代碼;
        c.本輪選項 = '[]';
        c.本輪聯絡次數 = 0; c.下次聯絡時間 = ''; c.建議下一步 = '';
        c.關聯單號 = ''; c.單據專屬資料 = data.單據專屬資料 ? JSON.stringify(data.單據專屬資料) : '';
        var prefix = Z_caseIdPrefix(c.單據類型, c.店別, now);
        c.單號 = Z_nextCaseId(prefix, store.caseIdsWithPrefix(prefix));
        log.內部說明 = '';
        break;

      case '答覆':
        c.本輪選項 = JSON.stringify(Z_cleanList(data.選項));
        log.給客人的訊息 = String(data.給客人的訊息).trim();
        log.提供給客人的選項 = c.本輪選項;
        c.最新給客人的訊息 = log.給客人的訊息;
        Z_resetContact(c);
        break;

      case '轉回店長':
        c.結案類型 = ''; c.結案時間 = ''; c.結案人員代碼 = '';
        c.本輪選項 = '[]';
        Z_resetContact(c);
        break;

      case '待問廠商': case '已問廠商': case '記錄廠商回覆':
        writes.push(['廠商紀錄', {
          單號: c.單號, 第幾輪: round,
          類型: { '待問廠商': '待問', '已問廠商': '已問', '記錄廠商回覆': '回覆' }[action],
          廠商: data.廠商 || '', 內容: data.內容 || '', 人員代碼: actor.人員代碼, 時間: now,
          照片: photos.length ? JSON.stringify(photos) : ''
        }]);
        log.內部說明 = '（廠商紀錄，僅後台可見）';
        break;

      case '記錄聯絡':
        Z_validateContact(data.管道, data.結果);
        var rec = { 單號: c.單號, 第幾輪: round, 管道: data.管道, 結果: data.結果,
          備註: data.備註 || '', 人員代碼: actor.人員代碼, 時間: now };
        var recs = store.contactRecords(c.單號, round).concat([rec]);
        var plan = Z_contactPlan(store.table('聯絡規則'), recs, {
          hasLine: !Z_isEmpty(c.Line), readNoReplyWait: settings['已讀未回等待'],
          nextTime: function (at, spec) { return Z_nextTime(at, spec, ctx); }
        });
        writes.push(['聯絡客人紀錄', rec]);
        c.本輪聯絡次數 = Z_countAttempts(recs);
        c.下次聯絡時間 = plan.時間 || '';
        c.建議下一步 = plan.說明;
        // 到期：下次聯絡時間所在的那一班結束；已聯絡到則要在這一班內結案或轉回
        c.到期時間 = Z_shiftDeadline(plan.時間 || now, ctx);
        log.內部說明 = data.管道 + '：' + data.結果 + (data.備註 ? '（' + data.備註 + '）' : '');
        break;

      case '已知悉': case '挑選項':
        var choice = '';
        if (action === '挑選項') {
          choice = String(data.選項).trim();
          if (Z_parseJson(c.本輪選項, []).indexOf(choice) < 0) throw new Error('選項不在店家提供的清單內');
        }
        writes.push(['客人回應', {
          單號: c.單號, 第幾輪: round, 類型: action, 選擇的選項: choice, 意見: data.意見 || '', 時間: now
        }]);
        break;

      case '填客訂單號':
        var orderId = String(data.客訂單號).trim().toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z0-9-]{3,30}$/.test(orderId)) throw new Error('客訂單號格式不對，只能有英文字母、數字');
        log.內部說明 = '客訂單號：' + (c.關聯單號 ? c.關聯單號 + ' → ' : '') + orderId;
        c.關聯單號 = orderId;
        break;

      case '修改基本資料':
        var changes = [];
        Z_EDITABLE_FIELDS.forEach(function (f) {
          if (data[f] === undefined) return;
          var v = String(data[f]).trim();
          if (f === '電話') v = Z_cleanPhone(v);
          if (v === '' && Z_REQUIRED_FIELDS.indexOf(f) >= 0) throw new Error('「' + f + '」是必填，不能清空');
          if (v !== String(c[f] || '')) {
            changes.push(f + '：' + (c[f] || '（空）') + ' → ' + v);
            c[f] = v;
          }
        });
        if (!changes.length) throw new Error('沒有任何修改');
        log.內部說明 = changes.join('；');
        break;
    }

    // 補件、追問可附加新照片（保留舊照片）
    if (!isCreate && photos.length && !isVendor) {
      c.照片連結 = JSON.stringify(Z_parseJson(c.照片連結, []).concat(photos));
      log.附加照片連結 = JSON.stringify(photos);
    }

    // 結案
    if (after === Z_CLOSED && before !== Z_CLOSED) {
      var closeType = String(t['結案類型'] || '').trim();
      if (closeType === '' || closeType === '依資料') {
        closeType = String(data.結案類型 || '').trim();
        var allowed = Z_splitList(settings['門市可用結案類型']);
        if (allowed.indexOf(closeType) < 0) throw new Error('結案類型請選：' + allowed.join('、'));
      }
      c.結案類型 = closeType;
      c.結案時間 = now;
      c.結案人員代碼 = actor.人員代碼;
    }

    // 離開聯絡階段：清掉下次聯絡時間與建議，避免殘留
    if (Z_CONTACT_STATES.indexOf(after) < 0 && Z_CONTACT_STATES.indexOf(before) >= 0) {
      c.下次聯絡時間 = '';
      c.建議下一步 = '';
    }

    // 狀態與時限（時限設定看不懂會在這裡丟錯，此時還沒寫入任何東西）
    c.目前狀態 = after;
    if (after !== before) {
      c.進入目前狀態時間 = now;
      var due = Z_dueFromRule(settings['時限_' + after], now, ctx);
      if (due !== undefined) c.到期時間 = due || '';
    }

    writes.push(['處理紀錄', {
      單號: c.單號, 第幾輪: round, 動作: action, 前狀態: before, 後狀態: after,
      內部說明: log.內部說明, 給客人的訊息: log.給客人的訊息, 提供給客人的選項: log.提供給客人的選項,
      附加照片連結: log.附加照片連結, 人員代碼: actor.人員代碼, 時間: now
    }]);

    // ── 以下才真正寫入 ──
    writes.forEach(function (w) { store.append(w[0], w[1]); });
    if (isCreate) store.insertCase(c); else store.updateCase(c);
    return { 單號: c.單號, 案件: c };
  });
}

function Z_resetContact(c) {
  c.本輪聯絡次數 = 0;
  c.下次聯絡時間 = '';
  c.建議下一步 = '';
}

/** 本輪實際聯絡了幾次：Line 先記「已傳送」再記「已聯絡到」只算一次；查看結果（未讀、已讀未回）不算 */
function Z_countAttempts(recs) {
  var n = 0, prev = null;
  recs.forEach(function (r) {
    if (r.結果 === '已傳送' || r.結果 === '未接通') n++;
    else if (r.結果 === '已聯絡到' && !(prev && prev.結果 === '已傳送' && prev.管道 === r.管道)) n++;
    prev = r;
  });
  return n;
}

/** 逾時判定（老闆面板突顯用）：過了到期時間還沒結案 */
function Z_isOverdue(c, now) {
  if (c.目前狀態 === Z_CLOSED) return false;
  var due = Z_toDate(c.到期時間);
  return !!due && now.getTime() > due.getTime();
}

/** 時限計算需要的資料：假日（店長工作日）、班次與門市休業（門市當班次） */
function Z_timeCtx(store, storeCode, hmap) {
  return {
    hmap: hmap || Z_holidayMap(store.table('假日')),
    shifts: Z_shifts(store.table('班次')),
    closures: Z_closureMap(store.table('門市休業')),
    store: storeCode
  };
}

/** 對外狀態文字（查詢頁用，文字放系統設定）；可依單據類型個別設定「對外狀態_F_狀態」 */
function Z_publicStatus(state, settings, type) {
  return (type && settings['對外狀態_' + type + '_' + state]) || settings['對外狀態_' + state] || '處理中';
}
