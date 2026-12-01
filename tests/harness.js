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
    caseIdsWithPrefix: p => cases.map(c => c['單號']).filter(id => id.indexOf(p) === 0),
    insertCase: o => cases.push(Object.assign({}, o)),
    updateCase: o => { const i = cases.findIndex(x => x['單號'] === o['單號']); cases[i] = Object.assign({}, o); },
    append: (name, o) => tables[name].push(Object.assign({}, o)),
    contactRecords: (id, round) => tables['聯絡客人紀錄'].filter(r => r['單號'] === id && Number(r['第幾輪']) === Number(round)),
    openCases: () => cases.filter(c => c['目前狀態'] !== '結案')
  };
  return store;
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

module.exports = { loadBackend, memoryStore, tw, test, results };
