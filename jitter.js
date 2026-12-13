export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function humanDelay(minMs = 900, maxMs = 2800) {
  await sleep(randomInt(minMs, maxMs));
}

export function getCooldownJitterMs() {
  const minSec = Number(process.env.JITTER_MIN_SEC || 90);
  const maxSec = Number(process.env.JITTER_MAX_SEC || 600);
  return randomInt(minSec, maxSec) * 1000;
}

export function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function fetchWithBackoff(url, options = {}, maxRetries = 3) {
  let delay = 1500;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, options);
    if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
      await sleep(delay + randomInt(250, 1200));
      delay *= 2;
      continue;
    }
    return res;
  }
}
