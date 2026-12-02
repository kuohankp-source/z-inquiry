/**
 * 核心：登入與角色。
 * 人員、密碼、裝置都直接讀「店面知識系統」試算表（users、devices），只讀不寫、不複製密碼。
 *   users：code、name、password、role、active
 *   devices：deviceCode、store、label、token、active
 * 角色：users.role 依系統設定「角色對照」（staff=門市,admin=老闆）換算；例外寫在 Z 專案「角色調整」表。
 */

function Z_err(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

/** 'staff=門市,admin=老闆' → { staff:'門市', admin:'老闆' } */
function Z_parseRoleMap(s) {
  var m = {};
  Z_splitList(s || 'staff=門市,admin=老闆').forEach(function (pair) {
    var kv = pair.split('=');
    if (kv.length === 2) m[kv[0].trim().toLowerCase()] = kv[1].trim();
  });
  return m;
}

function Z_normCode(v) {
  return String(v === undefined || v === null ? '' : v).trim().toUpperCase();
}

function Z_roleOf(userRow, overrides, settings) {
  var code = Z_normCode(userRow.code);
  for (var i = 0; i < (overrides || []).length; i++) {
    if (Z_normCode(overrides[i]['人員代碼']) === code && String(overrides[i]['角色'] || '').trim()) {
      return String(overrides[i]['角色']).trim();
    }
  }
  var map = Z_parseRoleMap(settings['角色對照']);
  return map[String(userRow.role || '').trim().toLowerCase()] || '';
}

function Z_storeName(code, storeRows) {
  for (var i = 0; i < (storeRows || []).length; i++) {
    if (String(storeRows[i]['代碼']).trim() === code) return String(storeRows[i]['名稱']).trim();
  }
  return '';
}

/** 依裝置鑰匙找裝置；找不到或停用 → device_invalid */
function Z_findDevice(devices, deviceToken, storeRows) {
  var t = String(deviceToken || '').trim();
  // 店面知識系統把裝置碼存成 JSON 字串（前後有引號）；前台沒拆掉時這裡也拆
  if (t.length >= 2 && t.charAt(0) === '"' && t.charAt(t.length - 1) === '"') t = t.slice(1, -1).trim();
  if (t === '') throw Z_err('device_invalid', '這台裝置還沒在店面知識系統登記');
  for (var i = 0; i < (devices || []).length; i++) {
    var d = devices[i];
    if (String(d.token || '').trim() === t && Z_truthy(d.active)) {
      var store = String(d.store || '').trim().toUpperCase();
      return { label: String(d.label || '').trim(), store: store, storeName: Z_storeName(store, storeRows) };
    }
  }
  throw Z_err('device_invalid', '這台裝置的登記已失效或停用，請到店面知識系統重新登記');
}

/**
 * 檢查登入。成功回傳 { user, device }；失敗丟出 device_invalid / login_failed。
 * 門市同事只能在有店別的裝置登入（店別由裝置決定）。
 */
function Z_checkLogin(k, deviceToken, code, password) {
  var device = Z_findDevice(k.devices, deviceToken, k.stores);
  var c = Z_normCode(code);
  var pw = String(password === undefined || password === null ? '' : password).trim();
  if (c === '' || pw === '') throw Z_err('login_failed', '請輸入人員代碼和密碼');
  var row = null;
  for (var i = 0; i < (k.users || []).length; i++) {
    if (Z_normCode(k.users[i].code) === c) { row = k.users[i]; break; }
  }
  if (!row || !Z_truthy(row.active) || String(row.password === undefined ? '' : row.password).trim() !== pw) {
    throw Z_err('login_failed', '人員代碼或密碼不正確');
  }
  var role = Z_roleOf(row, k.overrides, k.settings);
  if (!role) throw Z_err('login_failed', '這個人員沒有設定 Z 專案的角色，請聯絡老闆');
  if (role === '門市' && !device.store) {
    throw Z_err('forbidden', '這台裝置不屬於任何門市，門市同事請用店內的平板或手機登入');
  }
  return {
    device: device,
    user: { code: Z_normCode(row.code), name: String(row.name || '').trim(), role: role,
      store: device.store, storeName: device.storeName }
  };
}
