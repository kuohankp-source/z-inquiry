/**
 * 核心：單號。
 * 格式：類型字母 + 店別 + YYMMDD + 當日流水號（2 位數，超過 99 自動 3 位數）
 * 例：QS26111701
 * 取號時的鎖定在 store.withLock 處理，這裡只做計算。
 */

function Z_caseIdPrefix(docType, storeCode, at) {
  if (!/^[A-Z]$/.test(String(docType))) throw new Error('單據類型字母不正確：' + docType);
  if (!/^[A-Z]$/.test(String(storeCode))) throw new Error('店別代碼不正確：' + storeCode);
  return docType + storeCode + Z_ymd(at).replace(/-/g, '').slice(2);
}

function Z_nextCaseId(prefix, existingIds) {
  var max = 0;
  (existingIds || []).forEach(function (id) {
    id = String(id);
    if (id.indexOf(prefix) !== 0) return;
    var rest = id.slice(prefix.length);
    if (!/^\d+$/.test(rest)) return;
    var n = parseInt(rest, 10);
    if (n > max) max = n;
  });
  var s = String(max + 1);
  if (s.length < 2) s = '0' + s;
  return prefix + s;
}
