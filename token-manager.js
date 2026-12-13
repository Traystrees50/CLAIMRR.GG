import { saveAuthToken, getAuthToken } from '../db/database.js';

export function attachTokenInterceptor(page, siteKey) {
  page.on('request', (request) => {
    const headers = request.headers();
    const xToken = headers['x-access-token'];
    const auth = headers['authorization'];
    const csrf = headers['x-csrf-token'];

    if (xToken && xToken.length > 12) {
      saveAuthToken(siteKey, 'x-access-token', xToken);
    } else if (auth && auth.toLowerCase().startsWith('bearer ') && auth.length > 20) {
      saveAuthToken(siteKey, 'authorization', auth);
    } else if (csrf && csrf.length > 12) {
      saveAuthToken(siteKey, 'x-csrf-token', csrf);
    }
  });
}

export async function extractBrowserStorageToken(page, siteKey) {
  try {
    const token = await page.evaluate(() => {
      const raw =
        localStorage.getItem('session') ||
        localStorage.getItem('token') ||
        localStorage.getItem('access_token');
      return raw ? raw.replace(/^"|"$/g, '') : null;
    });
    if (token && token.length > 12) {
      saveAuthToken(siteKey, 'x-access-token', token);
      return { header_name: 'x-access-token', token_value: token };
    }
  } catch (_) {}
  return getAuthToken(siteKey);
}
