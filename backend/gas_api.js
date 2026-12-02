/**
 * Apps Script 專用：網頁應用程式入口（前台呼叫這裡）。
 * 規則都在 core_api.js；這裡只負責提供 Google 服務（試算表、快取、雲端硬碟、Discord）。
 */

function doGet() {
  return ContentService.createTextOutput('Z專案 詢問單後端運作中').setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = Z_api(req, Z_gasEnv());
  } catch (err) {
    out = { ok: false, error: err.code || 'server', message: err.code ? err.message : '系統錯誤：' + err.message };
    if (!err.code) console.error(err && err.stack || err);
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function Z_gasEnv() {
  var cache = CacheService.getScriptCache();
  var store = Z_sheetStore();
  return {
    store: store,
    knowledge: Z_knowledgeReader(store),
    sessions: {
      create: function (user, minutes) {
        var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
        cache.put('Z_sess_' + token, JSON.stringify(user), Math.min(21600, minutes * 60));
        return token;
      },
      get: function (token, minutes) {
        if (!token) return null;
        var hit = cache.get('Z_sess_' + token);
        if (!hit) return null;
        cache.put('Z_sess_' + token, hit, Math.min(21600, minutes * 60)); // 有操作就延長
        return JSON.parse(hit);
      },
      drop: function (token) { if (token) cache.remove('Z_sess_' + token); }
    },
    guard: {
      blocked: function (key, limit) { return Number(cache.get('Z_fail_' + key) || 0) >= limit; },
      fail: function (key) { cache.put('Z_fail_' + key, String(Number(cache.get('Z_fail_' + key) || 0) + 1), 900); },
      reset: function (key) { cache.remove('Z_fail_' + key); }
    },
    files: {
      save: function (mime, b64) {
        var folder = Z_photoFolder(store);
        var ext = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
        var name = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmmss') + '-' +
          Utilities.getUuid().slice(0, 8) + ext;
        return folder.createFile(Utilities.newBlob(Utilities.base64Decode(b64), mime, name)).getId();
      },
      read: function (fileId) {
        var file = DriveApp.getFileById(fileId);
        var folderId = Z_photoFolder(store).getId();
        var parents = file.getParents(), inFolder = false;
        while (parents.hasNext()) { if (parents.next().getId() === folderId) inFolder = true; }
        if (!inFolder) throw Z_err('forbidden', '看不到這張照片');
        var blob = file.getBlob();
        return { mimeType: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
      }
    },
    notify: function (webhookKey, text) {
      var url = String(store.settings()[webhookKey] || '').trim();
      if (url) Z_sendDiscord(url, text);
    }
  };
}

function Z_photoFolder(store) {
  var id = String(store.settings()['照片資料夾ID'] || '').trim();
  if (!id) throw Z_err('server', '還沒建立照片資料夾，請老闆在試算表執行「Z專案 → 初始化／補齊工作表」');
  return DriveApp.getFolderById(id);
}

/**
 * 讀店面知識系統（只讀）。裝置清單快取 10 分鐘；人員（含密碼）不快取，登入時才讀。
 */
function Z_knowledgeReader(store) {
  function sheetRows(name) {
    var id = String(store.settings()['知識系統試算表ID'] || '').trim();
    if (!id) throw Z_err('server', '系統設定缺少「知識系統試算表ID」');
    var sh = SpreadsheetApp.openById(id).getSheetByName(name);
    if (!sh) throw Z_err('server', '店面知識系統找不到「' + name + '」工作表');
    var values = sh.getDataRange().getValues();
    var head = values.shift().map(function (h) { return String(h).trim(); });
    return values.filter(Z_rowHasData).map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = r[i]; });
      return o;
    });
  }
  return {
    users: function () { return sheetRows('users'); },
    devices: function (fresh) {
      var cache = CacheService.getScriptCache();
      var hit = fresh ? null : cache.get('Z_k_devices');
      if (hit) return JSON.parse(hit);
      var rows = sheetRows('devices').map(function (d) {
        return { store: d.store, label: d.label, token: d.token, active: d.active };
      });
      cache.put('Z_k_devices', JSON.stringify(rows), 600);
      return rows;
    }
  };
}
