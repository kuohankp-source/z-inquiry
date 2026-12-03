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
  eq(Z.Z_can(p, '店長', '門市操作'), true, '店長到店值班也能建檔與處理門市動作（2026-12-03）');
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
const 新單 = { 客人姓名: '王小明', 電話: '0912-345-678', Line: 'wang', 詢問商品: 'Arai RX-7X', 詢問內容: '有沒有 L 號', 照片: ['f1'], 紙本照片: ['paper1'] };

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
test('建檔：紙本照片必附、只有建檔能附、超過上限不行（2026-12-03）', () => {
  const store = memoryStore(Z);
  assert.throws(() => newCase(store, null, { 紙本照片: [] }), /紙本詢問單照片/);
  assert.throws(() => newCase(store, null, { 紙本照片: [''] }), /紙本詢問單照片/);
  assert.throws(() => newCase(store, null, { 紙本照片: ['a', 'b', 'c'] }), /紙本照片最多 2 張/);
  const r = newCase(store, null, { 紙本照片: ['a', 'b'] });
  eq(r.案件.紙本照片, JSON.stringify(['a', 'b']));
  eq(r.案件.照片連結, JSON.stringify(['f1']), '紙本照片和帽款照片分開存');
  assert.throws(() => Z.Z_doAction(store, { 單號: r.單號, 動作: '作廢', 操作者: 店長, 資料: { 內部說明: 'x', 紙本照片: ['p'] } }), /不能附紙本照片/);
});

test('建檔：帽款照片選填（2026-12-03）、照片超過上限不行', () => {
  const store = memoryStore(Z);
  assert.strictEqual(newCase(store, null, { 照片: [] }).案件.目前狀態, '待店長處理');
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
  eq(iso(c.到期時間), iso(tw('2026-12-08 17:00')), '開門前送到 → 當天早班結束');

  assert.throws(() => act('補件完成', 門市D, { 內部說明: '補' }), /本店/);
  c = act('補件完成', 門市S, { 內部說明: '已補', 照片: ['f2'] }, tw('2026-12-09 10:00'));
  eq(c.目前狀態, '待店長處理');
  eq(iso(c.到期時間), end('2026-12-11'), '回到待店長處理重新起算');
  eq(c.照片連結, JSON.stringify(['f1', 'f2']), '照片附加不覆蓋');

  assert.throws(() => act('答覆', 店長, { 內部說明: '有貨' }), /給客人的訊息/);
  c = act('答覆', 店長, { 內部說明: '有貨', 給客人的訊息: '您好，L 號有貨' }, tw('2026-12-09 14:00'));
  eq(c.目前狀態, '待聯絡客人');
  eq(iso(c.到期時間), iso(tw('2026-12-09 17:00')), '早班送到 → 早班結束前要聯絡');
  eq(c.最新給客人的訊息, '您好，L 號有貨');

  c = act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '已傳送' }, tw('2026-12-09 16:00'));
  eq(c.目前狀態, '聯絡中');
  eq(iso(c.下次聯絡時間), iso(tw('2026-12-10 11:30')), '隔天早班');
  eq(iso(c.到期時間), iso(tw('2026-12-10 17:00')), '隔天早班結束前要做');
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
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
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
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '已知悉', 操作者: 客人 }).案件;
  eq(c.目前狀態, '結案');
  eq(c.結案類型, '客人已知悉');
});
test('客人：選項功能關閉時不能挑選項', () => {
  const store = memoryStore(Z, { settings: { 選項挑選功能: '否', 查詢頁對外開放: '是' } });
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
const ctxS = { shifts: Z.Z_shifts(memoryStore(Z).table('班次')), closures: {}, store: 'S' };
const nt = (at, spec) => Z.Z_nextTime(at, spec, ctxS);

test('聯絡：還沒聯絡 → 用 Line', () => {
  const p = Z.Z_contactPlan(rules(), [], {});
  eq(p.類型, '聯絡'); eq(p.管道, 'Line'); eq(p.時間, null);
});
test('聯絡：沒留 Line → 從電話開始', () => {
  eq(Z.Z_contactPlan(rules(), [], { hasLine: false }).管道, '電話');
});
test('聯絡：完整規則 Line×2 → 電話×2 → 簡訊 → 建議無法聯絡（一天最多一次，排隔天早班）', () => {
  const r = [rec('Line', '已傳送', '2026-12-07 12:00')];
  let p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.類型, '查看結果'); eq(iso(p.時間), iso(tw('2026-12-08 11:30')), '隔天早班查看');

  r.push(rec('Line', '未讀', '2026-12-08 11:40'));
  p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.類型, '聯絡'); eq(p.管道, 'Line'); eq(iso(p.時間), iso(tw('2026-12-08 11:30')), '查看完未讀，當班就再傳');

  r.push(rec('Line', '已傳送', '2026-12-08 11:45'), rec('Line', '未讀', '2026-12-09 11:35'));
  p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.管道, '電話'); eq(iso(p.時間), iso(tw('2026-12-09 11:30')));

  r.push(rec('電話', '未接通', '2026-12-09 11:40'));
  p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.管道, '電話'); eq(iso(p.時間), iso(tw('2026-12-10 11:30')), '今天打過不再打，隔天早班');

  r.push(rec('電話', '未接通', '2026-12-10 20:00'));
  p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.管道, '簡訊'); eq(iso(p.時間), iso(tw('2026-12-11 11:30')));

  r.push(rec('簡訊', '已傳送', '2026-12-11 12:00'));
  p = Z.Z_contactPlan(rules(), r, { nextTime: nt });
  eq(p.類型, '建議結案'); eq(p.結案類型, '無法聯絡'); eq(iso(p.時間), iso(tw('2026-12-12 11:30')));
});
test('聯絡：已讀未回 → 不再打電話，隔天早班建議「已答覆」結案', () => {
  const p = Z.Z_contactPlan(rules(), [rec('Line', '已傳送', '2026-12-07 12:00'), rec('Line', '已讀未回', '2026-12-08 13:00')], { nextTime: nt, readNoReplyWait: '隔天第一班' });
  eq(p.類型, '建議結案'); eq(p.結案類型, '已答覆'); eq(iso(p.時間), iso(tw('2026-12-09 11:30')));
});
test('聯絡：間隔也可以設成小時數', () => {
  const r2 = rules().map(x => Object.assign({}, x, { 間隔: '13 小時' }));
  const p = Z.Z_contactPlan(r2, [rec('電話', '未接通', '2026-12-07 12:00')], { nextTime: nt, hasLine: false });
  eq(iso(p.時間), iso(tw('2026-12-08 01:00')));
});
test('聯絡：已聯絡到 → 完成；現場也算', () => {
  eq(Z.Z_contactPlan(rules(), [rec('電話', '已聯絡到', '2026-12-07 10:00')], {}).類型, '完成');
  eq(Z.Z_contactPlan(rules(), [rec('現場／客人來電', '已聯絡到', '2026-12-07 10:00')], {}).類型, '完成');
});

