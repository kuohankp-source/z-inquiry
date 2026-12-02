/**
 * 客人查詢頁（規格 4.3）：單號＋完整手機號碼查進度；已知悉、挑選項。
 * 網址 ?id=單號 會先帶好單號；加 ?mock=1 用模擬資料（不連後端）。
 */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const isMock = params.get('mock') === '1';
  const app = document.getElementById('app');
  const SAVE_KEY = 'zq_last'; // 只存在這個分頁（關掉就清掉），重新整理不用再輸入
  let current = { id: (params.get('id') || '').trim().toUpperCase(), phone: '' };
  let showAll = false;

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function loadMock() {
    return new Promise((resolve) => {
      if (window.Z_MOCK) return resolve();
      const s = document.createElement('script');
      s.src = '../mock.js';
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.appendChild(s);
    });
  }

  async function api(payload) {
    if (isMock) {
      await loadMock();
      if (!window.Z_MOCK) return { ok: false, error: 'server', message: '模擬資料載入失敗' };
      return window.Z_MOCK.request(payload);
    }
    const endpoint = window.Z_CONFIG && window.Z_CONFIG.api;
    if (!endpoint) return { ok: false, error: 'server', message: '系統設定錯誤，請直接與門市聯絡' };
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) return { ok: false, error: 'server', message: '連線不穩定，請稍後再試' };
      return await res.json();
    } catch (e) {
      return { ok: false, error: 'server', message: '連線失敗，請確認網路後再試' };
    }
  }

  function save() {
    try { sessionStorage.setItem(SAVE_KEY, JSON.stringify(current)); } catch (e) { /* 無痕模式 */ }
  }
  function forget() {
    try { sessionStorage.removeItem(SAVE_KEY); } catch (e) { /* 無痕模式 */ }
  }

  // ───── 輸入畫面 ─────
  function renderLogin(msg) {
    document.title = '詢問進度查詢';
    app.innerHTML = `
      <form class="q-card" id="q-form" novalidate>
        <h1 class="q-title">詢問進度查詢</h1>
        <p class="q-sub">請輸入單號與您留給門市的手機號碼。</p>
        <label class="q-label" for="q-id">單號</label>
        <input class="q-input" id="q-id" autocomplete="off" autocapitalize="characters" spellcheck="false"
          placeholder="例：QS26120301" value="${esc(current.id)}" />
        <label class="q-label" for="q-phone">手機號碼</label>
        <input class="q-input" id="q-phone" type="tel" inputmode="numeric" autocomplete="tel"
          placeholder="例：0912345678" value="" />
        ${msg ? `<div class="q-error" role="alert">${esc(msg)}</div>` : ''}
        <button class="q-btn" type="submit" id="q-submit">查詢</button>
      </form>
      <p class="q-foot">只會顯示這張單的處理進度與門市給您的訊息。</p>`;
    const idEl = document.getElementById('q-id');
    const phoneEl = document.getElementById('q-phone');
    (current.id ? phoneEl : idEl).focus();
    document.getElementById('q-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      current = { id: idEl.value.trim().toUpperCase(), phone: phoneEl.value.trim() };
      if (!current.id || !current.phone) return renderLogin('請輸入單號和手機號碼');
      const btn = document.getElementById('q-submit');
      btn.disabled = true; btn.textContent = '查詢中…';
      await lookup();
    });
  }

  async function lookup() {
    const res = await api({ action: 'track', id: current.id, phone: current.phone });
    if (!res || !res.ok) {
      forget();
      return renderLogin((res && res.message) || '查詢失敗，請稍後再試');
    }
    save();
    renderView(res.view);
  }

  // ───── 進度畫面 ─────
  function stepsHtml(v) {
    const steps = v['進度'] || [];
    const pos = Number(v['進度位置'] || 0);
    const last = steps.length - 1;
    return `<ol class="q-steps" aria-label="處理進度">${steps.map((s, i) => {
      const cls = i < pos || (i === pos && i === last) ? 'is-done' : i === pos ? 'is-current' : '';
      return `<li class="${cls}"${i === pos ? ' aria-current="step"' : ''}>${esc(s)}</li>`;
    }).join('')}</ol>`;
  }

  function messagesHtml(v) {
    const msgs = v['訊息'] || [];
    if (!msgs.length) {
      return `<div class="q-card"><h2 class="q-h2">門市的回覆</h2>
        <p class="q-meta" style="margin:6px 0 0;">我們正在為您確認，有結果會在這裡顯示，也會主動通知您。</p></div>`;
    }
    const list = showAll ? msgs : msgs.slice(0, 1);
    return `<div class="q-card"><h2 class="q-h2">門市的回覆</h2>
      ${list.map((m, i) => `
        <div class="q-msg ${i > 0 ? 'is-old' : ''}">
          <div class="q-msg-time">${esc(fmtTime(m['時間']))}${msgs.length > 1 ? `・第 ${esc(m['第幾輪'])} 次回覆` : ''}</div>
          <div class="q-msg-body">${esc(m['內容'])}</div>
        </div>`).join('')}
      ${msgs.length > 1 ? `<button type="button" class="q-more" id="q-more">${showAll ? '收起之前的回覆' : `看之前的回覆（${msgs.length - 1}）`}</button>` : ''}
    </div>`;
  }

  function actionHtml(v) {
    const acts = v['可執行'] || [];
    if (v['已回應'] && v['已回應']['類型'] === '挑選項') {
      return `<div class="q-card"><div class="q-done">已收到您的選擇：${esc(v['已回應']['選項'])}${v['已回應']['意見'] ? `<br>備註：${esc(v['已回應']['意見'])}` : ''}</div>
        <p class="q-meta" style="margin:8px 0 0;">門市會再與您聯絡確認。</p></div>`;
    }
    if (acts.includes('挑選項')) {
      return `<div class="q-card"><h2 class="q-h2">請選擇</h2>
        <p class="q-meta" style="margin:0;">選好後按「送出」，送出後就不能更改。</p>
        ${(v['選項'] || []).map((o, i) => `
          <label class="q-option"><input type="radio" name="q-opt" value="${esc(o)}" id="q-opt-${i}" />${esc(o)}</label>`).join('')}
        <label class="q-label" for="q-note">想補充的話（選填）</label>
        <textarea class="q-textarea" id="q-note" maxlength="500" placeholder="例如：週六下午會到店"></textarea>
        <div id="q-act-err" class="q-error q-hidden" role="alert"></div>
        <button type="button" class="q-btn" id="q-pick">送出我的選擇</button></div>`;
    }
    if (acts.includes('已知悉')) {
      return `<div class="q-card"><p class="q-meta" style="margin:0;">看完回覆、沒有其他問題的話，可以按下面的按鈕，我們就不會再打電話打擾您。</p>
        <div id="q-act-err" class="q-error q-hidden" role="alert"></div>
        <button type="button" class="q-btn q-btn-success" id="q-ack">已知悉，不需要再通知我</button></div>`;
    }
    return '';
  }

  function contactHtml(v) {
    const hasContact = Boolean(v['門市電話'] || v['門市LINE']);
    // 已結案（含客人按了已知悉）：沒有復原按鈕，請客人直接聯絡門市，門市可用「轉回店長」重開（規格 4.3）
    const closedNote = v['已結案']
      ? `<p class="q-meta" style="margin:0 0 4px;">這張詢問單已結案。${v['已回應'] && v['已回應']['類型'] === '已知悉' ? '您已確認不需要再通知。' : ''}還有問題，或是不小心按錯了嗎？請直接聯絡門市，我們會再為您處理。</p>`
      : '';
    if (!hasContact) return closedNote ? `<div class="q-card">${closedNote}</div>` : '';
    return `<div class="q-card">${closedNote}<h2 class="q-h2">${v['已結案'] ? '聯絡' : '有問題請聯絡'}${esc(v['門市'])}</h2>
      <div class="q-row">
        ${v['門市電話'] ? `<a class="q-btn q-btn-outline" href="tel:${esc(String(v['門市電話']).replace(/[^\d+]/g, ''))}">📞 ${esc(v['門市電話'])}</a>` : ''}
        ${v['門市LINE'] && /^https:\/\//.test(v['門市LINE']) ? `<a class="q-btn q-btn-outline" href="${esc(v['門市LINE'])}" target="_blank" rel="noopener noreferrer">LINE 聯絡</a>` : ''}
      </div></div>`;
  }

  function renderView(v) {
    document.title = `${v['單號']}｜${v['店家名稱'] || '詢問進度查詢'}`;
    app.innerHTML = `
      <div class="q-card">
        <div class="q-shop">${esc(v['店家名稱'])} ${esc(v['門市'])}</div>
        <div><span class="q-id">${esc(v['單號'])}</span>${v['是否測試單'] ? '<span class="q-badge">測試單</span>' : ''}</div>
        <div class="q-status ${v['已結案'] ? 'is-closed' : ''}">${esc(v['對外狀態'])}</div>
        <div class="q-meta">${esc(v['客人'])} 您好${v['詢問商品'] ? `・${esc(v['詢問商品'])}` : ''}${v['建檔日期'] ? `・${esc(String(v['建檔日期']).replace(/-/g, '/'))} 建立` : ''}</div>
        ${stepsHtml(v)}
      </div>
      ${actionHtml(v)}
      ${messagesHtml(v)}
      ${contactHtml(v)}
      <div class="q-row">
        <button type="button" class="q-btn q-btn-outline" id="q-refresh">重新整理</button>
        <button type="button" class="q-btn q-btn-outline" id="q-other">查其他單</button>
      </div>
      <p class="q-foot">此頁只顯示處理進度，詳細內容請以門市通知為準。</p>`;

    const more = document.getElementById('q-more');
    if (more) more.addEventListener('click', () => { showAll = !showAll; renderView(v); });
    document.getElementById('q-refresh').addEventListener('click', lookup);
    document.getElementById('q-other').addEventListener('click', () => {
      forget(); current = { id: '', phone: '' }; showAll = false;
      history.replaceState(null, '', location.pathname + (isMock ? '?mock=1' : ''));
      renderLogin('');
    });

    document.querySelectorAll('input[name="q-opt"]').forEach((r) => r.addEventListener('change', () => {
      document.querySelectorAll('.q-option').forEach((l) => l.classList.toggle('is-picked', l.contains(r) && r.checked));
    }));
    const pickBtn = document.getElementById('q-pick');
    if (pickBtn) pickBtn.addEventListener('click', async () => {
      const picked = document.querySelector('input[name="q-opt"]:checked');
      if (!picked) return showActErr('請先選一個');
      if (!confirm(`確定選擇「${picked.value}」嗎？送出後就不能更改。`)) return;
      await act(pickBtn, { 動作: '挑選項', 選項: picked.value, 意見: document.getElementById('q-note').value });
    });
    const ackBtn = document.getElementById('q-ack');
    if (ackBtn) ackBtn.addEventListener('click', async () => {
      if (!confirm('確認後這張詢問單就結案，我們不會再通知您。確定嗎？')) return;
      await act(ackBtn, { 動作: '已知悉' });
    });
  }

  function showActErr(msg) {
    const el = document.getElementById('q-act-err');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('q-hidden');
  }

  async function act(btn, extra) {
    btn.disabled = true;
    const res = await api(Object.assign({ action: 'track_act', id: current.id, phone: current.phone }, extra));
    if (!res || !res.ok) {
      btn.disabled = false;
      return showActErr((res && res.message) || '送出失敗，請稍後再試');
    }
    renderView(res.view);
  }

  // ───── 開始 ─────
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVE_KEY) || 'null');
    if (saved && saved.phone && (!current.id || saved.id === current.id)) current = saved;
  } catch (e) { /* 忽略 */ }
  if (current.id && current.phone) lookup();
  else renderLogin('');
})();
