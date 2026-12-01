/**
 * 核心：狀態流轉。
 * 所有動作都照「流程」表（白名單）檢查：權限、可從哪些狀態、條件、必填欄位。
 * 核心不綁定單據類型——新增單據類型＝在流程表新增幾列。
 *
 * store 介面（Apps Script 用試算表實作，測試用記憶體實作）：
 *   withLock(fn)、settings()、table(name)、getCase(id)、caseIdsWithPrefix(prefix)、
 *   insertCase(obj)、updateCase(obj)、append(tableName, row)、contactRecords(id, round)
 */

var Z_CLOSED = '結案';

function Z_splitList(s) {
  return String(s === undefined || s === null ? '' : s).split(/[,，、]/)
    .map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
}

function Z_isEmpty(v) {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  return String(v).trim() === '';
}

function Z_parseJson(s, fallback) {
  if (s === undefined || s === null || s === '') return fallback;
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch (e) { return fallback; }
}

function Z_findTransition(flowRows, docType, action) {
  for (var i = 0; i < flowRows.length; i++) {
    var r = flowRows[i];
    if (String(r['單據類型']).trim() === docType && String(r['動作']).trim() === action) return r;
  }
  throw new Error('流程表沒有這個動作：' + docType + '／' + action);
}

/** 條件檢查。條件是固定的幾種關鍵字，流程表可組合使用。 */
function Z_checkCondition(cond, c, settings) {
  var opts = Z_parseJson(c['本輪選項'], []);
  switch (cond) {
    case '本輪有選項': return opts.length > 0;
    case '本輪無選項': return opts.length === 0;
    case '選項功能開啟': return Z_truthy(settings['選項挑選功能']);
    default: throw new Error('流程表的條件看不懂：' + cond);
  }
}