// ───────── 班次 ─────────
test('當班次：早班內 → 17:00；晚班內 → 22:30；開門前 → 當天早班；打烊後 → 隔天早班', () => {
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 12:00'), ctxS)), iso(tw('2026-12-07 17:00')));
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 16:59'), ctxS)), iso(tw('2026-12-07 17:00')));
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 17:00'), ctxS)), iso(tw('2026-12-07 22:30')), '17:00 整算晚班');
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 09:00'), ctxS)), iso(tw('2026-12-07 17:00')));
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 23:00'), ctxS)), iso(tw('2026-12-08 17:00')));
});
test('門市休業：跳過休業日；只休別店不影響本店', () => {
  const ctx1 = Object.assign({}, ctxS, { closures: Z.Z_closureMap([{ 日期: '2026-12-08', 店別: '' }]) });
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-07 23:00'), ctx1)), iso(tw('2026-12-09 17:00')));
  eq(iso(Z.Z_nextDayFirstShift(tw('2026-12-07 12:00'), ctx1)), iso(tw('2026-12-09 11:30')));
  eq(iso(Z.Z_shiftDeadline(tw('2026-12-08 12:00'), ctx1)), iso(tw('2026-12-09 17:00')), '休業當天送到 → 下一個營業日');
  const ctx2 = Object.assign({}, ctxS, { closures: Z.Z_closureMap([{ 日期: '2026-12-08', 店別: 'D' }]) });
  eq(iso(Z.Z_nextDayFirstShift(tw('2026-12-07 12:00'), ctx2)), iso(tw('2026-12-08 11:30')));
});
test('班次表設定錯誤會明確報錯', () => {
  assert.throws(() => Z.Z_shifts([]), /班次表是空的/);
  assert.throws(() => Z.Z_shifts([{ 名稱: '早班', 開始: '17:00', 結束: '11:30' }]), /晚於/);
  assert.throws(() => Z.Z_nextTime(new Date(), '明天', ctxS), /看不懂/);
});

