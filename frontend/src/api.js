import { fetchAuthSession } from 'aws-amplify/auth';

const API_BASE = (import.meta.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');
export const API_URL = `${API_BASE}/settings`;
export const BALANCE_URL = `${API_BASE}/balance`;
export const HISTORY_URL = `${API_BASE}/history`;

export async function authFetch(url, options = {}) {
  const session = await fetchAuthSession();
  const idToken = session.tokens?.idToken?.toString();
  if (!idToken) {
    throw new Error('認証セッションを取得できません。再ログインしてください');
  }

  const headers = new Headers(options.headers || {});
  headers.set('Authorization', idToken);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(url, { ...options, headers });
}
