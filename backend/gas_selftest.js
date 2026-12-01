/**
 * Apps Script 專用：自我檢查。
 * 在真的試算表上建一張「測試單」，跑完整流程，每一步都重新從試算表讀回來核對，
 * 最後把這張測試單的所有紀錄刪掉，不留痕跡。不會發 Discord。
 * 試算表選單：Z專案 → 自我檢查
 */

function Z_selfTest() {
  var store = Z_sheetStore();
  var lines = [], failed = false, id = null;
  var 門市 = { 人員代碼: '自我檢查', 角色: '門市', 店別: 'S' };
  var 店長 = { 人員代碼: '自我檢查', 角色: '店長' };
  var 客人 = { 人員代碼: '客人', 角色: '客人' };

  function fmt(d) {
    var t = Z_toDate(d);
    return t ? Utilities.formatDate(t, 'Asia/Taipei', 'M/d HH:mm') : '（無）';
  }
  function reread(expectState) {
    var c = store.getCase(id);
    if (!c) throw new Error('從試算表找不到單號 ' + id);
    if (c.目前狀態 !== expectState) throw new Error('狀態應為「' + expectState + '」，試算表上是「' + c.目前狀態 + '」');
    return c;
  }
  function act(action, actor, data, expectState) {
    Z_doAction(store, { 單號: id, 動作: action, 操作者: actor, 資料: data || {} });
    return reread(expectState);
  }

  var steps = [
    ['建檔', function () {
      id = Z_doAction(store, { 動作: '建檔', 操作者: 門市, 資料: {
        客人姓名: '自我檢查', 電話: '0900-000-000', Line: 'selftest', 詢問商品: '自我檢查',
        詢問內容: '系統自我檢查，會自動刪除', 照片: ['自我檢查'], 是否測試單: '是' } }).單號;
      var c = reread('待店長處理');
      if (String(c.電話) !== '0900000000') throw new Error('電話開頭的 0 不見了：' + c.電話);
      if (!Z_isDateObj(c.到期時間)) throw new Error('到期時間沒有寫成日期');
      return '單號 ' + id + '，店長到期 ' + fmt(c.到期時間);
    }],
    ['單號不重複', function () {
      var ids = store.caseIdsWithPrefix(id.slice(0, 8));
      if (ids.filter(function (x) { return x === id; }).length !== 1) throw new Error('同一個單號出現不只一次');
      return '同日同店共 ' + ids.length + ' 張';
    }],
    ['待問廠商', function () { var c = act('待問廠商', 店長, { 廠商: '自我檢查' }, '待詢問廠商'); return '到期 ' + fmt(c.到期時間) + '（沿用）'; }],
    ['已問廠商', function () { act('已問廠商', 店長, { 廠商: '自我檢查', 內容: '自我檢查' }, '等廠商回覆'); }],
    ['答覆', function () {
      var c = act('答覆', 店長, { 內部說明: '自我檢查', 給客人的訊息: '自我檢查' }, '待聯絡客人');
      return '門市當班次到期 ' + fmt(c.到期時間);
    }],
    ['記錄聯絡（Line 已傳送）', function () {
      var c = act('記錄聯絡', 門市, { 管道: 'Line', 結果: '已傳送' }, '聯絡中');
      if (!Z_isDateObj(c.下次聯絡時間)) throw new Error('沒有算出下次聯絡時間');
      return '下次 ' + fmt(c.下次聯絡時間) + '，到期 ' + fmt(c.到期時間) + '，' + c.建議下一步;
    }],
    ['客人已知悉（測試單才可以）', function () {
      var c = act('已知悉', 客人, {}, '結案');
      if (c.結案類型 !== '客人已知悉') throw new Error('結案類型是「' + c.結案類型 + '」');
    }],
    ['客人追問重開（第 2 輪）', function () {
      var c = act('轉回店長', 門市, { 內部說明: '自我檢查' }, '待店長處理');
      if (Number(c.目前第幾輪) !== 2) throw new Error('輪次應為 2，實際 ' + c.目前第幾輪);
    }],
    ['擋下沒權限的動作', function () {
      try { Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 門市, 資料: { 內部說明: 'x', 給客人的訊息: 'x' } }); }
      catch (e) { if (/沒有權限/.test(e.message)) return '門市不能答覆 ✔'; throw e; }
      throw new Error('門市竟然可以答覆');
    }],
    ['作廢', function () { var c = act('作廢', 店長, { 內部說明: '自我檢查結束' }, '結案'); if (c.結案類型 !== '作廢') throw new Error('結案類型錯誤'); }],
    ['處理紀錄', function () {
      var n = Z_readRows('處理紀錄').filter(function (r) { return String(r['單號']) === id; }).length;
      if (n !== 8) throw new Error('應有 8 筆，實際 ' + n + ' 筆');
      return n + ' 筆';
    }],
    ['通知內容預覽（不發送）', function () {
      var now = new Date();
      var settings = store.settings();
      var stores = store.table('店別').map(function (r) { return { 代碼: r['代碼'], 名稱: r['名稱'] }; });
      var cases = store.openCases();
      var m = Z_buildMessages('門市待辦', cases, now, settings, stores).length;
      var hooks = ['webhook_S', 'webhook_D', 'webhook_M', 'webhook_店長', 'webhook_老闆']
        .filter(function (k) { return String(settings[k] || '').trim() !== ''; }).length;
      return '進行中案件 ' + cases.length + ' 張；現在發門市通知會有 ' + m + ' 則；Discord 已設定 ' + hooks + '/5 個頻道';
    }]
  ];

  for (var i = 0; i < steps.length; i++) {
    try {
      var note = steps[i][1]();
      lines.push('✅ ' + steps[i][0] + (note ? '：' + note : ''));
    } catch (e) {
      failed = true;
      lines.push('❌ ' + steps[i][0] + '：' + e.message);
      break;
    }
  }

  // 清除這張測試單的所有紀錄
  if (id) {
    try {
      var removed = Z_withScriptLock(function () {
        var n = 0;
        ['處理紀錄', '廠商紀錄', '聯絡客人紀錄', '客人回應', '案件'].forEach(function (name) {
          n += Z_deleteRowsById(name, id);
        });
        return n;
      });
      lines.push('🧹 已刪除測試單 ' + id + ' 的 ' + removed + ' 列紀錄');
    } catch (e) {
      lines.push('⚠️ 清除測試單失敗，請手動刪除單號 ' + id + ' 的各列：' + e.message);
    }
  }

  var title = failed ? '自我檢查：有問題 ❌' : '自我檢查：全部通過 ✅';
  var text = lines.join('\n');
  Logger.log(title + '\n' + text);
  try { SpreadsheetApp.getUi().alert(title, text, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* 從編輯器執行時沒有畫面 */ }
  return title + '\n' + text;
}

/** 刪除某張工作表裡單號欄（A 欄）等於 id 的所有列，從下往上刪 */
function Z_deleteRowsById(name, id) {
  var sh = Z_sheet(name);
  var rows = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findAll()
    .map(function (r) { return r.getRow(); })
    .filter(function (r) { return r > 1; })
    .sort(function (a, b) { return b - a; });
  rows.forEach(function (r) { sh.deleteRow(r); });
  return rows.length;
}
