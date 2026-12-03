/**
 * 前台 API 測試（規格/API.md）。由 run.js 載入。
 */
'use strict';
const assert = require('assert');
const { memoryEnv, tw, test } = require('./harness');
const eq = assert.strictEqual;

module.exports = function (Z) {
  const now = tw('2026-12-07 12:00');
  const call = (env, req) => Z.Z_api(req, env);
  const fails = (env, req, code) => {
    try { call(env, req); } catch (e) { eq(e.code, code, '錯誤代碼應為 ' + code + '，實際 ' + e.code + '：' + e.message); return e; }
    throw new Error('應該失敗（' + code + '）卻成功了');
  };
  const loginAs = (env, token, code, pw) => call(env, { action: 'login', deviceToken: token, code, password: pw });

  // ───── 登入 ─────
  test('API 裝置：已登記的認得、沒登記或停用的擋下', () => {
    const env = memoryEnv(Z, { now });
    eq(call(env, { action: 'device', deviceToken: 'tok-S' }).device.storeName, '中友');
    fails(env, { action: 'device', deviceToken: '' }, 'device_invalid');
    fails(env, { action: 'device', deviceToken: 'tok-off' }, 'device_invalid');
  });
  test('API 裝置碼帶引號（店面知識系統用 JSON 存）也認得', () => {
    const env = memoryEnv(Z, { now });
    eq(call(env, { action: 'device', deviceToken: '"tok-S"' }).device.storeName, '中友');
    eq(loginAs(env, '"tok-S"', 'A01', '1234').user.store, 'S');
  });
  test('API 登入：門市成功，店別由裝置決定；數字密碼可比對', () => {
    const env = memoryEnv(Z, { now });
    const r = loginAs(env, 'tok-D', 'a01', '1234');
    eq(r.user.role, '門市'); eq(r.user.store, 'D'); eq(r.user.storeName, '北屯'); eq(r.idleMinutes, 30);
    assert.ok(r.perms.indexOf('門市操作') >= 0);
    assert.ok(r.session);
  });
  test('API 登入：店長由角色調整表對到店長、老闆是 admin', () => {
    const env = memoryEnv(Z, { now });
    eq(loginAs(env, 'tok-B', 'S', '9999').user.role, '店長');
    eq(loginAs(env, 'tok-B', 'B', '8888').user.role, '老闆');
  });
  test('API 登入：密碼錯、停用、門市用沒店別的裝置都擋', () => {
    const env = memoryEnv(Z, { now });
    fails(env, { action: 'login', deviceToken: 'tok-S', code: 'A01', password: '0000' }, 'login_failed');
    fails(env, { action: 'login', deviceToken: 'tok-S', code: 'A02', password: '1111' }, 'login_failed');
    fails(env, { action: 'login', deviceToken: 'tok-B', code: 'A01', password: '1234' }, 'forbidden');
  });
  test('API 登入：錯 5 次鎖住，鎖住時密碼對也不行', () => {
    const env = memoryEnv(Z, { now });
    for (let i = 0; i < 5; i++) fails(env, { action: 'login', deviceToken: 'tok-S', code: 'A01', password: '0' }, 'login_failed');
    fails(env, { action: 'login', deviceToken: 'tok-S', code: 'A01', password: '1234' }, 'login_locked');
  });
  test('API 登入錯誤訊息不透露密碼', () => {
    const env = memoryEnv(Z, { now });
    const e = fails(env, { action: 'login', deviceToken: 'tok-S', code: 'A01', password: '0' }, 'login_failed');
    assert.ok(e.message.indexOf('1234') < 0);
  });
  test('API 沒登入或登出後 → session_expired', () => {
    const env = memoryEnv(Z, { now });
    fails(env, { action: 'home', session: 'nope' }, 'session_expired');
    const s = loginAs(env, 'tok-S', 'A01', '1234').session;
    call(env, { action: 'logout', session: s });
    fails(env, { action: 'home', session: s }, 'session_expired');
  });

  // ───── 門市流程 ─────
  function setup() {
    const env = memoryEnv(Z, { now });
    const s = loginAs(env, 'tok-S', 'A01', '1234').session;
    const boss = loginAs(env, 'tok-B', 'S', '9999').session;
    return { env, s, boss };
  }
  function create(env, s, extra) {
    const f = call(env, { action: 'upload', session: s, mimeType: 'image/jpeg', data: 'AAAA' }).fileId;
    const p = call(env, { action: 'upload', session: s, mimeType: 'image/jpeg', data: 'PAPR' }).fileId;
    return call(env, { action: 'act', session: s, 動作: '建檔', 資料: Object.assign({
      客人姓名: '王小明', 電話: '0912-345-678', 詢問商品: 'RX-7X', 詢問內容: '有 L 號嗎', 照片: [f], 紙本照片: [p] }, extra || {}) });
  }

  test('API 建檔 → 首頁看不到（在店長手上）→ 店長答覆後出現在門市待辦', () => {
    const { env, s, boss } = setup();
    const r = create(env, s);
    eq(r.id, 'QS26120701'); eq(r.case.目前狀態, '待店長處理'); eq(r.case.電話, '0912345678');
    eq(call(env, { action: 'home', session: s }).todos.length, 0);
    call(env, { action: 'act', session: boss, id: r.id, 動作: '答覆', 資料: { 內部說明: '有貨', 給客人的訊息: '您好，有貨' } });
    const h = call(env, { action: 'home', session: s });
    eq(h.todos.length, 1); eq(h.todos[0].目前狀態, '待聯絡客人');
    eq(h.options.查詢頁對外開放, false); eq(h.options.查詢頁網址, 'https://kuohankp-source.github.io/z-inquiry/q/');
    eq(JSON.stringify(h.options.結案類型), JSON.stringify(['已答覆', '無法聯絡', '客人取消', '非往來廠商']));
  });
  test('API 案件詳情：門市的可用動作、看不到廠商紀錄；店長看得到', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    call(env, { action: 'act', session: boss, id, 動作: '已問廠商', 資料: { 廠商: 'Arai', 內容: '進價問題' } });
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '您好' } });
    const d = call(env, { action: 'case', session: s, id });
    eq(JSON.stringify(d.actions.slice().sort()), JSON.stringify(['修改基本資料', '結案', '記錄聯絡', '轉回店長'].sort()));
    eq(d.vendor, undefined, '門市不能看廠商紀錄');
    eq(d.case.最新給客人的訊息, '您好');
    eq(d.history.length, 3);
    assert.ok(JSON.stringify(d).indexOf('進價') < 0, '廠商內容不能出現在門市的回應裡');
    const d2 = call(env, { action: 'case', session: boss, id });
    eq(d2.vendor.length, 1);
  });
  test('API 記錄聯絡 → 結案；動作錯誤回 invalid', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    fails(env, { action: 'act', session: s, id, 動作: '結案', 資料: { 結案類型: '已答覆' } }, 'invalid');
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '您好' } });
    const r = call(env, { action: 'act', session: s, id, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已傳送' } });
    eq(r.case.目前狀態, '聯絡中'); eq(r.case.下次聯絡時間, tw('2026-12-08 11:30').toISOString());
    eq(call(env, { action: 'act', session: s, id, 動作: '結案', 資料: { 結案類型: '已答覆' } }).case.目前狀態, '結案');
  });
  test('API 門市不能答覆（forbidden）、不能看別店案件', () => {
    const { env, s } = setup();
    const id = create(env, s).id;
    fails(env, { action: 'act', session: s, id, 動作: '答覆', 資料: { 內部說明: 'x', 給客人的訊息: 'x' } }, 'forbidden');
    const sD = loginAs(env, 'tok-D', 'A01', '1234').session;
    fails(env, { action: 'case', session: sD, id }, 'forbidden');
    eq(call(env, { action: 'search', session: sD, q: '王', includeClosed: true }).results.length, 0);
  });
  test('API 查詢：單號、電話、商品；預設不含結案', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    create(env, s, { 客人姓名: '陳', 電話: '0922000111', 詢問商品: 'SHOEI Z8' });
    eq(call(env, { action: 'search', session: s, q: '0912 345' }).results.length, 1);
    eq(call(env, { action: 'search', session: s, q: 'shoei' }).results.length, 1);
    eq(call(env, { action: 'search', session: s, q: id }).results[0].單號, id);
    call(env, { action: 'act', session: boss, id, 動作: '作廢', 資料: { 內部說明: 'x' } });
    eq(call(env, { action: 'search', session: s, q: '0912' }).results.length, 0);
    eq(call(env, { action: 'search', session: s, q: '0912', includeClosed: true }).results.length, 1);
  });
  test('API 照片：只能看自己看得到的案件裡的照片；只收圖片', () => {
    const { env, s } = setup();
    const id = create(env, s).id;
    const fid = call(env, { action: 'case', session: s, id }).case.照片[0];
    eq(call(env, { action: 'photo', session: s, fileId: fid }).mimeType, 'image/jpeg');
    const sD = loginAs(env, 'tok-D', 'A01', '1234').session;
    fails(env, { action: 'photo', session: sD, fileId: fid }, 'forbidden');
    const loose = call(env, { action: 'upload', session: s, mimeType: 'image/jpeg', data: 'BBBB' }).fileId;
    fails(env, { action: 'photo', session: s, fileId: loose }, 'forbidden');
    fails(env, { action: 'upload', session: s, mimeType: 'application/pdf', data: 'AAAA' }, 'invalid');
  });
  test('API 常用提問：存、出現在首頁、使用次數＋1；門市不能存店長的常用回覆', () => {
    const { env, s } = setup();
    const t = call(env, { action: 'template', session: s, op: 'save', 類別: '門市提問', 標題: '問尺寸', 內文: '請問頭圍幾公分？' }).template;
    eq(t.id, 'T1');
    eq(call(env, { action: 'home', session: s }).templates[0].標題, '問尺寸');
    call(env, { action: 'template', session: s, op: 'use', id: 'T1' });
    eq(call(env, { action: 'home', session: s }).templates[0].使用次數, 1);
    fails(env, { action: 'template', session: s, op: 'save', 類別: '對客人', 標題: 'x', 內文: 'y' }, 'forbidden');
  });
  test('API 回報問題：寫入並即時通知老闆', () => {
    const { env, s } = setup();
    const r = call(env, { action: 'report', session: s, id: 'QS26120701', 內容: '按結案沒反應', 畫面: 'case' });
    eq(r.回報編號, 'R0001');
    eq(env.store.tables['回報問題'][0].店別, 'S');
    eq(env._sent[0].hook, 'webhook_老闆');
    assert.ok(env._sent[0].text.indexOf('按結案沒反應') >= 0);
  });
  // ───── 轉客訂單（規格 3.6） ─────
  test('API 轉客訂單：要先聯絡到客人；結案後產生客訂資料、填回客訂單號、不能重開', () => {
    const { env, s, boss } = setup();
    const id = create(env, s, { Line: 'wang01' }).id;
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '有貨，NT$18,800' } });
    // 還沒聯絡：沒有轉客訂單按鈕，硬送也擋
    assert.ok(call(env, { action: 'case', session: s, id }).actions.indexOf('轉客訂單') < 0);
    call(env, { action: 'act', session: s, id, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已傳送' } });
    const e = fails(env, { action: 'act', session: s, id, 動作: '轉客訂單', 資料: {} }, 'invalid');
    assert.ok(e.message.indexOf('已聯絡到') >= 0);
    call(env, { action: 'act', session: s, id, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已聯絡到' } });
    assert.ok(call(env, { action: 'case', session: s, id }).actions.indexOf('轉客訂單') >= 0);
    const r = call(env, { action: 'act', session: s, id, 動作: '轉客訂單', 資料: {} });
    eq(r.case.目前狀態, '結案');
    const d = call(env, { action: 'case', session: s, id });
    eq(d.case.結案類型, '轉客訂單');
    assert.ok(d.orderDraft.indexOf(id) >= 0 && d.orderDraft.indexOf('0912345678') >= 0 && d.orderDraft.indexOf('NT$18,800') >= 0);
    assert.ok(d.orderDraft.indexOf('中友') >= 0);
    eq(JSON.stringify(d.actions), JSON.stringify(['填客訂單號']), '轉客訂單後不能轉回店長，只能填客訂單號');
    fails(env, { action: 'act', session: s, id, 動作: '轉回店長', 資料: { 內部說明: 'x' } }, 'invalid');
    fails(env, { action: 'act', session: s, id, 動作: '填客訂單號', 資料: { 客訂單號: '' } }, 'invalid');
    call(env, { action: 'act', session: s, id, 動作: '填客訂單號', 資料: { 客訂單號: ' cs26120701 ' } });
    eq(call(env, { action: 'case', session: s, id }).case.關聯單號, 'CS26120701');
    call(env, { action: 'act', session: s, id, 動作: '填客訂單號', 資料: { 客訂單號: 'CS26120702' } });
    const d2 = call(env, { action: 'case', session: s, id });
    eq(d2.case.關聯單號, 'CS26120702');
    assert.ok(d2.history.pop().內部說明.indexOf('CS26120701 → CS26120702') >= 0, '重填要留紀錄');
  });
  test('API 轉客訂單：客人已回應可直接轉；一般結案的單不能填客訂單號', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '有黑白', 選項: ['黑', '白'] } });
    env.store.tables['案件'].find(c => c.單號 === id).目前狀態 = '客人已回應';
    env.store.tables['客人回應'].push({ 單號: id, 第幾輪: 1, 類型: '挑選項', 選擇的選項: '白', 意見: 'L 號', 時間: now });
    call(env, { action: 'act', session: s, id, 動作: '轉客訂單', 資料: {} });
    assert.ok(call(env, { action: 'case', session: s, id }).orderDraft.indexOf('客人選擇：白（L 號）') >= 0);
    const id2 = create(env, s).id;
    call(env, { action: 'act', session: boss, id: id2, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    call(env, { action: 'act', session: s, id: id2, 動作: '結案', 資料: { 結案類型: '已答覆' } });
    fails(env, { action: 'act', session: s, id: id2, 動作: '填客訂單號', 資料: { 客訂單號: 'C1234' } }, 'invalid');
    eq(call(env, { action: 'case', session: s, id: id2 }).orderDraft, undefined);
  });
  test('API 店長可上傳照片，答覆、退回補件可附照片', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    const f = call(env, { action: 'upload', session: boss, mimeType: 'image/jpeg', data: 'CCCC' }).fileId;
    call(env, { action: 'act', session: boss, id, 動作: '退回補件', 資料: { 內部說明: '請重拍紅框處', 照片: [f] } });
    const d = call(env, { action: 'case', session: s, id });
    eq(d.case.照片.length, 2);
    eq(call(env, { action: 'photo', session: s, fileId: f }).mimeType, 'image/jpeg');
  });

  // ───── 店長／老闆後台（規格 4.2） ─────
  test('API 店長首頁：三店待處理、客人已回應提示、老闆面板全部運作中', () => {
    const { env, s, boss } = setup();
    const sD = loginAs(env, 'tok-D', 'A01', '1234').session;
    const a = create(env, s).id;            // S 待店長處理
    const b = create(env, sD).id;           // D 待店長處理
    const c = create(env, s).id;
    call(env, { action: 'act', session: boss, id: b, 動作: '已問廠商', 資料: { 廠商: 'Arai', 內容: '問交期' } });
    call(env, { action: 'act', session: boss, id: c, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    const h = call(env, { action: 'home', session: boss });
    eq(JSON.stringify(h.todos.map(t => t.單號).sort()), JSON.stringify([a, b].sort()));
    eq(h.todos.find(t => t.單號 === b).目前狀態, '等廠商回覆');
    eq(h.hints.length, 0);
    eq(h.board.length, 3, '老闆面板列出所有運作中');
    eq(h.stores.map(x => x.code).join(','), 'S,D,M');
    env.store.tables['案件'].find(x => x.單號 === c).目前狀態 = '客人已回應';
    eq(call(env, { action: 'home', session: boss }).hints[0].單號, c);
    // 門市首頁不變：沒有 board
    eq(call(env, { action: 'home', session: s }).board, undefined);
  });
  test('API 常用回覆：店長存四類、首頁拿得到；類別亂填擋下', () => {
    const { env, s, boss } = setup();
    ['對廠商', '對門市（答覆）', '對門市（退回補件）', '對客人'].forEach((k, i) =>
      call(env, { action: 'template', session: boss, op: 'save', 類別: k, 標題: 't' + i, 內文: 'b' + i }));
    call(env, { action: 'template', session: s, op: 'save', 類別: '門市提問', 標題: 'q', 內文: 'q' });
    const h = call(env, { action: 'home', session: boss });
    eq(h.templates.length, 5);
    eq(call(env, { action: 'home', session: s }).templates.length, 1, '門市只拿到門市提問');
    fails(env, { action: 'template', session: boss, op: 'save', 類別: '亂填', 標題: 'x', 內文: 'y' }, 'invalid');
  });
  test('API 店長詳情的可用動作：待店長處理時可問廠商、退回補件、答覆、作廢', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    const acts = call(env, { action: 'case', session: boss, id }).actions;
    ['待問廠商', '已問廠商', '退回補件', '答覆', '作廢', '修改基本資料'].forEach(a => assert.ok(acts.indexOf(a) >= 0, a));
    assert.ok(acts.indexOf('記錄廠商回覆') < 0);
  });

  test('API 廠商照片：勾選舊照片＋新照片存在廠商紀錄；門市看不到、案件照片不變', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    const old = call(env, { action: 'case', session: boss, id }).case.照片[0];
    const fresh = call(env, { action: 'upload', session: boss, mimeType: 'image/jpeg', data: 'VVVV' }).fileId;
    call(env, { action: 'act', session: boss, id, 動作: '待問廠商', 資料: { 廠商: 'Arai', 內容: '問交期', 照片: [old, fresh] } });
    const d = call(env, { action: 'case', session: boss, id });
    eq(JSON.stringify(d.vendor[0].照片), JSON.stringify([old, fresh]));
    eq(d.case.照片.length, 1, '廠商照片不加進案件照片');
    eq(call(env, { action: 'photo', session: boss, fileId: fresh }).mimeType, 'image/jpeg');
    fails(env, { action: 'photo', session: s, fileId: fresh }, 'forbidden');
    assert.ok(call(env, { action: 'case', session: s, id }).history.every(h => h.附加照片.indexOf(fresh) < 0));
    // 上限 8 張
    const many = Array.from({ length: 9 }, () => old);
    fails(env, { action: 'act', session: boss, id, 動作: '已問廠商', 資料: { 廠商: 'A', 內容: 'x', 照片: many } }, 'invalid');
    eq(call(env, { action: 'home', session: boss }).options.廠商照片上限, 8);
  });

  // ───── 修改已送出的內容（規格 3.2.1） ─────
  const edit = (env, session, id, 目標, 序號, 資料) => call(env, { action: 'edit', session, id, 目標, 序號, 資料 });

  test('API 修改廠商紀錄：結案前可改，舊版本留著、門市看不到', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    const f = call(env, { action: 'case', session: boss, id }).case.照片[0];
    call(env, { action: 'act', session: boss, id, 動作: '待問廠商', 資料: { 廠商: 'Arai', 內容: '問交期', 照片: [f] } });
    eq(JSON.stringify(call(env, { action: 'case', session: boss, id }).editable.vendor), '[0]');
    const nf = call(env, { action: 'upload', session: boss, mimeType: 'image/jpeg', data: 'NNNN' }).fileId;
    edit(env, boss, id, '廠商紀錄', 0, { 廠商: 'Arai 總代理', 內容: '問交期與價格', 照片: [nf] });
    const d = call(env, { action: 'case', session: boss, id });
    eq(d.vendor[0].內容, '問交期與價格'); eq(d.vendor[0].已修改, 1);
    eq(d.vendor[0].修改紀錄[0].舊.內容, '問交期'); eq(d.vendor[0].修改紀錄[0].人員代碼, 'S');
    eq(call(env, { action: 'photo', session: boss, fileId: f }).mimeType, 'image/jpeg', '舊版本照片後台仍看得到');
    eq(d.history.pop().動作, '修改廠商紀錄');
    const ds = call(env, { action: 'case', session: s, id });
    assert.ok(JSON.stringify(ds).indexOf('問交期與價格') < 0, '門市看不到廠商內容');
    eq(ds.editable.vendor.length, 0);
    fails(env, { action: 'edit', session: s, id, 目標: '廠商紀錄', 序號: 0, 資料: { 內容: 'x' } }, 'invalid');
    fails(env, { action: 'edit', session: boss, id, 目標: '廠商紀錄', 序號: 0, 資料: { 廠商: 'Arai 總代理', 內容: '問交期與價格', 照片: [nf] } }, 'invalid');
    call(env, { action: 'act', session: boss, id, 動作: '作廢', 資料: { 內部說明: 'x' } });
    fails(env, { action: 'edit', session: boss, id, 目標: '廠商紀錄', 序號: 0, 資料: { 內容: 'y' } }, 'invalid');
  });
  test('API 修改答覆：門市還沒聯絡前可改，更新給客人的訊息；聯絡後不能改', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: '有貨', 給客人的訊息: '您好，有貨' } });
    let d = call(env, { action: 'case', session: boss, id });
    const n = d.history.findIndex(h => h.動作 === '答覆');
    eq(JSON.stringify(d.editable.history), JSON.stringify([n]));
    fails(env, { action: 'edit', session: s, id, 目標: '處理紀錄', 序號: n, 資料: { 內部說明: 'x', 給客人的訊息: 'y' } }, 'invalid');
    edit(env, boss, id, '處理紀錄', n, { 內部說明: '有貨，L 號', 給客人的訊息: '您好，L 號有貨', 選項: ['黑', '白'] });
    const ds = call(env, { action: 'case', session: s, id });
    eq(ds.case.最新給客人的訊息, '您好，L 號有貨');
    eq(JSON.stringify(ds.case.本輪選項), '["黑","白"]');
    eq(ds.history[n].已修改, 1);
    eq(ds.history[n].修改紀錄, undefined, '門市看不到舊版本');
    eq(call(env, { action: 'case', session: boss, id }).history[n].修改紀錄[0].舊.給客人的訊息, '您好，有貨');
    call(env, { action: 'act', session: s, id, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已傳送' } });
    eq(call(env, { action: 'case', session: boss, id }).editable.history.length, 0);
    fails(env, { action: 'edit', session: boss, id, 目標: '處理紀錄', 序號: n, 資料: { 內部說明: 'z', 給客人的訊息: 'z' } }, 'invalid');
  });
  test('API 修改退回補件與補件說明：只在下一步還沒動之前', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    call(env, { action: 'act', session: boss, id, 動作: '退回補件', 資料: { 內部說明: '補拍內標' } });
    let d = call(env, { action: 'case', session: boss, id });
    const n = d.history.length - 1;
    eq(JSON.stringify(d.editable.history), JSON.stringify([n]));
    edit(env, boss, id, '處理紀錄', n, { 內部說明: '補拍內標和側面' });
    // 修改之後仍可再改（修改紀錄不算新的動作）
    eq(JSON.stringify(call(env, { action: 'case', session: boss, id }).editable.history), JSON.stringify([n]));
    call(env, { action: 'act', session: s, id, 動作: '補件完成', 資料: { 內部說明: '已補拍' } });
    d = call(env, { action: 'case', session: s, id });
    const m = d.history.length - 1;
    eq(JSON.stringify(d.editable.history), JSON.stringify([m]), '門市可改補件說明');
    edit(env, s, id, '處理紀錄', m, { 內部說明: '已補拍內標' });
    eq(call(env, { action: 'case', session: s, id }).history[m].內部說明, '已補拍內標');
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    fails(env, { action: 'edit', session: s, id, 目標: '處理紀錄', 序號: m, 資料: { 內部說明: '再改' } }, 'invalid');
  });
  test('API 門市補加與移除照片：至少留 1 張；移除的後台看得到、門市看不到', () => {
    const { env, s, boss } = setup();
    const id = create(env, s).id;
    const first = call(env, { action: 'case', session: s, id }).case.照片[0];
    const add = call(env, { action: 'upload', session: s, mimeType: 'image/jpeg', data: 'PPPP' }).fileId;
    edit(env, s, id, '照片', 0, { 加: [add], 移除: [first] });
    const ds = call(env, { action: 'case', session: s, id });
    eq(JSON.stringify(ds.case.照片), JSON.stringify([add]));
    fails(env, { action: 'photo', session: s, fileId: first }, 'forbidden');
    assert.ok(ds.history.every(h => h.附加照片.indexOf(first) < 0), '門市的紀錄裡也不顯示移除的照片');
    eq(call(env, { action: 'photo', session: boss, fileId: first }).mimeType, 'image/jpeg');
    eq(JSON.stringify(call(env, { action: 'case', session: boss, id }).case.已移除照片), JSON.stringify([first]));
    edit(env, s, id, '照片', 0, { 移除: [add] });
    eq(call(env, { action: 'case', session: s, id }).case.照片.length, 0, '照片可以全部移除');
    eq(ds.history.pop().動作, '修改照片');
  });

  // ───── 店長、老闆到店值班（2026-12-03） ─────
  test('API 沒綁門市的裝置建檔：要選門市；店長在門市平板建檔用該店', () => {
    const { env, boss } = setup();   // boss＝店長 S 在沒綁門市的 tok-B
    const f = call(env, { action: 'upload', session: boss, mimeType: 'image/jpeg', data: 'MMMM' }).fileId;
    const base = { 客人姓名: '陳', 電話: '0911', 詢問內容: '問尺寸', 照片: [f], 紙本照片: [f] };
    fails(env, { action: 'act', session: boss, 動作: '建檔', 資料: base }, 'invalid');
    const r = call(env, { action: 'act', session: boss, 動作: '建檔', 資料: Object.assign({ 店別: 'D' }, base) });
    eq(r.id.slice(0, 2), 'QD');
    fails(env, { action: 'act', session: boss, 動作: '建檔', 資料: Object.assign({ 店別: 'X' }, base) }, 'invalid');
    const mgrS = loginAs(env, 'tok-S', 'S', '9999').session;
    const g = call(env, { action: 'upload', session: mgrS, mimeType: 'image/jpeg', data: 'NNNN' }).fileId;
    const r2 = call(env, { action: 'act', session: mgrS, 動作: '建檔', 資料: Object.assign({ 店別: 'M' }, base, { 照片: [g] }) });
    eq(r2.id.slice(0, 2), 'QS', '有綁門市的裝置一律用該店');
  });
  test('API 店長首頁多「門市待辦」：三店都列', () => {
    const { env, s, boss } = setup();
    const sD = loginAs(env, 'tok-D', 'A01', '1234').session;
    const a = create(env, s).id, b = create(env, sD).id;
    call(env, { action: 'act', session: boss, id: a, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    call(env, { action: 'act', session: boss, id: b, 動作: '退回補件', 資料: { 內部說明: '補拍' } });
    const h = call(env, { action: 'home', session: boss });
    eq(JSON.stringify(h.storeTodos.map(t => t.單號).sort()), JSON.stringify([a, b].sort()));
    // 店長也能記錄聯絡（門市操作）
    call(env, { action: 'act', session: boss, id: a, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已傳送' } });
  });

  // ───── 封存（規格 5） ─────
  function closedCase(env, s, boss) {
    const id = create(env, s).id;
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '您好' } });
    call(env, { action: 'act', session: s, id, 動作: '記錄聯絡', 資料: { 管道: 'Line', 結果: '已傳送' } });
    call(env, { action: 'act', session: s, id, 動作: '結案', 資料: { 結案類型: '已答覆' } });
    return id;
  }
  const setClosedAt = (env, id, t) => { env.store.tables['案件'].find(c => c.單號 === id).結案時間 = t; };

  test('封存：只挑結案超過封存天數的單；結案時間空白用進入狀態時間', () => {
    const { env, s, boss } = setup();
    const old = closedCase(env, s, boss), recent = closedCase(env, s, boss), open = create(env, s).id;
    const blank = closedCase(env, s, boss);
    setClosedAt(env, old, tw('2026-10-07 11:00'));     // 61 天前
    setClosedAt(env, recent, tw('2026-10-09 13:00'));  // 59 天前
    const b = env.store.tables['案件'].find(c => c.單號 === blank);
    b.結案時間 = ''; b.進入目前狀態時間 = tw('2026-09-01 10:00');
    const picked = Z.Z_archivePick(env.store.table('案件'), now, env.store.settings());
    eq(JSON.stringify(picked.sort()), JSON.stringify([old, blank].sort()));
    assert.ok(picked.indexOf(open) < 0 && picked.indexOf(recent) < 0);
  });
  test('封存：連同明細搬到封存表；重跑不重複；新單號不撞到封存的單', () => {
    const { env, s, boss } = setup();
    const id = closedCase(env, s, boss), keep = create(env, s).id;
    setClosedAt(env, id, tw('2026-09-01 11:00'));
    const T = env.store.tables;
    const histN = T['處理紀錄'].filter(r => r.單號 === id).length;
    const r = Z.Z_runArchive(env.store, now, false);
    eq(r.件數, 1); eq(r.明細['處理紀錄'], histN); eq(r.明細['聯絡客人紀錄'], 1);
    Z.Z_ARCHIVE_TABLES.forEach(n => assert.ok(T[n].every(x => x.單號 !== id), n + ' 原表已移除'));
    eq(T['封存_處理紀錄'].filter(x => x.單號 === id).length, histN);
    assert.ok(T['案件'].some(c => c.單號 === keep), '運作中的單不動');
    eq(Z.Z_runArchive(env.store, now, false).件數, 0, '第二次沒東西可搬');
    eq(T['封存_案件'].filter(x => x.單號 === id).length, 1);
    assert.ok(env.store.caseIdsWithPrefix(id.slice(0, 8)).indexOf(id) >= 0, '取號會看封存表');
  });
  test('封存：試跑只回件數不搬', () => {
    const { env, s, boss } = setup();
    const id = closedCase(env, s, boss);
    setClosedAt(env, id, tw('2026-09-01 11:00'));
    eq(Z.Z_runArchive(env.store, now, true).件數, 1);
    assert.ok(env.store.tables['案件'].some(c => c.單號 === id));
  });
  test('封存的單：查詢勾舊案找得到、打開唯讀、照片看得到、不能重開或修改', () => {
    const { env, s, boss } = setup();
    const id = closedCase(env, s, boss);
    setClosedAt(env, id, tw('2026-09-01 11:00'));
    Z.Z_runArchive(env.store, now, false);
    eq(call(env, { action: 'search', session: s, q: id }).results.length, 0, '預設不找舊案');
    const hit = call(env, { action: 'search', session: s, q: id, includeClosed: true }).results;
    eq(hit.length, 1); eq(hit[0].已封存, true);
    const d = call(env, { action: 'case', session: s, id });
    eq(d.case.已封存, true); eq(d.actions.length, 0);
    eq(d.editable.photos, false); eq(d.editable.history.length, 0);
    assert.ok(d.history.length >= 3, '處理紀錄從封存表讀');
    eq(d.contacts.length, 1);
    eq(call(env, { action: 'photo', session: s, fileId: d.case.照片[0] }).mimeType, 'image/jpeg');
    fails(env, { action: 'act', session: s, id, 動作: '轉回店長', 資料: { 內部說明: '客人追問' } }, 'invalid');
    fails(env, { action: 'edit', session: s, id, 目標: '照片', 序號: 0, 資料: { 加: [] } }, 'invalid');
    const sD = loginAs(env, 'tok-D', 'A01', '1234').session;
    fails(env, { action: 'case', session: sD, id }, 'forbidden');
    eq(call(env, { action: 'case', session: boss, id }).vendor.length, 0);
  });
  test('封存排程設定：星期、整點；看不懂就用週一 4 點', () => {
    const f = (w, h) => { const r = Z.Z_archiveSchedule({ 封存_星期: w, 封存_整點: h }); return r.星期 + '/' + r.整點; };
    eq(f('一', '4'), '1/4'); eq(f('週日', '3'), '0/3'); eq(f('星期六', '23'), '6/23'); eq(f('天', '0'), '0/0');
    eq(f('', ''), '1/4'); eq(f('八', '25'), '1/4'); eq(f('三', '4.5'), '3/4');
  });

  // ───── 客人查詢頁（規格 4.3） ─────
  const track = (env, id, phone) => call(env, { action: 'track', id, phone });
  test('客人查詢：單號＋完整手機（有沒有 - 都行）；錯誤不透露哪個錯；錯 5 次鎖住', () => {
    const { env, s } = setup();
    const id = create(env, s, { 是否測試單: '是' }).id;
    const v = track(env, id.toLowerCase(), '0912345678').view;
    eq(v.單號, id); eq(v.對外狀態, '查詢確認中'); eq(v.門市, '中友店'); eq(v.客人, '王○');
    eq(JSON.stringify(v.進度), JSON.stringify(['已收到', '查詢確認中', '已有回覆', '已結案'])); eq(v.進度位置, 1);
    eq(track(env, id, '0912-345-678').view.單號, id);
    const e1 = fails(env, { action: 'track', id, phone: '0912345679' }, 'track_failed');
    const e2 = fails(env, { action: 'track', id: 'QS99999999', phone: '0912345678' }, 'track_failed');
    eq(e1.message, e2.message);
    fails(env, { action: 'track', id, phone: '5678' }, 'track_failed');
    for (let i = 0; i < 3; i++) fails(env, { action: 'track', id, phone: '0900000000' }, 'track_failed');
    fails(env, { action: 'track', id, phone: '0912345678' }, 'login_locked');
  });
  test('客人查詢：不給照片、電話、內部說明、廠商紀錄、人員代碼', () => {
    const { env, s, boss } = setup();
    const id = create(env, s, { 是否測試單: '是' }).id;
    call(env, { action: 'act', session: boss, id, 動作: '已問廠商', 資料: { 廠商: '秘密廠商', 內容: '進價多少' } });
    call(env, { action: 'act', session: boss, id, 動作: '記錄廠商回覆', 資料: { 廠商: '秘密廠商', 內容: '進價 1200' } });
    call(env, { action: 'act', session: boss, id, 動作: '答覆', 資料: { 內部說明: '內部備註不可外流', 給客人的訊息: '您好，L 號有現貨' } });
    const v = track(env, id, '0912345678').view;
    const txt = JSON.stringify(v);
    ['秘密廠商', '進價', '內部備註', '0912345678', 'A01', 'mock', '王小明', '照片'].forEach(w => assert.ok(txt.indexOf(w) < 0, '不該出現：' + w));
    eq(v.訊息.length, 1); eq(v.訊息[0].內容, '您好，L 號有現貨'); eq(v.對外狀態, '已有回覆'); eq(v.進度位置, 2);
  });
  test('客人查詢：未開放時真實案件擋下、測試單可用；開放後都可用', () => {
    const { env, s } = setup();
    const real = create(env, s).id;
    fails(env, { action: 'track', id: real, phone: '0912345678' }, 'not_open');
    env.store.tables['系統設定'].find(r => r.設定名稱 === '查詢頁對外開放').值 = '是';
    eq(track(env, real, '0912345678').view.單號, real);
  });
  test('客人查詢：已知悉 → 結案；挑選項 → 客人已回應，不能再改', () => {
    const { env, s, boss } = setup();
    const a = create(env, s, { 是否測試單: '是' }).id, b = create(env, s, { 是否測試單: '是' }).id;
    eq(track(env, a, '0912345678').view.可執行.length, 0, '店長還沒答覆不能按');
    call(env, { action: 'act', session: boss, id: a, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '有貨' } });
    call(env, { action: 'act', session: boss, id: b, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: '有黑白', 選項: ['黑', '白'] } });
    eq(JSON.stringify(track(env, a, '0912345678').view.可執行), JSON.stringify(['已知悉']));
    const va = call(env, { action: 'track_act', id: a, phone: '0912345678', 動作: '已知悉' }).view;
    eq(va.已結案, true); eq(va.對外狀態, '已結案'); eq(env.store.getCase(a).結案類型, '客人已知悉');
    const vb0 = track(env, b, '0912345678').view;
    eq(JSON.stringify(vb0.選項), JSON.stringify(['黑', '白']));
    fails(env, { action: 'track_act', id: b, phone: '0912345678', 動作: '挑選項', 選項: '紅' }, 'invalid');
    const vb = call(env, { action: 'track_act', id: b, phone: '0912345678', 動作: '挑選項', 選項: '白', 意見: '週六去拿' }).view;
    eq(vb.對外狀態, '已收到您的選擇'); eq(vb.進度位置, 2); eq(vb.已回應.選項, '白'); eq(vb.可執行.length, 0);
    fails(env, { action: 'track_act', id: b, phone: '0912345678', 動作: '挑選項', 選項: '黑' }, 'invalid');
    fails(env, { action: 'track_act', id: b, phone: '0912345678', 動作: '結案' }, 'invalid');
    fails(env, { action: 'track_act', id: b, phone: '0900000000', 動作: '已知悉' }, 'track_failed');
  });
  test('客人查詢：封存的單顯示已結案、不能操作；門市電話與 LINE 從店別表來', () => {
    const { env, s, boss } = setup();
    env.store.tables['店別'][0].電話 = '04-2222-3333'; env.store.tables['店別'][0].LINE網址 = 'https://lin.ee/abc';
    const id = closedCase(env, s, boss);
    env.store.tables['案件'].find(c => c.單號 === id).是否測試單 = '是';
    setClosedAt(env, id, tw('2026-09-01 11:00'));
    Z.Z_runArchive(env.store, now, false);
    const v = track(env, id, '0912345678').view;
    eq(v.已結案, true); eq(v.可執行.length, 0); eq(v.訊息[0].內容, '您好');
    eq(v.門市電話, '04-2222-3333'); eq(v.門市LINE, 'https://lin.ee/abc');
    fails(env, { action: 'track_act', id, phone: '0912345678', 動作: '已知悉' }, 'invalid');
  });
  test('對外狀態可依單據類型個別設定', () => {
    eq(Z.Z_publicStatus('送修中', { '對外狀態_送修中': 'A', '對外狀態_F_送修中': 'B' }, 'F'), 'B');
    eq(Z.Z_publicStatus('送修中', { '對外狀態_送修中': 'A' }, 'F'), 'A');
  });

  test('API 建檔：紙本照片必附、帽款照片選填；紙本照片門市店長看得到、客人查詢頁沒有', () => {
    const { env, s, boss } = setup();
    const base = { 客人姓名: '張', 電話: '0911222333', 詢問內容: '想找 Arai 舊款內襯' };
    fails(env, { action: 'act', session: s, 動作: '建檔', 資料: base }, 'invalid');
    const p = call(env, { action: 'upload', session: s, mimeType: 'image/jpeg', data: 'PPPP' }).fileId;
    const r = call(env, { action: 'act', session: s, 動作: '建檔', 資料: Object.assign({ 紙本照片: [p] }, base) });
    eq(r.case.目前狀態, '待店長處理');
    const d = call(env, { action: 'case', session: s, id: r.id }).case;
    eq(d.照片.length, 0);
    eq(d.紙本照片.length, 1);
    eq(call(env, { action: 'photo', session: s, fileId: p }).ok, true, '門市看得到紙本照片');
    eq(call(env, { action: 'photo', session: boss, fileId: p }).ok, true, '店長看得到紙本照片');
    eq(call(env, { action: 'case', session: boss, id: r.id }).case.紙本照片[0], p);
  });

  test('API 待辦排序：逾時優先', () => {
    const { env, s, boss } = setup();
    const a = create(env, s).id, b = create(env, s).id;
    call(env, { action: 'act', session: boss, id: a, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    call(env, { action: 'act', session: boss, id: b, 動作: '答覆', 資料: { 內部說明: 'ok', 給客人的訊息: 'x' } });
    env.store.tables['案件'].find(c => c.單號 === b).到期時間 = tw('2026-12-01 17:00');
    const todos = call(env, { action: 'home', session: s }).todos;
    eq(todos[0].單號, b); eq(todos[0].逾時, true);
  });
};
