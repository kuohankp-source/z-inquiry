/**
 * 測試工具：把 backend/*.js 載進一個沙盒（模擬 Apps Script 的全域環境），
 * 並提供「記憶體版試算表」store，讓流程測試不碰真正的試算表。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadBackend() {
  const dir = path.join(__dirname, '..', 'backend');
  const ctx = vm.createContext({ console, JSON, Date, Math, Object, Array, String, Number, Error });
  fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort().forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  });
  return ctx;
}

/** 依 Z_SEED 建一份記憶體試算表 */
function memoryStore(Z, overrides) {
  const tables = {};
  Object.keys(Z.Z_SCHEMA).forEach(name => {
    const head = Z.Z_SCHEMA[name];
    tables[name] = (Z.Z_SEED[name] || []).map(r => {
      const o = {};
      head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : String(r[i]); });
      return o;
    });
  });
  const settingOverrides = (overrides && overrides.settings) || {};
  Object.keys(settingOverrides).forEach(k => {
    const row = tables['系統設定'].find(r => r['設定名稱'] === k);
    if (row) row['值'] = settingOverrides[k]; else tables['系統設定'].push({ 設定名稱: k, 值: settingOverrides[k] });
  });
  if (overrides && overrides.holidays) tables['假日'] = overrides.holidays;
  const cases = tables['案件'];
  const store = {
    tables,
    withLock: fn => fn(),
    settings: () => Object.fromEntries(tables['系統設定'].map(r => [r['設定名稱'], r['值']])),
    table: name => tables[name],
    getCase: id => { const c = cases.find(x => x['單號'] === id); return c ? Object.assign({}, c) : null; },
    caseIdsWithPrefix: p => cases.concat(tables['封存_案件']).map(c => c['單號']).filter(id => id.indexOf(p) === 0),
    archiveCases: ids => {
      const set = new Set(ids.map(String));
      const moved = {};
      Z.Z_ARCHIVE_TABLES.forEach(name => {
        const src = tables[name], dst = tables[Z.Z_ARCHIVE_PREFIX + name];
        const have = new Set(dst.map(r => String(r['單號'])));
        const keep = src.filter(r => !set.has(String(r['單號'])));
        const move = src.filter(r => set.has(String(r['單號'])));
        move.forEach(r => { if (!have.has(String(r['單號']))) dst.push(r); });
        src.length = 0; keep.forEach(r => src.push(r));
        moved[name] = move.length;
      });
      return moved;
    },
    insertCase: o => cases.push(Object.assign({}, o)),
    updateCase: o => { const i = cases.findIndex(x => x['單號'] === o['單號']); cases[i] = Object.assign({}, o); },
    append: (name, o) => tables[name].push(Object.assign({}, o)),
    contactRecords: (id, round) => tables['聯絡客人紀錄'].filter(r => r['單號'] === id && Number(r['第幾輪']) === Number(round)),
    openCases: () => cases.filter(c => c['目前狀態'] !== '結案'),
    allCases: () => cases.slice(),
    updateNthFor: (name, id, n, patch) => {
      const row = tables[name].filter(r => String(r['單號']) === String(id))[Number(n)];
      if (!row) throw new Error('找不到 ' + name + ' 第 ' + (Number(n) + 1) + ' 筆');
      Object.assign(row, patch);
    },
    updateRow: (name, keyCol, keyVal, patch) => {
      const row = tables[name].find(r => String(r[keyCol]) === String(keyVal));
      if (!row) throw new Error('找不到 ' + keyCol + '＝' + keyVal);
      Object.assign(row, patch);
    }
  };
  return store;
}

/** 模擬 API 環境：假的店面知識系統、session、檔案、Discord */
function memoryEnv(Z, opts) {
  opts = opts || {};
  const store = opts.store || memoryStore(Z, opts);
  const sessions = {}, fails = {}, files = {}, sent = [];
  let seq = 0;
  const env = {
    store,
    now: opts.now,
    knowledge: {
      users: () => [
        { code: 'A01', name: '小明', password: 1234, role: 'staff', active: true },
        { code: 'A02', name: '停用的人', password: '1111', role: 'staff', active: false },
        { code: 'S', name: '店長', password: '9999', role: 'admin', active: 'TRUE' },
        { code: 'B', name: '老闆', password: '8888', role: 'admin', active: 'TRUE' }
      ],
      devices: () => [
        { store: 'S', label: '中友店平板', token: 'tok-S', active: true },
        { store: 'D', label: '北屯店平板', token: 'tok-D', active: true },
        { store: '', label: 'B 手機', token: 'tok-B', active: true },
        { store: 'M', label: '停用平板', token: 'tok-off', active: false }
      ]
    },
    sessions: {
      create: (user) => { const t = 'sess' + (++seq); sessions[t] = user; return t; },
      get: (t) => sessions[t] || null,
      drop: (t) => { delete sessions[t]; }
    },
    guard: {
      blocked: (k, limit) => (fails[k] || 0) >= limit,
      fail: (k) => { fails[k] = (fails[k] || 0) + 1; },
      reset: (k) => { delete fails[k]; }
    },
    files: {
      save: (mime, data) => { const id = 'file' + (++seq); files[id] = { mimeType: mime, data }; return id; },
      read: (id) => files[id]
    },
    notify: (hook, text) => sent.push({ hook, text }),
    _sent: sent
  };
  return env;
}

/** 台灣時間 → Date，例：tw('2026-12-07 10:00') */
function tw(s) {
  const [d, t] = s.split(' ');
  const [h, m] = (t || '00:00').split(':').map(Number);
  const [Y, M, D] = d.split('-').map(Number);
  return new Date(Date.UTC(Y, M - 1, D, h, m) - 8 * 3600 * 1000);
}

// 極簡測試框架
const results = { pass: 0, fail: 0, failures: [] };
function test(name, fn) {
  try { fn(); results.pass++; }
  catch (e) { results.fail++; results.failures.push(name + '\n    ' + (e && e.message)); }
}

module.exports = { loadBackend, memoryStore, memoryEnv, tw, test, results };
