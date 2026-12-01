/**
 * 流程測試。執行方式（在專案資料夾）：node tests/run.js
 * 日期備註：2026-12-05 週六、12-07 週一、12-09 週三。
 */
'use strict';
const assert = require('assert');
const { loadBackend, memoryStore, tw, test, results } = require('./harness');
const Z = loadBackend();
const eq = assert.strictEqual;
const iso = d => d.toISOString();
const end = ymd => iso(Z.Z_endOfDay(ymd));

// ───────── 工作日與到期 ─────────
test('台灣日期：深夜與凌晨不跨錯日', () => {
  eq(Z.Z_ymd(tw('2026-12-07 23:30')), '2026-12-07');
  eq(Z.Z_ymd(tw('2026-12-07 00:30')), '2026-12-07');
  eq(Z.Z_hourOf(tw('2026-12-07 15:10')), 15);
});
test('工作日：週一進來 → 週三 23:59', () => {
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-07 10:00'), 2, {})), end('2026-12-09'));
});
test('工作日：週六進來 → 週二 23:59', () => {
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-05 10:00'), 2, {})), end('2026-12-08'));
});
test('工作日：週五進來 → 下週二', () => {
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-04 18:00'), 2, {})), end('2026-12-08'));
});
test('工作日：遇到休假往後延', () => {
  const h = Z.Z_holidayMap([{ 日期: '2026/12/8', 類型: '休假' }]);
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-07 10:00'), 2, h)), end('2026-12-10'));
});
test('工作日：週六補班算工作日', () => {
  const h = Z.Z_holidayMap([{ 日期: '2026-12-12', 類型: '補班' }]);
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-11 10:00'), 2, h)), end('2026-12-14'));
});
test('日曆天：週一 22:00 進來、2 天 → 週三 23:59', () => {
  eq(iso(Z.Z_dueCalendar(tw('2026-12-07 22:00'), 2)), end('2026-12-09'));
});
test('時限字串：沿用／留空／看不懂', () => {
  eq(Z.Z_dueFromRule('沿用', new Date(), {}), undefined);
  eq(Z.Z_dueFromRule('', new Date(), {}), null);
  assert.throws(() => Z.Z_dueFromRule('兩天', new Date(), {}), /看不懂/);
});

// ───────── 單號 ─────────
test('單號格式與流水號', () => {
  const p = Z.Z_caseIdPrefix('Q', 'S', tw('2026-11-17 09:00'));
  eq(p, 'QS261117');
  eq(Z.Z_nextCaseId(p, []), 'QS26111701');
  eq(Z.Z_nextCaseId(p, ['QS26111701', 'QS26111709', 'QD26111750']), 'QS26111710');
  eq(Z.Z_nextCaseId(p, ['QS26111799']), 'QS261117100');
});
test('單號：深夜 23:30 仍算當天', () => {
  eq(Z.Z_caseIdPrefix('Q', 'M', tw('2026-11-17 23:30')), 'QM261117');
});

// ───────── 權限 ─────────
test('權限表初始勾法', () => {
  const store = memoryStore(Z);
  const p = store.table('權限');
  eq(Z.Z_can(p, '門市', '門市操作'), true);
  eq(Z.Z_can(p, '店長', '門市操作'), false);
  eq(Z.Z_can(p, '店長', '答覆'), true);
  eq(Z.Z_can(p, '門市', '看廠商細節'), false);
  eq(Z.Z_can(p, '店長', '管理系統設定'), false);
  eq(Z.Z_can(p, '老闆', '管理系統設定'), true);
  eq(Z.Z_can(p, '客人', '客人操作'), true);
  eq(Z.Z_can(p, '門市', '不存在的權限'), false);
});

// ───────── 狀態流轉（完整流程） ─────────
const 門市S = { 人員代碼: 'A01', 角色: '門市', 店別: 'S' };
const 門市D = { 人員代碼: 'B01', 角色: '門市', 店別: 'D' };
const 店長 = { 人員代碼: 'S', 角色: '店長' };
const 老闆 = { 人員代碼: 'B', 角色: '老闆' };
const 客人 = { 人員代碼: '客人', 角色: '客人' };
const 新單 = { 客人姓名: '王小明', 電話: '0912-345-678', Line: 'wang', 詢問商品: 'Arai RX-7X', 詢問內容: '有沒有 L 號', 照片: ['f1'] };

