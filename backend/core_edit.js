/**
 * 核心：修改已送出的內容（規格 3.2.1）。
 * 不覆蓋原紀錄：舊內容放進該列的「修改紀錄」（JSON 陣列），並在處理紀錄記一筆。
 * 修改不改變狀態，所以不走流程表；權限沿用原動作的權限代號。
 *
 * 用到的 store 介面：withLock、settings、getCase、updateCase、table、append、contactRecords、
 *   updateNthFor(表名, 單號, 第幾筆, patch)——更新某張單在該表的第 n 筆（照試算表順序）
 */

var Z_HISTORY_EDIT = {
  '答覆': { perm: '答覆', state: '待聯絡客人', log: '修改答覆' },
  '退回補件': { perm: '退回補件', state: '待補件', log: '修改退回補件' },
  '補件完成': { perm: '門市操作', state: '待店長處理', log: '修改補件說明' },
  '轉回店長': { perm: '門市操作', state: '待店長處理', log: '修改追問內容' }
};

function Z_isEditLog(row) {
  return String(row['動作'] || '').indexOf('修改') === 0;
}

/**
 * 這個人現在可以改哪些：{ history: [序號…], vendor: [序號…], photos: true/false }
 * hist、vendorRows 是這張單在該表的列（照試算表順序）。
 */
function Z_editRules(c, hist, vendorRows, store, perms) {
  var has = function (p) { return perms.indexOf(p) >= 0; };
  var open = String(c.目前狀態) !== Z_CLOSED;
  var round = Number(c.目前第幾輪 || 1);
  var out = { history: [], vendor: [], photos: open && has('門市操作') };

  if (open && has('問廠商')) vendorRows.forEach(function (r, i) { out.vendor.push(i); });
  if (!open) return out;

  // 最後一筆「真正的動作」（不算修改紀錄）
  var lastReal = -1;
  hist.forEach(function (r, i) { if (!Z_isEditLog(r)) lastReal = i; });

  // 答覆：本輪最後一次答覆，門市還沒記錄任何聯絡
  var lastAnswer = -1;
  hist.forEach(function (r, i) { if (String(r['動作']) === '答覆' && Number(r['第幾輪']) === round) lastAnswer = i; });
  if (lastAnswer >= 0 && has('答覆') && String(c.目前狀態) === '待聯絡客人' &&
      store.contactRecords(c.單號, round).length === 0) {
    out.history.push(lastAnswer);
  }
  // 退回補件、補件說明、追問內容：最後一筆動作，且狀態還沒往下走
  if (lastReal >= 0) {
    var a = String(hist[lastReal]['動作']);
    var rule = Z_HISTORY_EDIT[a];
    if (a !== '答覆' && rule && has(rule.perm) && String(c.目前狀態) === rule.state) out.history.push(lastReal);
  }
  return out;
}

function Z_pushVersion(row, old, actor, now) {
  var list = Z_parseJson(row['修改紀錄'], []);
  list.push({ 時間: now instanceof Date ? now.toISOString() : now, 人員代碼: actor.人員代碼, 舊: old });
  return JSON.stringify(list);
}

/**
 * 修改一筆內容。
 * req = { 單號, 目標: '處理紀錄'|'廠商紀錄'|'照片', 序號, 資料, 操作者:{人員代碼, 角色, 店別}, perms:[…], now }
 */
