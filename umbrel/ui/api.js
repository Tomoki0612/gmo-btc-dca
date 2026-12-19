export const API_URL = '/api/settings';
export const BALANCE_URL = '/api/balance';
export const HISTORY_URL = '/api/history';
let token = '';

export async function login(password, code) {
  const res = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, code }),
  });
  const data = await res.json();
  if (!res.ok || !data.token) throw new Error(data.message || '認証を確認してください');
  token = data.token;
}

export async function authFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options, redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  });
  if (res.status === 401) window.location.reload();
  return res;
}
