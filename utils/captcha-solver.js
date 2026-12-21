import { sleep } from './jitter.js';

export async function detectCaptcha(page) {
  return page.evaluate(() => {
    const turnstileEl = document.querySelector('.cf-turnstile[data-sitekey], [data-sitekey]');
    const turnstileFrame = document.querySelector('iframe[src*="turnstile"]');
    const hcaptchaFrame = document.querySelector('iframe[src*="hcaptcha"]');
    const recaptchaFrame = document.querySelector('iframe[src*="recaptcha"]');

    if (turnstileEl || turnstileFrame) {
      return {
        detected: true,
        type: 'turnstile',
        sitekey: turnstileEl?.getAttribute('data-sitekey') || null,
        pageurl: location.href,
      };
    }
    if (hcaptchaFrame) {
      return {
        detected: true,
        type: 'hcaptcha',
        sitekey: document.querySelector('[data-sitekey]')?.getAttribute('data-sitekey') || null,
        pageurl: location.href,
      };
    }
    if (recaptchaFrame) {
      return {
        detected: true,
        type: 'recaptcha',
        sitekey: document.querySelector('[data-sitekey]')?.getAttribute('data-sitekey') || null,
        pageurl: location.href,
      };
    }
    return { detected: false };
  });
}

export async function waitForCloudflareInterstitial(page, maxWaitMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const isChallenge = await page
      .evaluate(() => {
        const title = document.title || '';
        return (
          title.includes('Just a moment') ||
          Boolean(document.querySelector('#challenge-running, #challenge-stage'))
        );
      })
      .catch(() => false);

    if (!isChallenge) return true;
    await sleep(2000);
  }
  return false;
}

export async function solveCaptchaIfConfigured(page, captchaInfo) {
  const provider = (process.env.CAPTCHA_PROVIDER || 'none').toLowerCase();
  const apiKey = process.env.CAPTCHA_API_KEY || '';

  if (provider === 'none' || !apiKey || !captchaInfo.sitekey) {
    return { solved: false, reason: 'No automated captcha solver configured' };
  }

  try {
    if (provider === '2captcha') {
      const method = captchaInfo.type === 'turnstile' ? 'turnstile' : captchaInfo.type === 'hcaptcha' ? 'hcaptcha' : 'userrecaptcha';
      const inParams = new URLSearchParams({
        key: apiKey,
        method,
        sitekey: captchaInfo.sitekey,
        pageurl: captchaInfo.pageurl,
        json: '1',
      });
      const createRes = await fetch(`https://2captcha.com/in.php?${inParams.toString()}`);
      const createData = await createRes.json();
      if (createData.status !== 1) return { solved: false, reason: createData.request || '2Captcha submit failed' };

      const taskId = createData.request;
      for (let i = 0; i < 24; i++) {
        await sleep(5000);
        const res = await fetch(`https://2captcha.com/res.php?key=${apiKey}&action=get&id=${taskId}&json=1`);
        const data = await res.json();
        if (data.status === 1) {
          await injectCaptchaToken(page, data.request);
          return { solved: true };
        }
        if (data.request !== 'CAPCHA_NOT_READY') {
          return { solved: false, reason: data.request };
        }
      }
    }

    if (provider === 'capsolver') {
      const taskType =
        captchaInfo.type === 'turnstile'
          ? 'AntiTurnstileTaskProxyLess'
          : captchaInfo.type === 'hcaptcha'
            ? 'HCaptchaTaskProxyLess'
            : 'ReCaptchaV2TaskProxyLess';
      const createRes = await fetch('https://api.capsolver.com/createTask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientKey: apiKey,
          task: { type: taskType, websiteURL: captchaInfo.pageurl, websiteKey: captchaInfo.sitekey },
        }),
      });
      const createData = await createRes.json();
      if (!createData.taskId) return { solved: false, reason: createData.errorDescription || 'CapSolver submit failed' };

      for (let i = 0; i < 24; i++) {
        await sleep(5000);
        const res = await fetch('https://api.capsolver.com/getTaskResult', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientKey: apiKey, taskId: createData.taskId }),
        });
        const data = await res.json();
        if (data.status === 'ready' && data.solution?.token) {
          await injectCaptchaToken(page, data.solution.token);
          return { solved: true };
        }
      }
    }
  } catch (err) {
    return { solved: false, reason: err.message };
  }

  return { solved: false, reason: 'Solver timed out' };
}

async function injectCaptchaToken(page, token) {
  await page.evaluate((tok) => {
    const selectors = [
      '[name="cf-turnstile-response"]',
      '[name="h-captcha-response"]',
      '[name="g-recaptcha-response"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) el.value = tok;
    }
  }, token);
}