function Z_doEdit(store, req) {
  return store.withLock(function () {
    var now = req.now || new Date();
    var settings = store.settings();
    var data = req.資料 || {};
    var actor = req.操作者 || {};
    var perms = req.perms || [];
    var c = store.getCase(req.單號);
    if (!c) throw new Error('找不到單號：' + req.單號);
    var hist = store.table('處理紀錄').filter(function (r) { return String(r['單號']) === String(c.單號); });
    var vendorRows = store.table('廠商紀錄').filter(function (r) { return String(r['單號']) === String(c.單號); });
    var rules = Z_editRules(c, hist, vendorRows, store, perms);
    var n = Number(req.序號);
    var round = Number(c.目前第幾輪 || 1);
    var state = String(c.目前狀態);
    var log = { 動作: '', 內部說明: '', 附加照片連結: '' };
    var text = function (k) { return data[k] === undefined || data[k] === null ? '' : String(data[k]).trim(); };

    if (req.目標 === '廠商紀錄') {
      if (rules.vendor.indexOf(n) < 0) throw new Error('這筆廠商紀錄現在不能修改');
      var v = vendorRows[n];
      var type = String(v['類型']);
      var nv = { 廠商: text('廠商'), 內容: text('內容'), 照片: Z_cleanList(data.照片) };
      if (type === '已問' && (!nv.廠商 || !nv.內容)) throw new Error('「已問」要填廠商和內容');
      if (type === '回覆' && !nv.內容) throw new Error('請填寫廠商回覆內容');
      var maxV = Number(settings['廠商照片上限'] || 8);
      if (nv.照片.length > maxV) throw new Error('照片最多 ' + maxV + ' 張');
      var oldV = { 廠商: String(v['廠商'] || ''), 內容: String(v['內容'] || ''), 照片: Z_parseJson(v['照片'], []) };
      if (JSON.stringify(oldV) === JSON.stringify(nv)) throw new Error('沒有任何修改');
      store.updateNthFor('廠商紀錄', c.單號, n, {
        廠商: nv.廠商, 內容: nv.內容, 照片: nv.照片.length ? JSON.stringify(nv.照片) : '',
        修改紀錄: Z_pushVersion(v, oldV, actor, now)
      });
      log.動作 = '修改廠商紀錄';
      log.內部說明 = '（廠商紀錄，僅後台可見）';

    } else if (req.目標 === '處理紀錄') {
      if (rules.history.indexOf(n) < 0) throw new Error('這筆紀錄現在不能修改');
      var h = hist[n];
      var act = String(h['動作']);
      var oldH = { 內部說明: String(h['內部說明'] || '') };
      var patch = { 內部說明: text('內部說明') };
      if (!patch.內部說明) throw new Error('說明不能是空的');
      if (act === '答覆') {
        oldH.給客人的訊息 = String(h['給客人的訊息'] || '');
        oldH.提供給客人的選項 = Z_parseJson(h['提供給客人的選項'], []);
        patch.給客人的訊息 = text('給客人的訊息');
        if (!patch.給客人的訊息) throw new Error('給客人的訊息不能是空的');
        var opts = Z_cleanList(data.選項);
        patch.提供給客人的選項 = JSON.stringify(opts);
        if (oldH.內部說明 === patch.內部說明 && oldH.給客人的訊息 === patch.給客人的訊息 &&
            JSON.stringify(oldH.提供給客人的選項) === patch.提供給客人的選項) throw new Error('沒有任何修改');
        c.最新給客人的訊息 = patch.給客人的訊息;
        c.本輪選項 = patch.提供給客人的選項;
        log.內部說明 = '店長修改了第 ' + h['第幾輪'] + ' 輪的答覆';
      } else {
        if (oldH.內部說明 === patch.內部說明) throw new Error('沒有任何修改');
        log.內部說明 = '說明改為：' + patch.內部說明;
      }
      patch.修改紀錄 = Z_pushVersion(h, oldH, actor, now);
      store.updateNthFor('處理紀錄', c.單號, n, patch);
      log.動作 = Z_HISTORY_EDIT[act].log;

    } else if (req.目標 === '照片') {
      if (!rules.photos) throw new Error('現在不能修改照片');
      var cur = Z_parseJson(c.照片連結, []);
      var add = Z_cleanList(data.加);
      var del = Z_cleanList(data.移除);
      var maxP = Number(settings['照片上限'] || 3);
      if (!add.length && !del.length) throw new Error('沒有任何修改');
      if (add.length > maxP) throw new Error('一次最多補加 ' + maxP + ' 張');
      del.forEach(function (f) { if (cur.indexOf(f) < 0) throw new Error('要移除的照片不在這張單裡'); });
      var next = cur.filter(function (f) { return del.indexOf(f) < 0; }).concat(add);
      if (!next.length) throw new Error('至少要留 1 張照片');
      c.照片連結 = JSON.stringify(next);
      if (del.length) c.已移除照片 = JSON.stringify(Z_parseJson(c.已移除照片, []).concat(del));
      log.動作 = '修改照片';
      log.內部說明 = [add.length ? '補加 ' + add.length + ' 張' : '', del.length ? '移除 ' + del.length + ' 張' : '']
        .filter(function (x) { return x; }).join('、');
      log.附加照片連結 = add.length ? JSON.stringify(add) : '';

    } else {
      throw new Error('不認得要修改的項目');
    }

    store.append('處理紀錄', {
      單號: c.單號, 第幾輪: round, 動作: log.動作, 前狀態: state, 後狀態: state,
      內部說明: log.內部說明, 給客人的訊息: '', 提供給客人的選項: '', 附加照片連結: log.附加照片連結,
      人員代碼: actor.人員代碼, 時間: now
    });
    if (req.目標 !== '廠商紀錄') store.updateCase(c);
    return { 單號: c.單號, 案件: c };
  });
}
