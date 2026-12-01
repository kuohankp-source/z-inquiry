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
    return call(env, { action: 'act', session: s, 動作: '建檔', 資料: Object.assign({
      客人姓名: '王小明', 電話: '0912-345-678', 詢問商品: 'RX-7X', 詢問內容: '有 L 號嗎', 照片: [f] }, extra || {}) });
  }

  test('API 建檔 → 首頁看不到（在店長手上）→ 店長答覆後出現在門市待辦', () => {
    const { env, s, boss } = setup();
    const r = create(env, s);
    eq(r.id, 'QS26120701'); eq(r.case.目前狀態, '待店長處理'); eq(r.case.電話, '0912345678');
    eq(call(env, { action: 'home', session: s }).todos.length, 0);
    call(env, { action: 'act', session: boss, id: r.id, 動作: '答覆', 資料: { 內部說明: '有貨', 給客人的訊息: '您好，有貨' } });
    const h = call(env, { action: 'home', session: s });
    eq(h.todos.length, 1); eq(h.todos[0].目前狀態, '待聯絡客人');
    eq(h.options.查詢頁對外開放, false); eq(h.options.查詢頁網址, '');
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