// ───────── 逾時 ─────────
test('逾時：過了到期時間、未結案才算', () => {
  eq(Z.Z_isOverdue({ 目前狀態: '待店長處理', 到期時間: Z.Z_endOfDay('2026-12-09') }, tw('2026-12-10 00:01')), true);
  eq(Z.Z_isOverdue({ 目前狀態: '待店長處理', 到期時間: Z.Z_endOfDay('2026-12-09') }, tw('2026-12-09 23:00')), false);
  eq(Z.Z_isOverdue({ 目前狀態: '聯絡中', 到期時間: tw('2026-12-09 17:00') }, tw('2026-12-09 17:01')), true);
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
  const now = tw('2026-12-09 16:05');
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

// ───────── T002 交叉檢查新增測試 ─────────

// --- 補齊漏測：工作日、時限與假日 ---
test('[T002] 工作日：連假＋週六補班交錯與跨年休假', () => {
  const h = Z.Z_holidayMap([
    { 日期: '2026-12-10', 類型: '休假' },
    { 日期: '2026-12-11', 類型: '休假' },
    { 日期: '2026-12-12', 類型: '補班' }
  ]);
  // 週三(12-09)進來：12-10休、12-11休、12-12補班(第1天)、12-13日休、12-14一(第2天)
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-09 14:00'), 2, h)), end('2026-12-14'));
  // 週六補班日(12-12)進來：12-14一(第1天)、12-15二(第2天)
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-12 10:00'), 2, h)), end('2026-12-15'));
  // 跨年：2026-12-30(三)進來，1/1(五)休假 → 12-31(第1天)、1/4(一)(第2天)
  const ny = Z.Z_holidayMap([{ 日期: tw('2027-01-01 00:00'), 類型: '休假' }]);
  eq(iso(Z.Z_dueWorkdays(tw('2026-12-30 16:00'), 2, ny)), end('2027-01-04'));
});

test('[T002][缺陷] 假日表：類型欄只含空白字元時應視為預設休假', () => {
  const h = Z.Z_holidayMap([{ 日期: '2026-12-08', 類型: '   ' }]);
  eq(Z.Z_isWorkday('2026-12-08', h), false);
});

// --- 補齊漏測：單號與權限 ---
test('[T002] 單號：不同店別流水號獨立；非法字母應拋錯', () => {
  const pS = Z.Z_caseIdPrefix('Q', 'S', tw('2026-12-07 09:00'));
  const pD = Z.Z_caseIdPrefix('Q', 'D', tw('2026-12-07 09:00'));
  eq(Z.Z_nextCaseId(pD, [pS + '01', pS + '02']), pD + '01');
  assert.throws(() => Z.Z_caseIdPrefix('q', 'S', tw('2026-12-07 09:00')), /單據類型/);
  assert.throws(() => Z.Z_caseIdPrefix('Q', '中', tw('2026-12-07 09:00')), /店別代碼/);
});

test('[T002] 權限：新增自訂角色欄不改程式即可運作', () => {
  const store = memoryStore(Z);
  const perms = store.table('權限');
  perms.forEach(r => { r['副店長'] = (r['功能代號'] === '答覆' || r['功能代號'] === '看三店案件') ? '✓' : ''; });
  eq(Z.Z_can(perms, '副店長', '答覆'), true);
  eq(Z.Z_can(perms, '副店長', '作廢'), false);
  eq(Z.Z_permsOf(perms, '副店長').join(','), '看三店案件,答覆');
});

// --- 補齊漏測：流程白名單、時限不暫停、多輪獨立、跨店與結案 ---
test('[T002] 廠商往返：記錄廠商回覆不變狀態、不重算到期、不洩漏細節給處理紀錄', () => {
  const store = memoryStore(Z);
  const id = newCase(store, tw('2026-12-07 10:00')).單號;
  const due0 = store.getCase(id).到期時間;
  Z.Z_doAction(store, { 單號: id, 動作: '已問廠商', 操作者: 店長, 資料: { 廠商: 'SHOEI', 內容: '進價 15000 問庫存' }, now: tw('2026-12-07 14:00') });
  let c = Z.Z_doAction(store, { 單號: id, 動作: '記錄廠商回覆', 操作者: 店長, 資料: { 廠商: 'SHOEI', 內容: '廠商報價缺貨兩週' }, now: tw('2026-12-08 10:00') }).案件;
  eq(c.目前狀態, '等廠商回覆');
  eq(iso(c.到期時間), iso(due0), '記錄廠商回覆不可重算到期時間');
  eq(store.tables['廠商紀錄'].slice(-1)[0].類型, '回覆');
  assert.ok(store.tables['處理紀錄'].slice(-1)[0].內部說明.indexOf('缺貨') < 0, '處理紀錄不可外洩廠商內容');
  // 改問另一家：等廠商回覆 → 待詢問廠商，仍沿用原到期時間
  c = Z.Z_doAction(store, { 單號: id, 動作: '待問廠商', 操作者: 店長, 資料: { 廠商: 'Arai' }, now: tw('2026-12-08 15:00') }).案件;
  eq(c.目前狀態, '待詢問廠商');
  eq(iso(c.到期時間), iso(due0));
});

test('[T002] 結案權限與狀態：待補件可結案、非往來廠商可結案、待店長處理不能結案', () => {
  const store = memoryStore(Z);
  const id1 = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id1, 動作: '結案', 操作者: 門市S, 資料: { 結案類型: '客人取消' } }), /不能執行/);
  Z.Z_doAction(store, { 單號: id1, 動作: '退回補件', 操作者: 店長, 資料: { 內部說明: '補角度' } });
  const c1 = Z.Z_doAction(store, { 單號: id1, 動作: '結案', 操作者: 門市S, 資料: { 結案類型: '客人取消' } }).案件;
  eq(c1.目前狀態, '結案'); eq(c1.結案類型, '客人取消');

  const id2 = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id2, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: '非往來', 給客人的訊息: '抱歉目前無代理此品牌' } });
  const c2 = Z.Z_doAction(store, { 單號: id2, 動作: '結案', 操作者: 門市S, 資料: { 結案類型: '非往來廠商' } }).案件;
  eq(c2.結案類型, '非往來廠商');
});