function newCase(store, now, extra) {
  return Z.Z_doAction(store, { 動作: '建檔', 資料: Object.assign({}, 新單, extra || {}), 操作者: 門市S, now: now || tw('2026-12-07 10:00') });
}

test('建檔：單號、狀態、到期、電話整理', () => {
  const store = memoryStore(Z);
  const r = newCase(store);
  eq(r.單號, 'QS26120701');
  const c = store.getCase(r.單號);
  eq(c.目前狀態, '待店長處理');
  eq(c.電話, '0912345678');
  eq(iso(c.到期時間), end('2026-12-09'));
  eq(newCase(store).單號, 'QS26120702');
});
test('建檔：沒照片不行、照片超過上限不行', () => {
  const store = memoryStore(Z);
  assert.throws(() => newCase(store, null, { 照片: [] }), /照片/);
  assert.throws(() => newCase(store, null, { 照片: ['1', '2', '3', '4'] }), /最多 3 張/);
});
test('建檔：沒有人員代碼不行', () => {
  const store = memoryStore(Z);
  assert.throws(() => Z.Z_doAction(store, { 動作: '建檔', 資料: 新單, 操作者: { 角色: '門市', 店別: 'S' } }), /人員代碼/);
});

test('完整流程：問廠商 → 退回補件 → 補件 → 答覆 → 聯絡 → 結案 → 追問重開', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  const act = (動作, 操作者, 資料, now) => Z.Z_doAction(store, { 單號: id, 動作, 操作者, 資料: 資料 || {}, now }).案件;

  let c = act('待問廠商', 店長, {}, tw('2026-12-07 11:00'));
  eq(c.目前狀態, '待詢問廠商');
  eq(iso(c.到期時間), end('2026-12-09'), '問廠商期間不暫停、不重算');

  assert.throws(() => act('已問廠商', 店長, { 廠商: 'Arai' }), /內容/);
  c = act('已問廠商', 店長, { 廠商: 'Arai', 內容: '問 L 號庫存' }, tw('2026-12-07 15:00'));
  eq(c.目前狀態, '等廠商回覆');
  eq(store.tables['廠商紀錄'].length, 2, '待問＋已問各一筆');

  assert.throws(() => act('答覆', 門市S, { 內部說明: 'x', 給客人的訊息: 'y' }), /沒有權限/);
  assert.throws(() => act('補件完成', 門市S, { 內部說明: 'x' }), /不能執行/);

  c = act('退回補件', 店長, { 內部說明: '請補內襯標籤照片' }, tw('2026-12-08 10:00'));
  eq(c.目前狀態, '待補件');
  eq(iso(c.到期時間), end('2026-12-10'));

  assert.throws(() => act('補件完成', 門市D, { 內部說明: '補' }), /本店/);
  c = act('補件完成', 門市S, { 內部說明: '已補', 照片: ['f2'] }, tw('2026-12-09 10:00'));
  eq(c.目前狀態, '待店長處理');
  eq(iso(c.到期時間), end('2026-12-11'), '回到待店長處理重新起算');
  eq(c.照片連結, JSON.stringify(['f1', 'f2']), '照片附加不覆蓋');

  assert.throws(() => act('答覆', 店長, { 內部說明: '有貨' }), /給客人的訊息/);
  c = act('答覆', 店長, { 內部說明: '有貨', 給客人的訊息: '您好，L 號有貨' }, tw('2026-12-09 14:00'));
  eq(c.目前狀態, '待聯絡客人');
  eq(iso(c.到期時間), end('2026-12-11'));
  eq(c.最新給客人的訊息, '您好，L 號有貨');

  c = act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '已傳送' }, tw('2026-12-09 16:00'));
  eq(c.目前狀態, '聯絡中');
  eq(iso(c.下次聯絡時間), iso(tw('2026-12-10 05:00')));
  eq(c.到期時間, '', '聯絡中改看下次聯絡時間');
  assert.throws(() => act('記錄聯絡', 門市S, { 管道: '電話', 結果: '未讀' }), /不能選/);

  assert.throws(() => act('結案', 門市S, { 結案類型: '客人已知悉' }), /結案類型請選/);
  c = act('結案', 門市S, { 結案類型: '已答覆' }, tw('2026-12-10 11:00'));
  eq(c.目前狀態, '結案');
  eq(c.結案類型, '已答覆');
  eq(c.結案人員代碼, 'A01');

  c = act('轉回店長', 門市S, { 內部說明: '客人追問有沒有 XL' }, tw('2026-12-12 10:00'));
  eq(c.目前狀態, '待店長處理');
  eq(c.目前第幾輪, 2);
  eq(c.結案類型, '');
  eq(iso(c.到期時間), end('2026-12-15'), '週六重開 → 下週二');
  eq(store.tables['處理紀錄'].length, 9, '建檔、待問、已問、退回、補件、答覆、聯絡、結案、轉回');
});

