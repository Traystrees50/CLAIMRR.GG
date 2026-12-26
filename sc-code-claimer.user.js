// ==UserScript==
// @name         SMOKERZ SEKTION — code relay
// @namespace    https://github.com/Traystrees50/CLAIMRR.GG
// @version      1.0.0
// @description  Claims queued Stake bonus codes from a logged-in tab: mints a Turnstile token, fires claimBonusCode, reports the real result to the panel. Falls back to driving the redeem form.
// @match        https://stake.us/*
// @match        https://stake.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      *
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const TURNSTILE_SITE_KEY = '0x4AAAAAAAGD4gMGOTFnvupz';
  const K = 'smkz_relay';
  const host = location.hostname;
  const isUs = host === 'stake.us';
  const PLATFORM = isUs ? 'stake.us' : 'stake.com';
  const CLAIM_MUTATION = `mutation ClaimBonusCode($code: String!, $turnstileToken: String) {
    claimBonusCode(code: $code, turnstileToken: $turnstileToken) { id }
  }`;
  const TRIED = new Map(); // code -> ts, 20 min park

  const cfg = Object.assign({ api: 'http://localhost:3080', key: '', account: '', minValue: 0, enabled: false }, GM_getValue(K, {}));
  const save = () => GM_setValue(K, cfg);

  function ui() {
    if (document.getElementById('smkz-relay')) return;
    const b = document.createElement('div');
    b.id = 'smkz-relay';
    b.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:999999;background:#0d1113;color:#e8f5ee;border:1px solid #f5c542;font:11px ui-monospace,monospace;padding:8px;width:230px;border-radius:6px';
    b.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px">
        <b style="color:#f5c542">SEKTION relay · ${PLATFORM}</b><span id="smkz-x" style="cursor:pointer">✕</span></div>
      <div style="display:flex;gap:4px;margin-bottom:4px">
        <input id="smkz-tok" placeholder="x-access-token" style="flex:1;background:#07090a;color:#e8f5ee;border:1px solid #24322c;padding:3px;font:10px monospace">
        <button id="smkz-grab" style="background:#24322c;color:#9ee6c1;border:0;padding:3px 6px;cursor:pointer">grab</button></div>
      <div style="display:flex;gap:4px;margin-bottom:4px">
        <input id="smkz-api" placeholder="panel url" style="flex:1;background:#07090a;color:#e8f5ee;border:1px solid #24322c;padding:3px;font:10px monospace">
        <input id="smkz-key" placeholder="key" style="width:52px;background:#07090a;color:#e8f5ee;border:1px solid #24322c;padding:3px;font:10px monospace"></div>
      <div style="display:flex;gap:4px;margin-bottom:6px">
        <button id="smkz-on" style="flex:1;background:#1d3b2c;color:#7ff0b3;border:0;padding:4px;cursor:pointer">relay</button>
        <button id="smkz-now" style="flex:1;background:#24322c;color:#e8f5ee;border:0;padding:4px;cursor:pointer">claim now</button></div>
      <div id="smkz-log" style="height:44px;overflow:auto;color:#7d8f87;line-height:1.35"></div>`;
    document.body.appendChild(b);
    b.querySelector('#smkz-x').onclick = () => b.remove();
    const tok = b.querySelector('#smkz-tok'), api = b.querySelector('#smkz-api'), key = b.querySelector('#smkz-key');
    tok.value = cfg.account; api.value = cfg.api; key.value = cfg.key;
    tok.onchange = () => { cfg.account = tok.value.trim(); save(); log('token saved'); };
    api.onchange = () => { cfg.api = api.value.trim().replace(/\/$/, ''); save(); };
    key.onchange = () => { cfg.key = key.value.trim(); save(); };
    b.querySelector('#smkz-on').onclick = (e) => {
      cfg.enabled = !cfg.enabled; save();
      e.target.style.background = cfg.enabled ? '#14532d' : '#1d3b2c';
      log(cfg.enabled ? 'relay on' : 'relay off');
    };
    b.querySelector('#smkz-now').onclick = () => pass(true);
    b.querySelector('#smkz-grab').onclick = async () => {
      // pull a live x-access-token out of the page's own requests
      const t = await grabToken();
      if (!t) return log('no token found — open DevTools → Network → filter graphql');
      tok.value = t; cfg.account = t; save(); log('token captured');
    };
    if (cfg.enabled) b.querySelector('#smkz-on').style.background = '#14532d';
  }

  function log(m) {
    const el = document.getElementById('smkz-log');
    if (el) { el.innerHTML = `<div>[${new Date().toLocaleTimeString()}] ${m}</div>` + el.innerHTML; }
    console.log('[sektion-relay]', m);
  }

  async function grabToken() {
    const fromStorage = ['token', 'session', 'x-access-token'].map((k) => localStorage.getItem(k)).find((v) => v && v.length > 20);
    if (fromStorage) return fromStorage.replace(/^"|"$/g, '');
    return '';
  }

  // ---- Turnstile ----
  async function turnstile() {
    const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (!w.turnstile) {
      await new Promise((ok) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
        s.onload = ok; s.onerror = ok;
        document.head.appendChild(s);
      });
    }
    if (!w.turnstile) return '';
    return new Promise((resolve) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(host);
      let id;
      const done = (t) => { try { w.turnstile.remove(id); } catch (_) {} host.remove(); resolve(t || ''); };
      try {
        id = w.turnstile.render(host, {
          sitekey: TURNSTILE_SITE_KEY,
          callback: (t) => done(t),
          'error-callback': () => done(''),
          'timeout-callback': () => done(''),
        });
      } catch (_) { done(''); }
    });
  }

  // ---- GraphQL through the page, so cookies + clearance + TLS fingerprint are the browser's own ----
  async function gql(query, variables, operationName) {
    const token = cfg.account || (await grabToken());
    const res = await fetch(location.origin + '/_api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: '*/*',
        'x-access-token': token,
        authorization: 'Bearer ' + token,
        'x-operation-name': operationName,
        'x-operation-type': 'mutation',
        'x-stake-client-platform': 'web',
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
    return res.json().catch(() => ({ errors: [{ message: 'http ' + res.status }] }));
  }

  function classify(err) {
    const t = String(err || '').toLowerCase();
    if (/already|redeemed/.test(t)) return 'already';
    if (/fully claimed|exhausted|limit reached/.test(t)) return 'gone';
    if (/expired|inactive|no longer/.test(t)) return 'gone';
    if (/not found|invalid|does not exist/.test(t)) return 'gone';
    if (/wager|not played enough|requirement|vip|level/.test(t)) return 'ineligible';
    if (/request limit|rate/.test(t)) return 'retry';
    return 'failed';
  }

  async function report(id, state, detail) {
    if (!cfg.api) return;
    try {
      await fetch(cfg.api + '/api/codes/result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-key': cfg.key },
        body: JSON.stringify({ id, state, detail }),
      });
    } catch (_) { log('report failed (panel offline?)'); }
  }

  async function claim(job) {
    TRIED.set(job.code, Date.now());
    log(`turnstile → ${job.code}`);
    const t = await turnstile();
    if (!t) log('no turnstile token, sending anyway');
    log(`claim ${job.code}`);
    let body;
    try {
      body = await gql(CLAIM_MUTATION, { code: job.code, turnstileToken: t || null }, 'ClaimBonusCode');
    } catch (e) {
      return report(job.id, 'retry', 'network: ' + e.message);
    }
    if (body?.data?.claimBonusCode) {
      log(`✔ ${job.code} claimed`);
      return report(job.id, 'claimed', 'gql id ' + (body.data.claimBonusCode.id || ''));
    }
    const err = body?.errors?.[0]?.message || JSON.stringify(body).slice(0, 120);
    const state = classify(err);
    log(`✖ ${job.code}: ${state} — ${err.slice(0, 60)}`);
    if (state === 'failed' || state === 'retry') await formFallback(job.code);
    return report(job.id, state, err.slice(0, 160));
  }

  // Last resort: drive the real redeem form, which supplies the currency enum itself.
  async function formFallback(code) {
    const input = document.querySelector('input[data-testid="bonus-code"]') || document.querySelector('input[name="code"]');
    if (!input) return log('no redeem form on page');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, code);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const btn = [...document.querySelectorAll('button')].find((b) => /^(submit|redeem|check|claim bonus)$/i.test(b.textContent.trim()) && !b.disabled);
    if (btn) { btn.click(); log('form submitted'); }
  }

  async function pass(force) {
    if (!force && !cfg.enabled) return;
    if (!cfg.api) return log('set panel url first');
    try {
      const r = await fetch(cfg.api + '/api/codes/due?limit=2', { headers: { 'x-sync-key': cfg.key } });
      const { jobs } = await r.json();
      const fresh = (jobs || []).filter((j) => {
        const t = TRIED.get(j.code);
        return !t || Date.now() - t > 20 * 60 * 1000;
      });
      for (const j of fresh.slice(0, 2)) {
        await claim(j);
        await new Promise((ok) => setTimeout(ok, 5000 + Math.random() * 3000));
      }
    } catch (e) { log('pass failed: ' + e.message); }
  }

  const boot = () => {
    ui();
    pass(false);
    setInterval(() => pass(false), 75000 + Math.random() * 25000);
  };
  if (document.readyState === 'complete') boot(); else window.addEventListener('load', boot);
})();