test('[T002] 跨店防護：他店門市無法聯絡、結案或修改基本資料', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市D, 資料: { 詢問商品: '改掉' } }), /本店/);
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'ok', 給客人的訊息: 'ok' } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '記錄聯絡', 操作者: 門市D, 資料: { 管道: '電話', 結果: '未接通' } }), /本店/);
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '結案', 操作者: 門市D, 資料: { 結案類型: '已答覆' } }), /本店/);
});

test('[T002] 客人操作：在「聯絡中」狀態也能執行已知悉與挑選項', () => {
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
  const id1 = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id1, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  Z.Z_doAction(store, { 單號: id1, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: 'Line', 結果: '已傳送' }, now: tw('2026-12-07 11:00') });
  const c1 = Z.Z_doAction(store, { 單號: id1, 動作: '已知悉', 操作者: 客人 }).案件;
  eq(c1.目前狀態, '結案'); eq(c1.結案類型, '客人已知悉');

  const id2 = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id2, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: ['L', 'XL'] } });
  Z.Z_doAction(store, { 單號: id2, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: 'Line', 結果: '已傳送' }, now: tw('2026-12-07 11:00') });
  const c2 = Z.Z_doAction(store, { 單號: id2, 動作: '挑選項', 操作者: 客人, 資料: { 選項: 'XL' } }).案件;
  eq(c2.目前狀態, '客人已回應');
});