test('客人：有選項時只能挑選項、不能已知悉；挑完回門市', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: ['黑色', '白色'] } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '已知悉', 操作者: 客人 }), /本輪無選項/);
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: '紅色' } }), /清單內/);
  const c = Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: '白色', 意見: '想看實品' } }).案件;
  eq(c.目前狀態, '客人已回應');
  eq(store.tables['客人回應'][0].選擇的選項, '白色');
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: '黑色' } }), /不能執行/, '送出後不能改');
});
test('客人：沒選項時已知悉 → 結案（客人已知悉）', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '已知悉', 操作者: 客人 }).案件;
  eq(c.目前狀態, '結案');
  eq(c.結案類型, '客人已知悉');
});
test('客人：選項功能關閉時不能挑選項', () => {
  const store = memoryStore(Z, { settings: { 選項挑選功能: '否' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: ['x'] } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: 'x' } }), /選項功能開啟/);
});
test('作廢：店長可以、門市不行', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '作廢', 操作者: 門市S, 資料: { 內部說明: '建錯' } }), /沒有權限/);
  const c = Z.Z_doAction(store, { 單號: id, 動作: '作廢', 操作者: 店長, 資料: { 內部說明: '重複建檔' } }).案件;
  eq(c.結案類型, '作廢');
});
test('修改基本資料：留紀錄；沒改不行；結案後不行', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市S, 資料: { 電話: '0912345678' } }), /沒有任何修改/);
  const c = Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市S, 資料: { 電話: '0922 111 222' } }).案件;
  eq(c.電話, '0922111222');
  assert.ok(store.tables['處理紀錄'].slice(-1)[0].內部說明.indexOf('0922111222') >= 0);
  Z.Z_doAction(store, { 單號: id, 動作: '作廢', 操作者: 老闆, 資料: { 內部說明: 'x' } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市S, 資料: { 電話: '1' } }), /不能執行/);
});
test('老闆可以代門市建檔（需指定店別）', () => {
  const store = memoryStore(Z);
  assert.throws(() => Z.Z_doAction(store, { 動作: '建檔', 資料: 新單, 操作者: 老闆 }), /店別/);
  eq(Z.Z_doAction(store, { 動作: '建檔', 資料: Object.assign({ 店別: 'M' }, 新單), 操作者: 老闆, now: tw('2026-12-07 10:00') }).單號, 'QM26120701');
});
test('流程表沒有的單據類型會被擋（維修單尚未建）', () => {
  const store = memoryStore(Z);
  assert.throws(() => Z.Z_doAction(store, { 動作: '建檔', 單據類型: 'F', 資料: 新單, 操作者: 門市S }), /流程表沒有/);
});

// ───────── 聯絡規則 ─────────
const rules = () => memoryStore(Z).table('聯絡規則');
const rec = (管道, 結果, t) => ({ 管道, 結果, 時間: tw(t) });

