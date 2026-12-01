/**
 * 核心：權限。權限表每列一個功能，每個角色一欄，打勾即有權限。
 * 新增角色＝在權限表新增一欄，不改程式。
 */

function Z_truthy(v) {
  if (v === true || v === 1) return true;
  var s = String(v === undefined || v === null ? '' : v).trim().toUpperCase();
  return s === 'TRUE' || s === '是' || s === '✓' || s === 'V' || s === 'Y' || s === '1';
}

function Z_can(permRows, role, key) {
  for (var i = 0; i < (permRows || []).length; i++) {
    if (String(permRows[i]['功能代號']).trim() === key) return Z_truthy(permRows[i][role]);
  }
  return false;
}

/** 某角色擁有的全部權限代號（前台用來決定顯示哪些按鈕） */
function Z_permsOf(permRows, role) {
  return (permRows || []).filter(function (r) { return Z_truthy(r[role]); })
    .map(function (r) { return String(r['功能代號']).trim(); });
}