test('[T002] 第 2 輪聯絡次數與規則獨立從頭計算（不混用第 1 輪）', () => {
  const store = memoryStore(Z);
  const id = newCase(store, tw('2026-12-07 10:00')).單號;
  const act = (動作, 操作者, 資料, now) => Z.Z_doAction(store, { 單號: id, 動作, 操作者, 資料: 資料 || {}, now }).案件;
  act('答覆', 店長, { 內部說明: 'r1', 給客人的訊息: 'r1' }, tw('2026-12-07 11:00'));
  act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '已傳送' }, tw('2026-12-07 12:00'));
  act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '未讀' }, tw('2026-12-08 10:00'));
  act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '已傳送' }, tw('2026-12-08 10:05'));
  act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '未讀' }, tw('2026-12-09 10:00'));
  act('記錄聯絡', 門市S, { 管道: '電話', 結果: '未接通' }, tw('2026-12-09 10:10'));
  act('記錄聯絡', 門市S, { 管道: '電話', 結果: '未接通' }, tw('2026-12-10 10:10'));
  let c = act('記錄聯絡', 門市S, { 管道: '簡訊', 結果: '已傳送' }, tw('2026-12-11 10:10'));
  assert.ok(c.建議下一步.indexOf('無法聯絡') >= 0);

  // 追問進入第 2 輪並答覆
  act('轉回店長', 門市S, { 內部說明: '客人又回來問' }, tw('2026-12-12 10:00'));
  c = act('答覆', 店長, { 內部說明: 'r2', 給客人的訊息: 'r2' }, tw('2026-12-12 11:00'));
  eq(c.本輪聯絡次數, 0);
  c = act('記錄聯絡', 門市S, { 管道: 'Line', 結果: '已傳送' }, tw('2026-12-12 12:00'));
  eq(c.本輪聯絡次數, 1);
  assert.ok(c.建議下一步.indexOf('查看Line') >= 0, '第 2 輪應從 Line 第一步重新起算');
});

test('[T002] 沒留 Line 走完完整聯絡流程（電話×2 → 簡訊 → 建議無法聯絡）', () => {
  const store = memoryStore(Z);
  const id = newCase(store, tw('2026-12-07 10:00'), { Line: '' }).單號;
  const act = (動作, 操作者, 資料, now) => Z.Z_doAction(store, { 單號: id, 動作, 操作者, 資料: 資料 || {}, now }).案件;
  act('答覆', 店長, { 內部說明: 'ok', 給客人的訊息: 'ok' }, tw('2026-12-07 11:00'));
  let c = act('記錄聯絡', 門市S, { 管道: '電話', 結果: '未接通' }, tw('2026-12-07 12:00'));
  assert.ok(c.建議下一步.indexOf('電話') >= 0);
  c = act('記錄聯絡', 門市S, { 管道: '電話', 結果: '未接通' }, tw('2026-12-08 10:00'));
  assert.ok(c.建議下一步.indexOf('簡訊') >= 0);
  c = act('記錄聯絡', 門市S, { 管道: '簡訊', 結果: '已傳送' }, tw('2026-12-09 10:00'));
  assert.ok(c.建議下一步.indexOf('無法聯絡') >= 0);
});

// --- 補齊漏測：通知排程 ---
test('[T002] 排程：週六補班日 15:00 應發店長待問廠商；門市待辦涵蓋待補件與客人已回應', () => {
  const h = Z.Z_holidayMap([{ 日期: '2026-12-12', 類型: '補班' }]);
  const due = Z.Z_schedulesDue(tw('2026-12-12 15:05'), S, {}, h);
  eq(due.length, 1); eq(due[0].名稱, '店長待問廠商');

  const now = tw('2026-12-09 10:05');
  const cases = [
    { 單號: 'QS26120701', 店別: 'S', 客人姓名: '張三', 目前狀態: '待補件' },
    { 單號: 'QS26120702', 店別: 'S', 客人姓名: '李四', 目前狀態: '客人已回應' },
    { 單號: 'QS26120703', 店別: 'S', 客人姓名: '王五', 目前狀態: '待詢問廠商' },
    { 單號: 'QS26120704', 店別: 'S', 客人姓名: '趙六', 目前狀態: '結案' }
  ];
  const todos = Z.Z_storeTodos(cases, 'S', now);
  eq(todos.map(c => c.單號).join(','), 'QS26120701,QS26120702');
});