test('聯絡：還沒聯絡 → 用 Line', () => {
  const p = Z.Z_contactPlan(rules(), [], {});
  eq(p.類型, '聯絡'); eq(p.管道, 'Line'); eq(p.時間, null);
});
test('聯絡：沒留 Line → 從電話開始', () => {
  eq(Z.Z_contactPlan(rules(), [], { hasLine: false }).管道, '電話');
});
test('聯絡：完整規則 Line×2 → 電話×2 → 簡訊 → 建議無法聯絡', () => {
  const r = [rec('Line', '已傳送', '2026-12-07 10:00')];
  let p = Z.Z_contactPlan(rules(), r, {});
  eq(p.類型, '查看結果'); eq(iso(p.時間), iso(tw('2026-12-07 23:00')));

  r.push(rec('Line', '未讀', '2026-12-08 11:00'));
  p = Z.Z_contactPlan(rules(), r, {});
  eq(p.類型, '聯絡'); eq(p.管道, 'Line'); eq(iso(p.時間), iso(tw('2026-12-07 23:00')), '時間從傳送那次算');

  r.push(rec('Line', '已傳送', '2026-12-08 11:05'), rec('Line', '未讀', '2026-12-09 10:00'));
  p = Z.Z_contactPlan(rules(), r, {});
  eq(p.管道, '電話'); eq(iso(p.時間), iso(tw('2026-12-09 00:05')));

  r.push(rec('電話', '未接通', '2026-12-09 10:10'));
  p = Z.Z_contactPlan(rules(), r, {});
  eq(p.管道, '電話'); eq(iso(p.時間), iso(tw('2026-12-09 23:10')));

  r.push(rec('電話', '未接通', '2026-12-10 11:00'));
  p = Z.Z_contactPlan(rules(), r, {});
  eq(p.管道, '簡訊'); eq(iso(p.時間), iso(tw('2026-12-11 00:00')));

  r.push(rec('簡訊', '已傳送', '2026-12-11 10:00'));
  p = Z.Z_contactPlan(rules(), r, {});
  eq(p.類型, '建議結案'); eq(p.結案類型, '無法聯絡'); eq(iso(p.時間), iso(tw('2026-12-11 23:00')));
});
test('聯絡：已讀未回 → 不再打電話，13 小時後建議「已答覆」結案', () => {
  const p = Z.Z_contactPlan(rules(), [rec('Line', '已傳送', '2026-12-07 10:00'), rec('Line', '已讀未回', '2026-12-08 09:00')], { readNoReplyHours: '13' });
  eq(p.類型, '建議結案'); eq(p.結案類型, '已答覆'); eq(iso(p.時間), iso(tw('2026-12-08 22:00')));
});
test('聯絡：已聯絡到 → 完成；現場也算', () => {
  eq(Z.Z_contactPlan(rules(), [rec('電話', '已聯絡到', '2026-12-07 10:00')], {}).類型, '完成');
  eq(Z.Z_contactPlan(rules(), [rec('現場／客人來電', '已聯絡到', '2026-12-07 10:00')], {}).類型, '完成');
});

// ───────── 逾時 ─────────
test('逾時：過到期時間；聯絡中過了下次聯絡那天 23:59', () => {
  eq(Z.Z_isOverdue({ 目前狀態: '待店長處理', 到期時間: Z.Z_endOfDay('2026-12-09') }, tw('2026-12-10 00:01')), true);
  eq(Z.Z_isOverdue({ 目前狀態: '待店長處理', 到期時間: Z.Z_endOfDay('2026-12-09') }, tw('2026-12-09 23:00')), false);
  const c = { 目前狀態: '聯絡中', 到期時間: '', 下次聯絡時間: tw('2026-12-09 05:00') };
  eq(Z.Z_isOverdue(c, tw('2026-12-09 20:00')), false);
  eq(Z.Z_isOverdue(c, tw('2026-12-10 00:01')), true);
  eq(Z.Z_isOverdue({ 目前狀態: '結案', 到期時間: Z.Z_endOfDay('2026-12-01') }, tw('2026-12-10 00:01')), false);
});

// ───────── 通知排程 ─────────
const S = memoryStore(Z).settings();
test('排程：10:20 發門市；12:30 已超過容許延遲不補發；已發過不重發', () => {
  const due = Z.Z_schedulesDue(tw('2026-12-09 10:20'), S, {}, {});
  eq(due.length, 1); eq(due[0].名稱, '門市待辦'); eq(due[0].小時, 10);
  eq(Z.Z_schedulesDue(tw('2026-12-09 11:59'), S, {}, {}).length, 1);
  eq(Z.Z_schedulesDue(tw('2026-12-09 12:30'), S, {}, {}).length, 0);
  const sent = {}; sent[due[0].key] = true;
  eq(Z.Z_schedulesDue(tw('2026-12-09 10:50'), S, sent, {}).length, 0);
});
test('排程：店長 15:00 只在工作日', () => {
  eq(Z.Z_schedulesDue(tw('2026-12-09 15:10'), S, {}, {})[0].名稱, '店長待問廠商');
  eq(Z.Z_schedulesDue(tw('2026-12-05 15:10'), S, {}, {}).length, 0);
  eq(Z.Z_schedulesDue(tw('2026-12-09 15:10'), S, {}, { '2026-12-09': '休假' }).length, 0);
});
test('排程：23:00 店長總結每天都發', () => {
  eq(Z.Z_schedulesDue(tw('2026-12-05 23:02'), S, {}, {})[0].名稱, '店長總結');
});

