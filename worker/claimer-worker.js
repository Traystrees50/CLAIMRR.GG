import 'dotenv/config';
import { chromium } from 'playwright';
import cron from 'node-cron';
import path from 'path';
import { getAllCooldowns, upsertCooldown, insertLog } from '../db/database.js';
import { humanDelay, getCooldownJitterMs, shuffleArray, fetchWithBackoff } from '../utils/jitter.js';
import { attachTokenInterceptor, extractBrowserStorageToken } from '../utils/token-manager.js';
import { detectCaptcha, waitForCloudflareInterstitial, solveCaptchaIfConfigured } from '../utils/captcha-solver.js';

const USER_DATA_DIR = path.resolve('./data/chrome-profile-data');
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';
const PROXY_URL = process.env.PROXY_URL || '';

const SITES = [
  { key: 'stake_us', name: 'Stake.us', url: 'https://stake.us/?tab=dailyBonus&modal=wallet', hours: 24 },
  { key: 'shuffle_us', name: 'Shuffle.us', url: 'https://shuffle.us/vip-program', hours: 24 },
  { key: 'myprize_us', name: 'MyPrize.us', url: 'https://myprize.us/rewards', hours: 24 },
  { key: 'rainbet_us', name: 'Rainbet.us', url: 'https://rainbet.us/', hours: 24 },
  { key: 'rainbet_com', name: 'Rainbet.com', url: 'https://rainbet.com/', hours: 8 },
  { key: 'crowncoins', name: 'Crown Coins', url: 'https://crowncoinscasino.com/', hours: 24 },
  { key: 'modo', name: 'Modo.us', url: 'https://modo.us/', hours: 24 },
  { key: 'pulsz', name: 'Pulsz', url: 'https://www.pulsz.com/', hours: 24 },
  { key: 'lonestar', name: 'LoneStar', url: 'https://lonestarcasino.com/', hours: 24 },
  { key: 'realprize', name: 'RealPrize', url: 'https://realprize.com/', hours: 24 },
];

async function sendDiscordWebhook(title, description, color = 0x10b981) {
  if (!DISCORD_WEBHOOK_URL) return;
  await fetch(DISCORD_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embeds: [{ title, description, color, timestamp: new Date().toISOString() }],
    }),
  }).catch(() => {});
}

async function dismissPromoModals(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await humanDelay(400, 900);

  await page.evaluate(() => {
    const promoRx = /(sale|offer|package|first purchase|special deal|mega offer|buy gold)/i;
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="popup" i]'));
    for (const dlg of dialogs) {
      const txt = dlg.innerText || '';
      if (promoRx.test(txt) && !/daily/i.test(txt)) {
        const closeBtn = dlg
          .querySelector('button[aria-label*="close" i], [class*="close" i], button svg')
          ?.closest('button, [role="button"]');
        if (closeBtn) closeBtn.click();
      }
    }
  }).catch(() => {});
}

async function tryGraphQLClaim(page, siteKey) {
  const auth = await extractBrowserStorageToken(page, siteKey);
  if (!auth) return null;

  if (siteKey === 'stake_us') {
    const res = await fetchWithBackoff('https://stake.us/_api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [auth.header_name]: auth.token_value,
      },
      body: JSON.stringify({
        operationName: 'ClaimReload',
        variables: { currency: 'sc' },
        query: 'mutation ClaimReload($currency: CurrencyEnum!) { claimReload(currency: $currency) { id amount } }',
      }),
    }).catch(() => null);

    if (res && res.ok) {
      const json = await res.json().catch(() => ({}));
      if (json?.data?.claimReload?.id) {
        return `Stake.us GraphQL reload claimed (${json.data.claimReload.amount} SC)`;
      }
    }
  }

  if (siteKey === 'shuffle_us') {
    const headerVal = auth.header_name === 'authorization' ? auth.token_value : `Bearer ${auth.token_value}`;
    const res = await fetchWithBackoff('https://shuffle.us/main-api/graphql/api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: headerVal,
      },
      body: JSON.stringify({
        operationName: 'ClaimReload',
        variables: {},
        query: 'mutation ClaimReload { claimReload { id } }',
      }),
    }).catch(() => null);

    if (res && res.ok) {
      const json = await res.json().catch(() => ({}));
      if (json?.data?.claimReload) {
        return 'Shuffle.us GraphQL reload claimed';
      }
    }
  }

  return null;
}