// --- 揭露規格不符或潛在缺陷的測試（若失敗保留供後續修復驗證） ---
test('[T002][缺陷] 查詢頁對外開放為「否」時，客人不可操作非測試單（規格 4.3）', () => {
  const store = memoryStore(Z); // 預設 查詢頁對外開放 = '否'
  const realId = newCase(store).單號; // 非測試單
  Z.Z_doAction(store, { 單號: realId, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  assert.throws(() => Z.Z_doAction(store, { 單號: realId, 動作: '已知悉', 操作者: 客人 }), /測試|對外開放/);

  const testId = newCase(store, null, { 是否測試單: '是' }).單號;
  Z.Z_doAction(store, { 單號: testId, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  eq(Z.Z_doAction(store, { 單號: testId, 動作: '已知悉', 操作者: 客人 }).案件.結案類型, '客人已知悉');
});

test('[T002][缺陷] 已「作廢」的誤建單不應被門市透過「轉回店長」復活（規格 2.3、3.2）', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '作廢', 操作者: 店長, 資料: { 內部說明: '重複建檔' } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '轉回店長', 操作者: 門市S, 資料: { 內部說明: '追問' } }), /作廢/);
});

test('[T002][缺陷] 聯絡規則：門市改傳簡訊時，不應提示「查看 Line」（規格 3.5）', () => {
  // Claude 調整：簡訊看不到已讀，不應出現「查看是否已讀」；下一步照規則（步驟 2 再傳 Line）是正確的
  const p = Z.Z_contactPlan(rules(), [rec('簡訊', '已傳送', '2026-12-07 12:00')], { hasLine: true, nextTime: nt });
  assert.notStrictEqual(p.類型, '查看結果', '改用簡訊不應要求查看是否已讀，實際：' + p.說明);
  eq(iso(p.時間), iso(tw('2026-12-08 11:30')));
});

test('[T002][缺陷] 聯絡規則：客人沒留 Line 但門市改傳 Line，不應提示「查看電話是否已讀」（規格 3.5）', () => {
  const p = Z.Z_contactPlan(rules(), [rec('Line', '已傳送', '2026-12-07 10:00')], { hasLine: false });
  eq(p.管道, 'Line');
  assert.ok(p.說明.indexOf('電話') < 0, '實際：' + p.說明);
});

test('[T002][缺陷] 建檔與修改基本資料：電話洗完為空或清空必填欄應被擋（規格 4.1）', () => {
  const store = memoryStore(Z);
  assert.throws(() => newCase(store, null, { 電話: '---' }), /電話/);
  const id = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市S, 資料: { 客人姓名: '   ' } }), /客人姓名/);
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '修改基本資料', 操作者: 門市S, 資料: { 電話: 'abc' } }), /電話/);
});

test('[T002] 建檔：照片陣列只含空字串視為沒照片（照片已改選填）', () => {
  const store = memoryStore(Z);
  const r = newCase(store, null, { 照片: [''] });
  assert.strictEqual(JSON.parse(r.案件.照片連結 || '[]').length, 0);
});

test('[T002][缺陷] 建檔：不存在的店別代碼應被擋（避免產生孤兒單）', () => {
  const store = memoryStore(Z);
  assert.throws(() => Z.Z_doAction(store, { 動作: '建檔', 資料: Object.assign({ 店別: 'X' }, 新單), 操作者: 老闆 }), /店別/);
});

test('[T002][缺陷] 答覆選項前後有空白時應 trim，避免客人挑選項比對失敗', () => {
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: [' 黑色 ', '白色'] } });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: '黑色' } }).案件;
  eq(c.目前狀態, '客人已回應');
});

test('[T002][缺陷] 客人挑選項進入「客人已回應」後應清除殘留的下次聯絡時間', () => {
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: ['黑色', '白色'] } });
  Z.Z_doAction(store, { 單號: id, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: 'Line', 結果: '已傳送' }, now: tw('2026-12-07 10:00') });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '挑選項', 操作者: 客人, 資料: { 選項: '黑色' }, now: tw('2026-12-07 12:00') }).案件;
  eq(c.下次聯絡時間, '');
});

test('[T002][缺陷] 動作執行中途失敗不應殘留明細紀錄（寫入原子性）', () => {
  const store = memoryStore(Z, { settings: { 時限_聯絡中: '格式錯誤' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: 'Line', 結果: '已傳送' } }), /看不懂/);
  eq(store.tables['聯絡客人紀錄'].length, 0, '動作失敗不該留下孤兒聯絡紀錄');
});

test('[T002][缺陷] Discord 切段：單行超過 1900 字也應保證每段不超限', () => {
  const singleLongLine = '• ' + 'a'.repeat(2500);
  const parts = Z.Z_chunk(singleLongLine, 1900);
  assert.ok(parts.length >= 2);
  parts.forEach(p => assert.ok(p.length <= 1900, '單段長度超過 1900：' + p.length));
});