test('通知內容：只發有待辦的門市；聯絡中未到時間不列；0 件總結也發', () => {
  const now = tw('2026-12-09 10:05');
  const cases = [
    { 單號: 'QS26120701', 店別: 'S', 客人姓名: '王小明', 詢問商品: 'RX-7X', 目前狀態: '待聯絡客人', 到期時間: Z.Z_endOfDay('2026-12-10') },
    { 單號: 'QS26120702', 店別: 'S', 客人姓名: '陳', 目前狀態: '聯絡中', 下次聯絡時間: tw('2026-12-11 09:00'), 建議下一步: '請用電話' },
    { 單號: 'QS26120703', 店別: 'S', 客人姓名: '林', 目前狀態: '聯絡中', 下次聯絡時間: tw('2026-12-09 15:00'), 建議下一步: '請用電話聯絡客人', 是否測試單: '是' },
    { 單號: 'QD26120701', 店別: 'D', 客人姓名: '李', 目前狀態: '待店長處理' }
  ];
  const stores = [{ 代碼: 'S', 名稱: '中友' }, { 代碼: 'D', 名稱: '北屯' }, { 代碼: 'M', 名稱: '松竹' }];
  const msgs = Z.Z_buildMessages('門市待辦', cases, now, Object.assign({}, S, { 前台網址: 'https://x.github.io/z/' }), stores);
  eq(msgs.length, 1);
  eq(msgs[0].webhook, 'webhook_S');
  assert.ok(msgs[0].內容.indexOf('（2 件）') > 0);
  assert.ok(msgs[0].內容.indexOf('QS26120702') < 0, '下次聯絡時間還沒到');
  assert.ok(msgs[0].內容.indexOf('【測試】QS26120703') > 0);
  assert.ok(msgs[0].內容.indexOf('王○') > 0, '只顯示姓氏');
  assert.ok(msgs[0].內容.indexOf('https://x.github.io/z/#/case/QS26120701') > 0);
  eq(Z.Z_buildMessages('店長待問廠商', cases, now, S, stores).length, 0, '沒有待問廠商就不發');
  const sum = Z.Z_buildMessages('店長總結', [], now, S, stores);
  eq(sum.length, 1); assert.ok(sum[0].內容.indexOf('今日已清空') > 0);
});
test('Discord 長訊息切段（每段 ≤ 1900 字）', () => {
  const long = Array.from({ length: 100 }, (_, i) => '• 第 ' + i + ' 行 ' + 'x'.repeat(40)).join('\n');
  const parts = Z.Z_chunk(long);
  assert.ok(parts.length > 1);
  parts.forEach(p => assert.ok(p.length <= 1900));
  eq(parts.join('\n'), long);
});

// ───────── 試算表欄位與初始資料一致 ─────────
test('初始資料欄數與工作表欄名一致', () => {
  Object.keys(Z.Z_SEED).forEach(name => {
    Z.Z_SEED[name].forEach((row, i) => eq(row.length, Z.Z_SCHEMA[name].length, name + ' 第 ' + (i + 1) + ' 列欄數不對'));
  });
});
test('流程表用到的權限都存在於權限表', () => {
  const perms = Z.Z_SEED['權限'].map(r => r[0]);
  Z.Z_SEED['流程'].forEach(r => assert.ok(perms.indexOf(r[2]) >= 0, '缺權限：' + r[2]));
});

// ───────── 結果 ─────────
console.log('\n通過 ' + results.pass + ' 項，失敗 ' + results.fail + ' 項');
results.failures.forEach(f => console.log('✗ ' + f));
process.exit(results.fail ? 1 : 0);
