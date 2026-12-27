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
  // Preferred: returns the issued reward, so success is provable from the payload.
  // `currency` is demanded by the resolver; "sweeps" is the .us member (seen in the live client).
  const REDEEM_MUTATION = `mutation RedeemBonusCode($code: String!, $currency: CurrencyEnum!, $turnstileToken: String!) {
    redeemBonusCode(code: $code, currency: $currency, turnstileToken: $turnstileToken) {
      id code reward { amount currency }
    }
  }`;
  const RELOAD_MUTATION = `mutation ClaimFaucet($currency: CurrencyEnum!, $turnstileToken: String!) {
    claimReload: claimFaucet(currency: $currency, turnstileToken: $turnstileToken) {
      reload: faucet { active value claimInterval lastClaim expireAt }
    }
  }`;
  const DAILY_MUTATION = `mutation ClaimDailyBonus($turnstileToken: String!) {
    claimDailyBonus(turnstileToken: $turnstileToken) { id amount currency }
  }`;
  const VAULT_MUTATION = `mutation CreateVaultDeposit($currency: CurrencyEnum!, $amount: Float!) {
    createVaultDeposit(currency: $currency, amount: $amount) { id amount currency }
  }`;
  const META_QUERY = `query VipMeta {
    user { id name balances { available { amount currency } } faucet { active value claimInterval lastClaim expireAt }
           dailyBonus { active lastClaim } }
  }`;
  const VIP_QUERY = `query VipMeta { user { id vip { level progress } } }`;
  // Fallback schema used by the 8.x client.
  const CLAIM_MUTATION = `mutation ClaimBonusCode($code: String!, $currency: CurrencyEnum!, $turnstileToken: String!) {
    claimBonusCode(code: $code, currency: $currency, turnstileToken: $turnstileToken) {
      id code reward { amount currency }
    }
  }`;
  const TRIED = new Map(); // code -> ts, 20 min park

  const cfg = Object.assign({ api: 'http://localhost:3080', key: '', account: '', label: '', minValue: 0, enabled: true }, GM_getValue(K, {}));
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

  function hookFetch() {
    const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const orig = w.fetch;
    if (!orig || orig.__smkzHooked) return;
    w.fetch = function (...args) {
      try {
        const h = (args[1] || {}).headers;
        let t = '';
        if (h instanceof Headers) t = h.get('x-access-token') || h.get('authorization') || '';
        else if (h && typeof h === 'object') t = h['x-access-token'] || h.Authorization || h.authorization || '';
        const clean = String(t || '').replace(/^Bearer\s+/i, '').trim();
        if (clean.length > 20 && clean !== cfg.account) {
          cfg.account = clean; save(); linked = false;
          const box = document.getElementById('smkz-tok');
          if (box) box.value = clean;
          log('token captured from page');
        }
      } catch (_) {}
      return orig.apply(this, args);
    };
    w.fetch.__smkzHooked = true;
  }

  async function grabToken() {
    const cookie = (document.cookie.match(/(?:^|; )session=([^;]*)/) || [])[1];
    if (cookie && cookie.length > 15) return decodeURIComponent(cookie);
    const fromStorage = ['token', 'session', 'x-access-token'].map((k) => localStorage.getItem(k)).find((v) => v && v.length > 20);
    if (fromStorage) return fromStorage.replace(/^"|"$/g, '');
    return '';
  }

  // ---- Turnstile pool: tokens are minted ahead of time so a claim never waits on one ----
  const pool = { tokens: [], max: 3, ttl: 4 * 60 * 1000, busy: 0 };

  async function tsScript() {
    const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (w.turnstile) return;
    await new Promise((ok) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
      s.onload = ok; s.onerror = ok;
      document.head.appendChild(s);
    });
  }

  async function mint() {
    const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (!w.turnstile) return '';
    return new Promise((resolve) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-9999px;top:0;width:300px;height:65px';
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

  function top_up() {
    pool.tokens = pool.tokens.filter((t) => Date.now() - t.ts < pool.ttl);
    const want = Math.min(pool.max - pool.tokens.length - pool.busy, 2);
    for (let i = 0; i < want; i++) {
      pool.busy++;
      setTimeout(async () => {
        try {
          const token = await mint();
          if (token) pool.tokens.push({ token, ts: Date.now() });
        } finally { pool.busy--; }
      }, i * 1500);
    }
  }

  async function turnstile() {
    pool.tokens = pool.tokens.filter((t) => Date.now() - t.ts < pool.ttl);
    if (pool.tokens.length) {
      const t = pool.tokens.shift().token;
      top_up();
      return t;
    }
    await tsScript();
    for (let i = 1; i <= 3; i++) {
      const token = await Promise.race([mint(), new Promise((ok) => setTimeout(() => ok(''), 20000))]);
      if (token) { top_up(); return token; }
      log(`turnstile attempt ${i}/3 empty`);
      await new Promise((ok) => setTimeout(ok, 1200));
    }
    return '';
  }

  // ---- GraphQL through the page, so cookies + clearance + TLS fingerprint are the browser's own ----
  async function gql(query, variables, operationName, opType = 'mutation') {
    const token = cfg.account || (await grabToken());
    const res = await fetch(location.origin + '/_api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: '*/*',
        'x-access-token': token,
        authorization: 'Bearer ' + token,
        'x-operation-name': operationName,
        'x-operation-type': opType,
        'x-stake-client-platform': 'web',
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
    return res.json().catch(() => ({ errors: [{ message: 'http ' + res.status }] }));
  }

  // Walks enum candidates until one is accepted, remembering the winner.
  async function withCurrency(query, opName, code, token) {
    const cands = isUs ? [currencyMember(), 'sweeps', 'sc', 'sweepstakes'] : [currencyMember()];
    let out = null;
    for (const cur of [...new Set(cands)]) {
      out = await gql(query, { code, currency: cur, turnstileToken: token || null }, opName);
      if (!out?.errors?.length) { cfg.currency = cur; save(); return out; }
      const msg = out.errors[0]?.message || '';
      if (!/currency is required|invalidEnum|currency/i.test(msg)) return out;
      log(`currency "${cur}" rejected`);
    }
    return out;
  }

  // The enum member differs per brand; sweeps is correct for .us, fiat codes for .com.
  function scBalance(u) {
    const b = (u?.balances || []).map((x) => x.available).find((x) => x && /sweeps|sc/i.test(x.currency));
    return b ? Number(b.amount) : 0;
  }

  function currencyMember() {
    if (isUs) return cfg.currency || 'sweeps';
    return cfg.currency || 'usdc';
  }

  function classify(err) {
    const t = String(err || '').toLowerCase();
    if (/currency is required|invalidenum/.test(t)) return 'failed';
    if (/not played enough|wager requirement|wager|vip/.test(t)) return 'ineligible';
    if (/already|redeemed/.test(t)) return 'already';
    if (/fully claimed|exhausted|limit reached/.test(t)) return 'gone';
    if (/expired|inactive|no longer/.test(t)) return 'gone';
    if (/not found|invalid|does not exist/.test(t)) return 'gone';
    if (/wager|not played enough|requirement|vip|level/.test(t)) return 'ineligible';
    if (/request limit|rate/.test(t)) return 'retry';
    return 'failed';
  }

  function humanise(msg) {
    const t = String(msg || '').toLowerCase();
    if (/currency is required|invalidenum/.test(t)) return 'wrong currency enum — needs the live member';
    if (/already (claimed|redeemed)/.test(t)) return 'already redeemed';
    if (/fully claimed|exhausted|limit reached/.test(t)) return 'fully claimed';
    if (/expired|inactive|no longer/.test(t)) return 'expired';
    if (/not found|invalid|does not exist/.test(t)) return 'invalid code';
    if (/not played enough|wager/.test(t)) return 'wager requirement not met';
    if (/vip|level/.test(t)) return 'VIP tier too low';
    if (/request limit|rate/.test(t)) return 'rate limited';
    return msg;
  }

  let linked = false;
  async function link() {
    if (linked || !cfg.account) return;
    try {
      const r = await fetch(cfg.api + '/api/accounts/connect', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-key': cfg.key },
        body: JSON.stringify({ platform: PLATFORM, token: cfg.account, label: cfg.label || '' }),
      });
      if (r.ok) { linked = true; log('account linked to panel'); }
      else log('link rejected: ' + r.status);
    } catch (e) { log('link failed: ' + e.message); }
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
    if (!cfg.account) {
      const t = await grabToken();
      if (!t) { log('no account token yet — waiting'); return report(job.id, 'retry', 'no token'); }
      cfg.account = t; save();
    }
    TRIED.set(job.code, Date.now());
    log(`turnstile → ${job.code}`);
    const t = await turnstile();
    if (!t) { log(`no token for ${job.code}, parking`); return report(job.id, 'retry', 'no turnstile token'); }
    log(`claim ${job.code}`);
    let body;
    try {
      body = await withCurrency(REDEEM_MUTATION, 'RedeemBonusCode', job.code, t);
    } catch (e) {
      return report(job.id, 'retry', 'network: ' + e.message);
    }
    const reward = body?.data?.redeemBonusCode?.reward;
    if (reward) {
      const amt = `${reward.amount} ${String(reward.currency || '').toUpperCase()}`.trim();
      log(`✔ ${job.code} claimed +${amt}`);
      return report(job.id, 'claimed', 'reward ' + amt);
    }
    // Schemaless answer for redeemBonusCode: try the older claimBonusCode shape once.
    if (body?.errors?.length && /unknown|not exist|cannot query|field|currency is required/i.test(body.errors[0].message || '')) {
      try {
        const alt = await withCurrency(CLAIM_MUTATION, 'ClaimBonusCode', job.code, t);
        const got = alt?.data?.claimBonusCode;
        if (got) {
          const rw = got.reward ? ` +${got.reward.amount} ${String(got.reward.currency || '').toUpperCase()}` : '';
          log(`✔ ${job.code} claimed via claimBonusCode${rw}`);
          return report(job.id, 'claimed', 'claimBonusCode' + rw);
        }
        if (alt?.errors?.length) body = alt;
      } catch (e) { log('fallback mutation failed: ' + e.message); }
    }
    if (body?.errors?.[0] && /unauth|unauthorised|unauthorized|invalid token|not logged in|expired/i.test(body.errors[0].message || '')) {
      await gql(META_QUERY, {}, 'VipMeta', 'query').then(async (r) => {
        if (!r?.data?.user) {
          linked = false;
          await fetch(cfg.api + '/api/accounts/state', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-sync-key': cfg.key },
            body: JSON.stringify({ token: cfg.account, state: 'expired', detail: 'session expired, reload the tab logged in' }),
          }).catch(() => {});
          log('session looks dead — reload the tab while logged in');
        }
      });
    }
    const raw = body?.errors?.[0]?.message || JSON.stringify(body).slice(0, 120);
    const err = humanise(raw);
    const state = classify(raw);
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

  async function meta() {
    try {
      const r = await gql(META_QUERY, {}, 'VipMeta', 'query');
      const u = r?.data?.user;
      if (!u) return null;
      const vip = await gql(VIP_QUERY, {}, 'VipMeta', 'query').then((x) => x?.data?.user?.vip || null).catch(() => null);
      u.vip = vip;
      const sc = (u.balances || []).map((b) => b.available).find((b) => b && /sweeps|sc/i.test(b.currency));
      const f = u.faucet || {};
      const nextAt = f.lastClaim && f.claimInterval
        ? new Date(new Date(f.lastClaim).getTime() + (f.claimInterval < 100000 ? f.claimInterval * 1000 : f.claimInterval)).toISOString()
        : null;
      const m = {
        token: cfg.account,
        username: u.name || null,
        vipLevel: u.vip?.level ?? null,
        progress: u.vip?.progress ?? null,
        balance: sc ? Number(sc.amount) : null,
        detail: {
          faucetActive: typeof f.active === 'boolean' ? f.active : null,
          faucetValue: f.value ?? null,
          faucetInterval: f.claimInterval ?? null,
          faucetLastClaim: f.lastClaim ?? null,
          faucetExpires: f.expireAt ?? null,
          faucetNextAt: nextAt,
          dailyActive: typeof u.dailyBonus?.active === 'boolean' ? u.dailyBonus.active : null,
          dailyLastClaim: u.dailyBonus?.lastClaim ?? null,
          scBalance: sc ? Number(sc.amount) : null,
          currencies: (u.balances || []).map((b) => b.available).filter(Boolean).map((b) => b.currency),
          checkedAt: new Date().toISOString(),
        },
      };
      await fetch(cfg.api + '/api/accounts/meta', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-sync-key': cfg.key }, body: JSON.stringify(m),
      }).catch(() => {});
      lastMeta = u;
      return u;
    } catch (e) { log('meta failed: ' + e.message); return null; }
  }

  let lastMeta = null;
  let lastReloadAt = 0;
  let lastDailyAt = 0;

  async function actions() {
    if (!cfg.account) return null;
    const u = await meta();
    if (!u) return null;
    const flags = await fetch(cfg.api + '/api/actions?token=' + encodeURIComponent(cfg.account), { headers: { 'x-sync-key': cfg.key } })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!flags) return null;
    const now = Date.now();
    const cur = currencyMember();

    if (flags.vipReload && u.faucet?.active && now - lastReloadAt > 60000) {
      const next = u.faucet.lastClaim ? new Date(u.faucet.lastClaim).getTime() + (u.faucet.claimInterval || 600000) : 0;
      if (now >= next) {
        lastReloadAt = now;
        const before = scBalance(u);
        const t = await turnstile();
        const r = await gql(RELOAD_MUTATION, { currency: cur, turnstileToken: t }, 'ClaimFaucet');
        if (r?.data?.claimReload) {
          log('reload claimed');
          const afterUser = r.data.claimReload.reload?.user;
          const delta = afterUser ? Number((scBalance(afterUser) - before).toFixed(8)) : 0;
          if (flags.autoVault && delta > 0) {
            const v = await gql(VAULT_MUTATION, { currency: cur, amount: delta }, 'CreateVaultDeposit');
            log(v?.data?.createVaultDeposit ? `vaulted ${delta}` : 'vault: ' + (v?.errors?.[0]?.message || 'error'));
            return afterUser || u;
          }
        } else {
          log('reload: ' + (r?.errors?.[0]?.message || 'error'));
        }
      }
    }

    if (flags.dailyBonus && u.dailyBonus?.active && now - lastDailyAt > 60000) {
      const due = !u.dailyBonus.lastClaim || now - new Date(u.dailyBonus.lastClaim).getTime() > 23 * 3600e3;
      if (due) {
        lastDailyAt = now;
        const t = await turnstile();
        const r = await gql(DAILY_MUTATION, { turnstileToken: t }, 'ClaimDailyBonus');
        log(r?.data?.claimDailyBonus ? 'daily bonus claimed' : 'daily: ' + (r?.errors?.[0]?.message || 'error'));
      }
    }


    return u;
  }

  async function pass(force) {
    if (!force && !cfg.enabled) return;
    if (!cfg.api) return log('set panel url first');
    try {
      await link();
      await actions();
      const r = await fetch(cfg.api + '/api/codes/due?limit=2&token=' + encodeURIComponent(cfg.account), { headers: { 'x-sync-key': cfg.key } });
      if (r.status === 404) { linked = false; return log('account not linked — retrying'); }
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
    hookFetch();
    tsScript().then(top_up);
    setInterval(top_up, 30000);
    pass(false);
    setInterval(() => pass(false), 8000 + Math.random() * 4000);
  };
  if (document.readyState === 'complete') boot(); else window.addEventListener('load', boot);
})();