// ───────── Claude 修正後補充測試 ─────────
test('排程：23 點總結漏跑，00:30 仍補發（算前一天）', () => {
  const due = Z.Z_schedulesDue(tw('2026-12-10 00:30'), S, {}, {});
  eq(due.length, 1); eq(due[0].名稱, '店長總結'); eq(due[0].日期, '2026-12-09');
  eq(Z.Z_schedulesDue(tw('2026-12-10 01:10'), S, {}, {}).length, 0);
});
test('店長晚上 23:00 答覆 → 門市隔天早班結束前要第一次聯絡', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  const c = Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' }, now: tw('2026-12-07 23:00') }).案件;
  eq(iso(c.到期時間), iso(tw('2026-12-08 17:00')));
});
test('已聯絡到 → 這一班結束前要結案或轉回', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' }, now: tw('2026-12-07 13:00') });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: '電話', 結果: '已聯絡到' }, now: tw('2026-12-07 18:00') }).案件;
  eq(iso(c.到期時間), iso(tw('2026-12-07 22:30')));
  eq(c.下次聯絡時間, '');
});
test('聯絡次數：Line 已傳送後已聯絡到只算 1 次；查看結果不算', () => {
  eq(Z.Z_countAttempts([{ 管道: 'Line', 結果: '已傳送' }, { 管道: 'Line', 結果: '已聯絡到' }]), 1);
  eq(Z.Z_countAttempts([{ 管道: 'Line', 結果: '已傳送' }, { 管道: 'Line', 結果: '未讀' }, { 管道: '電話', 結果: '未接通' }]), 2);
  eq(Z.Z_countAttempts([{ 管道: '電話', 結果: '已聯絡到' }]), 1);
});
test('照片只有建檔、補件、追問能附', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  assert.throws(() => Z.Z_doAction(store, { 單號: id, 動作: '作廢', 操作者: 店長, 資料: { 內部說明: 'x', 照片: ['p'] } }), /不能附照片/);
});
test('選項功能關閉後，已附選項的單客人仍可按已知悉（不卡死）', () => {
  const store = memoryStore(Z, { settings: { 查詢頁對外開放: '是' } });
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b', 選項: ['x'] } });
  store.tables['系統設定'].find(r => r['設定名稱'] === '選項挑選功能')['值'] = '否';
  eq(Z.Z_doAction(store, { 單號: id, 動作: '已知悉', 操作者: 客人 }).案件.結案類型, '客人已知悉');
});
test('聯絡規則設成循環會明確報錯，不會卡住', () => {
  const loop = [{ 步驟: 1, 管道: 'Line', 間隔小時: 13, 下一步: '2' }, { 步驟: 2, 管道: 'Line', 間隔小時: 13, 下一步: '1' }];
  assert.throws(() => Z.Z_contactPlan(loop, [], { hasLine: false }), /繞成圈/);
});
test('日期字串沒有時區時當台灣時間；看不懂的日期回傳 null', () => {
  eq(iso(Z.Z_toDate('2026-12-09 10:00')), iso(tw('2026-12-09 10:00')));
  eq(Z.Z_toDate('不是日期'), null);
});
test('結案後清掉下次聯絡時間', () => {
  const store = memoryStore(Z);
  const id = newCase(store).單號;
  Z.Z_doAction(store, { 單號: id, 動作: '答覆', 操作者: 店長, 資料: { 內部說明: 'a', 給客人的訊息: 'b' } });
  Z.Z_doAction(store, { 單號: id, 動作: '記錄聯絡', 操作者: 門市S, 資料: { 管道: 'Line', 結果: '已傳送' } });
  const c = Z.Z_doAction(store, { 單號: id, 動作: '結案', 操作者: 門市S, 資料: { 結案類型: '已答覆' } }).案件;
  eq(c.下次聯絡時間, ''); eq(c.建議下一步, '');
});

// ───────── 前台 API ─────────
require('./api_tests')(Z);

// ───────── 結果 ─────────
console.log('\n通過 ' + results.pass + ' 項，失敗 ' + results.fail + ' 項');
results.failures.forEach(f => console.log('✗ ' + f));
process.exit(results.fail ? 1 : 0);