async function runSiteNavigationAndClaim(page, site) {
  const gqlMsg = await tryGraphQLClaim(page, site.key);
  if (gqlMsg) return { status: 'CLAIMED', detail: gqlMsg };

  await dismissPromoModals(page);
  await humanDelay(600, 1200);

  const navTriggers = {
    stake_us: [/wallet/i, /daily bonus/i],
    shuffle_us: [/^vip$/i, /rewards/i],
    myprize_us: [/^rewards$/i],
    rainbet_us: [/rewards/i, /calendar/i, /bonuses/i],
    rainbet_com: [/rewards/i, /vip/i, /bonuses/i],
    crowncoins: [/rewards/i, /daily bonus/i],
    lonestar: [/daily/i, /rewards/i],
    realprize: [/daily/i, /promotions/i],
  };

  const directClaimRx = /^(claim|claim daily bonus|claim daily|claim reload|claim reward|collect|spin|spin wheel)$/i;
  let claimBtn = page.locator('button, [role="button"], a').filter({ hasText: directClaimRx }).first();

  if (!(await claimBtn.isVisible({ timeout: 2500 }).catch(() => false)) && navTriggers[site.key]) {
    for (const rx of navTriggers[site.key]) {
      const nav = page.locator('button, [role="button"], a').filter({ hasText: rx }).first();
      if (await nav.isVisible({ timeout: 2000 }).catch(() => false)) {
        await nav.click();
        await humanDelay(1400, 2400);
      }
    }
    claimBtn = page.locator('button, [role="button"], a').filter({ hasText: directClaimRx }).first();
  }

  if (await claimBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await claimBtn.click();
    await humanDelay(1500, 2500);
    return { status: 'CLAIMED', detail: `${site.name} daily bonus claimed via Playwright` };
  }

  return { status: 'WAITING', detail: 'Daily bonus currently on cooldown' };
}

async function runWorkerSweepInternal() {
  const isLoginMode = process.argv.includes('--login');
  const cooldownMap = getAllCooldowns();
  const now = Date.now();

  const dueSites = isLoginMode
    ? SITES
    : shuffleArray(
        SITES.filter((s) => {
          const rec = cooldownMap[s.key];
          return !rec || rec.next_claim_at <= now;
        })
      );

  if (dueSites.length === 0) {
    console.log('[WORKER] All 10 platforms are currently cooling down.');
    return;
  }

  const launchOpts = {
    headless: !isLoginMode,
    viewport: { width: 1366, height: 768 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
    args: ['--disable-blink-features=AutomationControlled'],
  };
  if (PROXY_URL) {
    launchOpts.proxy = { server: PROXY_URL };
  }

  const context = await chromium.launchPersistentContext(USER_DATA_DIR, launchOpts);

  if (isLoginMode) {
    console.log('[LOGIN MODE] Opening all 10 sites. Sign in to each account, then close the browser window.');
    for (const site of SITES) {
      const p = await context.newPage();
      attachTokenInterceptor(p, site.key);
      await p.goto(site.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    await new Promise((resolve) => context.on('close', resolve));
    console.log('[LOGIN MODE] Browser closed. Session cookies saved to ./data/chrome-profile-data.');
    return;
  }

  console.log(`[WORKER] Checking ${dueSites.length} due site(s) in randomized order...`);

  for (const site of dueSites) {
    const page = await context.newPage();
    attachTokenInterceptor(page, site.key);

    try {
      await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await waitForCloudflareInterstitial(page, 20000);
      await humanDelay(2500, 4500);

      const captcha = await detectCaptcha(page);
      if (captcha.detected) {
        const solveRes = await solveCaptchaIfConfigured(page, captcha);
        if (!solveRes.solved) {
          const snoozeUntil = Date.now() + 3600_000;
          upsertCooldown(site.key, snoozeUntil, 'CAPTCHA', 'worker');
          insertLog(site.key, 'CAPTCHA', solveRes.reason || 'Captcha required', 'worker');
          await sendDiscordWebhook(
            `⚠️ Captcha Required: ${site.name}`,
            `Automated claim paused (${solveRes.reason}). Run \`npm run login\` to verify manually.`,
            0xf59e0b
          );
          await page.close();
          continue;
        }
        await humanDelay(1500, 2500);
      }

      const result = await runSiteNavigationAndClaim(page, site);

      if (result.status === 'CLAIMED') {
        const nextTs = Date.now() + site.hours * 3600_000 + getCooldownJitterMs();
        upsertCooldown(site.key, nextTs, 'CLAIMED', 'worker');
        insertLog(site.key, 'CLAIMED', result.detail, 'worker');
        await sendDiscordWebhook(`✅ ${site.name} Claimed`, result.detail, 0x10b981);
      } else {
        const retryTs = Date.now() + 2 * 3600_000;
        upsertCooldown(site.key, retryTs, 'WAITING', 'worker');
        insertLog(site.key, 'WAITING', result.detail, 'worker');
      }
    } catch (err) {
      const retryTs = Date.now() + 3600_000;
      upsertCooldown(site.key, retryTs, 'ERROR', 'worker');
      insertLog(site.key, 'ERROR', err.message, 'worker');
    } finally {
      await page.close().catch(() => {});
      await humanDelay(2000, 5000);
    }
  }

  await context.close();
}

let activeSweep = null;

// Prevent the 15-minute scheduler or a manual trigger from opening overlapping
// persistent browser contexts while a previous sweep is still running.
export function runWorkerSweep() {
  if (activeSweep) {
    console.log('[WORKER] Sweep already running; skipping overlapping trigger.');
    return activeSweep;
  }
  activeSweep = runWorkerSweepInternal().finally(() => {
    activeSweep = null;
  });
  return activeSweep;
}

if (process.argv.includes('--login')) {
  runWorkerSweep();
} else {
  runWorkerSweep();
  cron.schedule('*/15 * * * *', () => {
    runWorkerSweep();
  });
}
