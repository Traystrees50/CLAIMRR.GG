// ==UserScript==
// @name         Smokerz Sektion 13-Platform Daily Bonus Auto-Claimer
// @namespace    https://github.com/Traystrees50
// @version      4.0.0
// @description  1-click daily bonus & reload auto-claimer for Stake.us, Shuffle.us, MyPrize, Rainbet (.us/.com), CrownCoins, Modo, Pulsz, LoneStar & RealPrize
// @author       traystrees50
// @updateURL    https://raw.githubusercontent.com/Traystrees50/sc-daily-claimer/main/userscript/sc-auto-claimer.user.js
// @downloadURL  https://raw.githubusercontent.com/Traystrees50/sc-daily-claimer/main/userscript/sc-auto-claimer.user.js
// @match        https://*.myprize.us/*
// @match        https://*.shuffle.us/*
// @match        https://*.rainbet.us/*
// @match        https://*.rainbet.com/*
// @match        https://*.stake.us/*
// @match        https://*.crowncoinscasino.com/*
// @match        https://*.modo.us/*
// @match        https://*.pulsz.com/*
// @match        https://*.lonestarcasino.com/*
// @match        https://*.realprize.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_addStyle
// @grant        unsafeWindow
// @grant        window.close
// ==/UserScript==

(function () {
  'use strict';

  const DEFAULT_CONFIG = {
    enableAutoClaim: true,
    enableGraphQL: true,
    enableTabCycler: true,
    autoCloseSpawned: true,
    discordWebhook: '',
    cloudSyncUrl: '',
    cloudSyncKey: '',
    jitterMinSec: 90,
    jitterMaxSec: 600,
    enabledSites: {
      stake_us: true,
      shuffle_us: true,
      myprize_us: true,
      rainbet_us: true,
      rainbet_com: true,
      crowncoins: true,
      modo: true,
      pulsz: true,
      lonestar: true,
      realprize: true,
    },
  };

  function getConfig() {
    const saved = GM_getValue('sc_user_cfg_v4', {});
    return {
      ...DEFAULT_CONFIG,
      ...saved,
      enabledSites: { ...DEFAULT_CONFIG.enabledSites, ...(saved.enabledSites || {}) },
    };
  }

  function saveConfig(patch) {
    const cur = getConfig();
    const next = {
      ...cur,
      ...patch,
      enabledSites: { ...cur.enabledSites, ...(patch.enabledSites || {}) },
    };
    GM_setValue('sc_user_cfg_v4', next);
    return next;
  }

  const authCache = { token: null, bearer: null };
  const origFetch = unsafeWindow.fetch;
  unsafeWindow.fetch = async function (...args) {
    const [, init] = args;
    if (init?.headers) {
      const h = init.headers;
      const read = (k) => (typeof h.get === 'function' ? h.get(k) : h[k] || h[k.toLowerCase()]);
      if (read('x-access-token')) authCache.token = read('x-access-token');
      if (read('authorization')) authCache.bearer = read('authorization');
    }
    return origFetch.apply(this, args);
  };

  const origSetHeader = unsafeWindow.XMLHttpRequest.prototype.setRequestHeader;
  unsafeWindow.XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    const lower = String(name).toLowerCase();
    if (lower === 'x-access-token') authCache.token = value;
    if (lower === 'authorization') authCache.bearer = value;
    return origSetHeader.apply(this, arguments);
  };

  function getToken() {
    if (authCache.token) return authCache.token;
    const raw = localStorage.getItem('session') || localStorage.getItem('token') || localStorage.getItem('access_token');
    return raw ? raw.replace(/^"|"$/g, '') : null;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fetchWithBackoff(url, options, maxRetries = 3) {
    let delay = 1500;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await origFetch(url, options);
      if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
        await sleep(delay + Math.floor(Math.random() * 850));
        delay *= 2;
        continue;
      }
      return res;
    }
  }

  function hasCaptcha() {
    return Boolean(
      document.querySelector('iframe[src*="turnstile"], iframe[src*="hcaptcha"], iframe[src*="recaptcha"], #cf-turnstile')
    );
  }

  function findClickable(patterns, root = document) {
    const nodes = Array.from(root.querySelectorAll('button, [role="button"], a, [class*="claim" i], [class*="collect" i]'));
    return nodes.find((el) => {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const txt = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim();
      return patterns.some((rx) => rx.test(txt));
    });
  }

  async function dismissPromoModals() {
    const promoRx = /(sale|offer|package|first purchase|special deal|mega offer|buy gold)/i;
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="popup" i]'));
    for (const dlg of dialogs) {
      const txt = dlg.innerText || '';
      if (promoRx.test(txt) && !/daily/i.test(txt)) {
        const closeBtn = dlg.querySelector('button[aria-label*="close" i], [class*="close" i], button svg')?.closest('button, [role="button"]');
        if (closeBtn) {
          closeBtn.click();
          await sleep(600);
        }
      }
    }
  }

  function appendLog(siteName, status, detail) {
    const logs = GM_getValue('sc_claim_logs_v4', []);
    logs.unshift({ timestamp: new Date().toISOString(), site: siteName, status, detail });
    if (logs.length > 500) logs.length = 500;
    GM_setValue('sc_claim_logs_v4', logs);
  }

  function exportLogs(format = 'csv') {
    const logs = GM_getValue('sc_claim_logs_v4', []);
    const content =
      format === 'json'
        ? JSON.stringify(logs, null, 2)
        : 'timestamp,site,status,detail\n' +
          logs.map((r) => `"${r.timestamp}","${r.site}","${r.status}","${String(r.detail).replace(/"/g, '""')}"`).join('\n');
    const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sc-daily-claims-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
  }

  const SITES = {
    stake_us: {
      name: 'Stake.us',
      host: 'stake.us',
      url: 'https://stake.us/?tab=dailyBonus&modal=wallet',
      hours: 24,
      async claim(cfg) {
        const token = getToken();
        if (!token) return { status: 'NO_AUTH', msg: 'Log in first' };
        if (cfg.enableGraphQL) {
          try {
            const res = await fetchWithBackoff('https://stake.us/_api/graphql', {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-access-token': token },
              body: JSON.stringify({
                operationName: 'ClaimReload',
                variables: { currency: 'sc' },
                query: 'mutation ClaimReload($currency: CurrencyEnum!) { claimReload(currency: $currency) { id amount } }',
              }),
            });
            if (res.ok) {
              const j = await res.json();
              if (j?.data?.claimReload?.id) return { status: 'CLAIMED', msg: 'Reload claimed via API' };
            }
          } catch (_) {}
        }
        await dismissPromoModals();
        let btn = document.querySelector('button[data-testid="claim-daily-bonus"], button[data-testid="vip-reload-claim"]') ||
                  findClickable([/^claim daily bonus$/i, /^claim reload$/i]);
        if (!btn) {
          const wallet = document.querySelector('button[data-testid="wallet-button"]') || findClickable([/^wallet$/i]);
          if (wallet) {
            wallet.click();
            await sleep(1400);
            const tab = findClickable([/daily bonus/i]);
            if (tab) { tab.click(); await sleep(1200); }
            btn = findClickable([/^claim daily bonus$/i, /^claim$/i]);
          }
        }
        if (btn) { btn.click(); await sleep(1000); return { status: 'CLAIMED', msg: 'Daily bonus claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    shuffle_us: {
      name: 'Shuffle.us',
      host: 'shuffle.us',
      url: 'https://shuffle.us/vip-program',
      hours: 24,
      async claim(cfg) {
        const auth = authCache.bearer || (getToken() ? `Bearer ${getToken()}` : null);
        if (!auth) return { status: 'NO_AUTH', msg: 'Log in first' };
        if (cfg.enableGraphQL) {
          try {
            const res = await fetchWithBackoff('https://shuffle.us/main-api/graphql/api/graphql', {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: auth },
              body: JSON.stringify({ operationName: 'ClaimReload', variables: {}, query: 'mutation ClaimReload { claimReload { id } }' }),
            });
            if (res.ok && (await res.json())?.data?.claimReload) return { status: 'CLAIMED', msg: 'Reload claimed via API' };
          } catch (_) {}
        }
        await dismissPromoModals();
        let btn = findClickable([/claim.*(daily|reload|bonus)/i]);
        if (!btn) {
          const vip = findClickable([/^vip$/i, /rewards/i]);
          if (vip) { vip.click(); await sleep(1400); btn = findClickable([/claim.*(daily|reload|bonus)/i, /^claim$/i]); }
        }
        if (btn) { btn.click(); await sleep(1000); return { status: 'CLAIMED', msg: 'Daily reload claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    myprize_us: {
      name: 'MyPrize.us',
      host: 'myprize.us',
      url: 'https://myprize.us/rewards',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        let btn = document.querySelector('[data-testid*="claim" i], [class*="streak" i] button:not([disabled])') ||
                  findClickable([/claim.*(daily|reward|day)/i, /^claim$/i]);
        if (!btn) {
          const nav = findClickable([/^rewards$/i]);
          if (nav) { nav.click(); await sleep(1800); btn = findClickable([/claim.*(daily|reward|day)/i, /^claim$/i]); }
        }
        if (btn) { btn.click(); await sleep(1200); return { status: 'CLAIMED', msg: 'Streak claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    rainbet_us: {
      name: 'Rainbet.us',
      host: 'rainbet.us',
      url: 'https://rainbet.us/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        let btn = findClickable([/claim.*(daily|bonus|calendar|reload)/i]);
        if (!btn) {
          const nav = findClickable([/rewards/i, /calendar/i, /bonuses/i]);
          if (nav) { nav.click(); await sleep(1500); btn = findClickable([/claim.*(daily|bonus|reload)/i, /^claim$/i]); }
        }
        if (btn) { btn.click(); await sleep(1000); return { status: 'CLAIMED', msg: 'Daily bonus claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    rainbet_com: {
      name: 'Rainbet.com',
      host: 'rainbet.com',
      url: 'https://rainbet.com/',
      hours: 8,
      async claim() {
        await dismissPromoModals();
        let btn = findClickable([/claim.*(daily|reload|bonus|rakeback)/i]);
        if (!btn) {
          const nav = findClickable([/rewards/i, /vip/i, /bonuses/i]);
          if (nav) { nav.click(); await sleep(1500); btn = findClickable([/claim.*(daily|reload|bonus)/i, /^claim$/i]); }
        }
        if (btn) { btn.click(); await sleep(1000); return { status: 'CLAIMED', msg: 'Reload/Daily claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    crowncoins: {
      name: 'Crown Coins',
      host: 'crowncoinscasino.com',
      url: 'https://crowncoinscasino.com/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        let btn = findClickable([/^claim$/i, /collect/i, /spin.*wheel/i, /^spin$/i]);
        if (!btn) {
          const nav = findClickable([/rewards/i, /daily bonus/i]);
          if (nav) { nav.click(); await sleep(1600); btn = findClickable([/^claim$/i, /collect/i, /spin/i]); }
        }
        if (btn) { btn.click(); await sleep(1400); return { status: 'CLAIMED', msg: 'Daily streak claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    modo: {
      name: 'Modo.us',
      host: 'modo.us',
      url: 'https://modo.us/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        const modal = document.querySelector('[role="dialog"], [class*="modal" i]');
        const btn = findClickable([/^claim$/i, /claim.*bonus/i, /collect/i], modal || document);
        if (btn) { btn.click(); await sleep(1200); return { status: 'CLAIMED', msg: 'Daily streak claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    pulsz: {
      name: 'Pulsz',
      host: 'pulsz.com',
      url: 'https://www.pulsz.com/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        await sleep(600);
        const btn = findClickable([/^claim$/i, /claim.*daily/i, /collect/i]);
        if (btn) { btn.click(); await sleep(1200); return { status: 'CLAIMED', msg: 'Daily login claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    lonestar: {
      name: 'LoneStar',
      host: 'lonestarcasino.com',
      url: 'https://lonestarcasino.com/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        let btn = findClickable([/^claim$/i, /collect/i, /claim.*bonus/i]);
        if (!btn) {
          const nav = findClickable([/daily/i, /rewards/i]);
          if (nav) { nav.click(); await sleep(1500); btn = findClickable([/^claim$/i, /collect/i]); }
        }
        if (btn) { btn.click(); await sleep(1200); return { status: 'CLAIMED', msg: 'Daily streak claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
    realprize: {
      name: 'RealPrize',
      host: 'realprize.com',
      url: 'https://realprize.com/',
      hours: 24,
      async claim() {
        await dismissPromoModals();
        let btn = findClickable([/^claim$/i, /collect/i, /spin/i]);
        if (!btn) {
          const nav = findClickable([/daily/i, /promotions/i]);
          if (nav) { nav.click(); await sleep(1500); btn = findClickable([/^claim$/i, /collect/i, /spin/i]); }
        }
        if (btn) { btn.click(); await sleep(1200); return { status: 'CLAIMED', msg: 'Daily bonus claimed' }; }
        return { status: 'WAITING', msg: 'On cooldown' };
      },
    },
  };

  const currentKey = Object.keys(SITES).find((k) => location.hostname.includes(SITES[k].host));
  if (!currentKey) return;
  const currentSite = SITES[currentKey];
  const isAutoSpawned = location.hash.includes('autoclaim=1');

  function sendWebhook(cfg, title, desc, color = 0x10b981) {
    if (!cfg.discordWebhook) return;
    GM_xmlhttpRequest({
      method: 'POST',
      url: cfg.discordWebhook,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ embeds: [{ title, description: desc, color, timestamp: new Date().toISOString() }] }),
    });
  }

  function syncClaimToServer(cfg, siteKey, nextClaimAt, status, detail) {
    if (!cfg.cloudSyncUrl) return;
    const base = cfg.cloudSyncUrl.replace(/\/$/, '');
    GM_xmlhttpRequest({
      method: 'POST',
      url: `${base}/api/sync-claim`,
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Key': cfg.cloudSyncKey || '',
      },
      data: JSON.stringify({ site_key: siteKey, next_claim_at: nextClaimAt, status, detail, source: 'tampermonkey' }),
    });
  }

  function pullCooldownsFromServer(cfg) {
    if (!cfg.cloudSyncUrl) return;
    const base = cfg.cloudSyncUrl.replace(/\/$/, '');
    GM_xmlhttpRequest({
      method: 'GET',
      url: `${base}/api/cooldowns`,
      headers: { 'X-Sync-Key': cfg.cloudSyncKey || '' },
      onload: (res) => {
        try {
          const data = JSON.parse(res.responseText);
          if (data?.cooldowns) {
            const local = getTimers();
            for (const [k, row] of Object.entries(data.cooldowns)) {
              if (row.next_claim_at > (local[k] || 0)) local[k] = row.next_claim_at;
            }
            GM_setValue('sc_timers_v4', local);
            renderGrid();
          }
        } catch (_) {}
      },
    });
  }

  function getTimers() { return GM_getValue('sc_timers_v4', {}); }
  function setTimer(k, ts) { const m = getTimers(); m[k] = ts; GM_setValue('sc_timers_v4', m); }
  function fmtLeft(ms) {
    if (ms <= 0) return 'READY';
    const m = Math.floor(ms / 60_000);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  GM_addStyle(`
    #sc4-hud {
      position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
      background: #070b14; border: 1px solid #00f0ff; border-radius: 8px;
      color: #e2e8f0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px; width: 330px; box-shadow: 0 0 22px rgba(0, 240, 255, 0.25);
    }
    #sc4-hdr {
      background: #0f172a; padding: 7px 10px; cursor: move;
      display: flex; justify-content: space-between; align-items: center;
      border-bottom: 1px solid #1e293b; color: #38bdf8; font-weight: 700;
    }
    #sc4-body, #sc4-settings { padding: 8px 10px; }
    #sc4-settings { display: none; border-top: 1px solid #1e293b; background: #0b1120; max-height: 340px; overflow-y: auto; }
    #sc4-grid { max-height: 165px; overflow-y: auto; margin: 6px 0; border-top: 1px solid #1e293b; border-bottom: 1px solid #1e293b; padding: 4px 0; }
    .sc4-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .sc4-ready { color: #10b981; font-weight: 700; }
    .sc4-wait { color: #64748b; }
    .sc4-off { color: #475569; text-decoration: line-through; }
    .sc4-btns { display: flex; gap: 4px; margin-top: 6px; }
    .sc4-btn {
      flex: 1; background: #0284c7; color: #fff; border: none; border-radius: 4px;
      padding: 5px; cursor: pointer; font-family: inherit; font-size: 10px; font-weight: 600;
    }
    .sc4-btn:hover { background: #0ea5e9; }
    .sc4-btn.alt { background: #1e293b; border: 1px solid #334155; }
    .sc4-input {
      width: 100%; box-sizing: border-box; background: #070b14; border: 1px solid #334155;
      color: #e2e8f0; padding: 4px 6px; border-radius: 4px; font-size: 10px; margin: 3px 0 7px;
    }
    .sc4-site-checks { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; margin: 4px 0 8px; }
  `);

  const cfg0 = getConfig();
  const hud = document.createElement('div');
  hud.id = 'sc4-hud';
  hud.innerHTML = `
    <div id="sc4-hdr">
      <span>⚡ SC Auto-Claimer (${currentSite.name})</span>
      <div>
        <span id="sc4-gear" title="Settings" style="cursor:pointer;margin-right:6px;">⚙</span>
        <span id="sc4-min" title="Minimize" style="cursor:pointer;">[–]</span>
      </div>
    </div>
    <div id="sc4-body">
      <div>Status: <span id="sc4-status" style="color:#34d399;">Ready</span></div>
      <div id="sc4-grid"></div>
      <div class="sc4-btns">
        <button class="sc4-btn" id="sc4-now">Claim Now</button>
        <button class="sc4-btn alt" id="sc4-next">Next Due</button>
        <button class="sc4-btn alt" id="sc4-csv">CSV</button>
        <button class="sc4-btn alt" id="sc4-json">JSON</button>
      </div>
    </div>
    <div id="sc4-settings">
      <div style="color:#38bdf8;font-weight:700;margin-bottom:4px;">User Preferences</div>
      <label><input type="checkbox" id="opt-auto" ${cfg0.enableAutoClaim ? 'checked' : ''}> Auto-Claim on Visit</label><br>
      <label><input type="checkbox" id="opt-cycle" ${cfg0.enableTabCycler ? 'checked' : ''}> Background Auto-Tab Cycler</label><br>
      <label><input type="checkbox" id="opt-gql" ${cfg0.enableGraphQL ? 'checked' : ''}> Direct GraphQL API Mode</label>
      <div style="margin-top:6px;">Personal Discord Webhook (Optional):</div>
      <input class="sc4-input" id="opt-hook" placeholder="https://discord.com/api/webhooks/..." value="${cfg0.discordWebhook}">
      <div>Cloud Sync API URL (Optional):</div>
      <input class="sc4-input" id="opt-sync-url" placeholder="http://localhost:3080" value="${cfg0.cloudSyncUrl}">
      <div>Cloud Sync API Key (Optional):</div>
      <input class="sc4-input" id="opt-sync-key" placeholder="X-Sync-Key secret" value="${cfg0.cloudSyncKey}">
      <div>Active Sites:</div>
      <div class="sc4-site-checks">
        ${Object.entries(SITES).map(([k, s]) => `<label><input type="checkbox" data-site="${k}" ${cfg0.enabledSites[k] ? 'checked' : ''}> ${s.name}</label>`).join('')}
      </div>
      <button class="sc4-btn" id="sc4-save">Save Settings</button>
    </div>
  `;
  document.body.appendChild(hud);

  const hdr = document.getElementById('sc4-hdr');
  let drag = false, dx = 0, dy = 0;
  hdr.addEventListener('mousedown', (e) => { drag = true; dx = e.clientX - hud.offsetLeft; dy = e.clientY - hud.offsetTop; });
  document.addEventListener('mousemove', (e) => {
    if (!drag) return;
    hud.style.left = `${e.clientX - dx}px`;
    hud.style.top = `${e.clientY - dy}px`;
    hud.style.right = 'auto';
    hud.style.bottom = 'auto';
  });
  document.addEventListener('mouseup', () => (drag = false));

  document.getElementById('sc4-min').onclick = () => {
    const b = document.getElementById('sc4-body');
    b.style.display = b.style.display === 'none' ? 'block' : 'none';
  };
  document.getElementById('sc4-gear').onclick = () => {
    const s = document.getElementById('sc4-settings');
    s.style.display = s.style.display === 'none' ? 'block' : 'none';
  };
  document.getElementById('sc4-csv').onclick = () => exportLogs('csv');
  document.getElementById('sc4-json').onclick = () => exportLogs('json');

  document.getElementById('sc4-save').onclick = () => {
    const siteChecks = {};
    hud.querySelectorAll('input[data-site]').forEach((cb) => { siteChecks[cb.dataset.site] = cb.checked; });
    const updated = saveConfig({
      enableAutoClaim: document.getElementById('opt-auto').checked,
      enableTabCycler: document.getElementById('opt-cycle').checked,
      enableGraphQL: document.getElementById('opt-gql').checked,
      discordWebhook: document.getElementById('opt-hook').value.trim(),
      cloudSyncUrl: document.getElementById('opt-sync-url').value.trim(),
      cloudSyncKey: document.getElementById('opt-sync-key').value.trim(),
      enabledSites: siteChecks,
    });
    document.getElementById('sc4-settings').style.display = 'none';
    document.getElementById('sc4-status').textContent = 'Settings saved!';
    pullCooldownsFromServer(updated);
    renderGrid();
  };

  function renderGrid() {
    const cfg = getConfig();
    const timers = getTimers();
    const now = Date.now();
    document.getElementById('sc4-grid').innerHTML = Object.entries(SITES).map(([k, s]) => {
      if (!cfg.enabledSites[k]) return `<div class="sc4-row"><span class="sc4-off">${s.name}</span><span class="sc4-off">OFF</span></div>`;
      const rem = (timers[k] || 0) - now;
      return `<div class="sc4-row"><span>${s.name}</span><span class="${rem <= 0 ? 'sc4-ready' : 'sc4-wait'}">${fmtLeft(rem)}</span></div>`;
    }).join('');
  }

  async function runSite(force = false) {
    const cfg = getConfig();
    if (!force && (!cfg.enableAutoClaim || !cfg.enabledSites[currentKey])) {
      document.getElementById('sc4-status').textContent = 'Disabled in settings';
      renderGrid();
      return;
    }
    const now = Date.now();
    const nextAt = getTimers()[currentKey] || 0;
    if (!force && !isAutoSpawned && now < nextAt) {
      document.getElementById('sc4-status').textContent = `Next in ${fmtLeft(nextAt - now)}`;
      renderGrid();
      return;
    }
    if (hasCaptcha()) {
      document.getElementById('sc4-status').textContent = '⚠️ Solve Captcha';
      appendLog(currentSite.name, 'CAPTCHA', 'Captcha verification required');
      sendWebhook(cfg, `⚠️ Captcha: ${currentSite.name}`, 'Manual verification needed.', 0xf59e0b);
      syncClaimToServer(cfg, currentKey, now + 3600_000, 'CAPTCHA', 'Turnstile/Captcha detected');
      return;
    }

    document.getElementById('sc4-status').textContent = 'Checking bonus...';
    const res = await currentSite.claim(cfg);
    document.getElementById('sc4-status').textContent = res.msg;
    appendLog(currentSite.name, res.status, res.msg);

    if (res.status === 'CLAIMED') {
      const jitter = (Math.floor(Math.random() * (cfg.jitterMaxSec - cfg.jitterMinSec + 1)) + cfg.jitterMinSec) * 1000;
      const nextTs = now + currentSite.hours * 3600_000 + jitter;
      setTimer(currentKey, nextTs);
      sendWebhook(cfg, `✅ ${currentSite.name} Claimed`, res.msg, 0x10b981);
      syncClaimToServer(cfg, currentKey, nextTs, 'CLAIMED', res.msg);
    } else if (isAutoSpawned) {
      setTimer(currentKey, now + 2 * 3600_000);
    }
    renderGrid();

    if (isAutoSpawned && cfg.autoCloseSpawned) {
      await sleep(2500);
      window.close();
    }
  }

  function spawnNextDue() {
    const cfg = getConfig();
    if (!cfg.enableTabCycler) return;
    const now = Date.now();
    if (now - GM_getValue('sc_last_spawn_v4', 0) < 45_000) return;

    const timers = getTimers();
    const due = Object.keys(SITES).find((k) => k !== currentKey && cfg.enabledSites[k] && (timers[k] || 0) <= now);
    if (!due) return;

    GM_setValue('sc_last_spawn_v4', now);
    const sep = SITES[due].url.includes('?') ? '&' : '?';
    GM_openInTab(`${SITES[due].url}${sep}#autoclaim=1`, { active: false, insert: true });
  }

  document.getElementById('sc4-now').onclick = () => runSite(true);
  document.getElementById('sc4-next').onclick = () => spawnNextDue();

  pullCooldownsFromServer(getConfig());
  renderGrid();
  setTimeout(async () => {
    await runSite(false);
    if (!isAutoSpawned) spawnNextDue();
  }, 5000);

  setInterval(() => {
    renderGrid();
    if (!isAutoSpawned) spawnNextDue();
  }, 30_000);
})();