var Z_EDITABLE_FIELDS = ['客人姓名', '電話', 'Line', '詢問商品', '詢問內容'];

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

    if (Z_isEmpty(actor.角色)) throw new Error('缺少操作者角色');
    if (Z_isEmpty(actor.人員代碼)) throw new Error('請輸入人員代碼');

    var c;
    if (isCreate) {
      var storeCode = actor.店別 || data.店別;
      if (Z_isEmpty(storeCode)) throw new Error('建檔需要店別');
      c = { 單據類型: req.單據類型 || 'Q', 店別: storeCode, 目前狀態: '', 目前第幾輪: 1 };
    } else {
      c = store.getCase(req.單號);
      if (!c) throw new Error('找不到單號：' + req.單號);
    }

    var t = Z_findTransition(flow, String(c.單據類型), action);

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
      if (!Z_checkCondition(cond, c, settings)) throw new Error('「' + action + '」條件不符：' + cond);
    });
    // 必填
    Z_splitList(t['必填欄位']).forEach(function (k) {
      if (Z_isEmpty(data[k])) throw new Error('請填寫「' + k + '」');
    });

    var before = isCreate ? '' : String(c.目前狀態);
    var to = String(t['變成什麼狀態']).trim();
    var after = to === '不變' ? before : to;
    var log = { 內部說明: data.內部說明 || '', 給客人的訊息: '', 提供給客人的選項: '', 附加照片連結: '' };
    var photos = data.照片 ? [].concat(data.照片) : [];
    var maxPhotos = Number(settings['照片上限'] || 3);
    if (photos.length > maxPhotos) throw new Error('照片最多 ' + maxPhotos + ' 張');

    if (Z_truthy(t['輪次加一'])) c.目前第幾輪 = Number(c.目前第幾輪 || 1) + 1;
    var round = Number(c.目前第幾輪 || 1);

    switch (action) {
      case '建檔':
        Z_EDITABLE_FIELDS.forEach(function (f) { c[f] = data[f] === undefined ? '' : String(data[f]).trim(); });
        c.電話 = String(c.電話).replace(/[^\d+]/g, '');
        c.是否測試單 = Z_truthy(data.是否測試單) ? '是' : '';
        c.照片連結 = JSON.stringify(photos);
        c.建檔時間 = now;
        c.建檔人員代碼 = actor.人員代碼;
        c.本輪選項 = '[]';
        c.關聯單號 = ''; c.單據專屬資料 = data.單據專屬資料 ? JSON.stringify(data.單據專屬資料) : '';
        c.單號 = Z_nextCaseId(Z_caseIdPrefix(c.單據類型, c.店別, now),
          store.caseIdsWithPrefix(Z_caseIdPrefix(c.單據類型, c.店別, now)));
        log.內部說明 = '';
        break;

      case '答覆':
        var options = data.選項 ? [].concat(data.選項).map(String).filter(function (x) { return x.trim() !== ''; }) : [];
        c.本輪選項 = JSON.stringify(options);
        log.給客人的訊息 = String(data.給客人的訊息);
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
        store.append('廠商紀錄', {
          單號: c.單號, 第幾輪: round,
          類型: { '待問廠商': '待問', '已問廠商': '已問', '記錄廠商回覆': '回覆' }[action],
          廠商: data.廠商 || '', 內容: data.內容 || '', 人員代碼: actor.人員代碼, 時間: now
        });
        log.內部說明 = '（廠商紀錄，僅後台可見）';
        break;

      case '記錄聯絡':
        Z_validateContact(data.管道, data.結果);
        var rec = { 單號: c.單號, 第幾輪: round, 管道: data.管道, 結果: data.結果,
          備註: data.備註 || '', 人員代碼: actor.人員代碼, 時間: now };
        store.append('聯絡客人紀錄', rec);
        var recs = store.contactRecords(c.單號, round);
        var plan = Z_contactPlan(store.table('聯絡規則'), recs, {
          hasLine: !Z_isEmpty(c.Line), readNoReplyHours: settings['已讀未回等待小時']
        });
        c.本輪聯絡次數 = recs.filter(function (x) { return x.結果 !== '未讀' && x.結果 !== '已讀未回'; }).length;
        c.下次聯絡時間 = plan.時間 || '';
        c.建議下一步 = plan.說明;
        log.內部說明 = data.管道 + '：' + data.結果 + (data.備註 ? '（' + data.備註 + '）' : '');
        break;

      case '已知悉': case '挑選項':
        if (action === '挑選項') {
          var opts = Z_parseJson(c.本輪選項, []);
          if (opts.indexOf(String(data.選項)) < 0) throw new Error('選項不在店家提供的清單內');
        }
        store.append('客人回應', {
          單號: c.單號, 第幾輪: round, 類型: action,
          選擇的選項: action === '挑選項' ? String(data.選項) : '', 意見: data.意見 || '', 時間: now
        });
        break;

      case '修改基本資料':
        var changes = [];
        Z_EDITABLE_FIELDS.forEach(function (f) {
          if (data[f] === undefined) return;
          var v = String(data[f]).trim();
          if (f === '電話') v = v.replace(/[^\d+]/g, '');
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
    if (!isCreate && photos.length) {
      var all = Z_parseJson(c.照片連結, []).concat(photos);
      c.照片連結 = JSON.stringify(all);
      log.附加照片連結 = JSON.stringify(photos);
    }

    // 結案
    if (after === Z_CLOSED) {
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

    // 狀態與時限
    c.目前狀態 = after;
    if (after !== before) {
      c.進入目前狀態時間 = now;
      var due = Z_dueFromRule(settings['時限_' + after], now, hmap);
      if (due !== undefined) c.到期時間 = due || '';
    }

    store.append('處理紀錄', {
      單號: c.單號, 第幾輪: round, 動作: action, 前狀態: before, 後狀態: after,
      內部說明: log.內部說明, 給客人的訊息: log.給客人的訊息, 提供給客人的選項: log.提供給客人的選項,
      附加照片連結: log.附加照片連結, 人員代碼: actor.人員代碼, 時間: now
    });

    if (isCreate) store.insertCase(c); else store.updateCase(c);
    return { 單號: c.單號, 案件: c };
  });
}

function Z_resetContact(c) {
  c.本輪聯絡次數 = 0;
  c.下次聯絡時間 = '';
  c.建議下一步 = '';
}

/** 逾時判定（老闆面板突顯用） */
function Z_isOverdue(c, now) {
  if (c.目前狀態 === Z_CLOSED) return false;
  var due = Z_toDate(c.到期時間);
  if (due && now.getTime() > due.getTime()) return true;
  var next = Z_toDate(c.下次聯絡時間);
  if (c.目前狀態 === '聯絡中' && next && now.getTime() > Z_endOfDay(Z_ymd(next)).getTime()) return true;
  return false;
}

/** 對外狀態文字（查詢頁用，文字放系統設定） */
function Z_publicStatus(state, settings) {
  return settings['對外狀態_' + state] || '處理中';
}
