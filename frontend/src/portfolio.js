import { useEffect, useState } from 'react';
import { authFetch, HISTORY_URL, BALANCE_URL } from './api';

export function summarize(items) {
  let count = 0;
  let sats = 0;
  let totalJpy = 0;
  for (const item of items) {
    if (item.type !== 'purchase' || item.status !== 'ok' || item.orderId === 'DRY_RUN') continue;
    if (!(Number(item.btc) > 0 && Number(item.amount) > 0)) return null;
    count++;
    sats += Math.round(Number(item.btc) * 1e8);
    totalJpy += Number(item.amount);
  }
  const totalBtc = sats / 1e8;
  return { count, totalJpy, totalBtc, average: sats ? Math.round(totalJpy / totalBtc) : null };
}

export function estimateProfit(stats, rate) {
  if (!stats?.count || !(rate > 0)) return null;
  return Math.round(stats.totalBtc * rate) - stats.totalJpy;
}

export async function getHistory(signal) {
  const items = [];
  let cursor;
  const seen = new Set();
  do {
    const url = cursor ? HISTORY_URL + '?cursor=' + encodeURIComponent(cursor) : HISTORY_URL;
    const res = await authFetch(url, { signal });
    if (!res.ok) throw new Error('履歴を取得できませんでした');
    const data = await res.json();
    if (!Array.isArray(data.items) || !Object.hasOwn(data, 'nextCursor')) {
      throw new Error('全履歴を確認できません。履歴APIの更新が必要です。');
    }
    items.push(...data.items);
    cursor = data.nextCursor;
    if (seen.has(cursor)) throw new Error('履歴の取得を続けられませんでした');
    seen.add(cursor);
  } while (cursor);
  return { items, stats: summarize(items) };
}

async function getBalance(signal) {
  const res = await authFetch(BALANCE_URL, { signal });
  const data = await res.json();
  if (!res.ok || !data.configured) throw new Error('残高を取得できませんでした');
  return data;
}

function useResource(fetchData, version, settings, enabled = true) {
  const [result, setResult] = useState({ loading: enabled });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    setResult({ loading: true });
    fetchData(signal).then(
      data => { if (!signal.aborted) setResult({ data }); },
      error => { if (!signal.aborted) setResult({ error: error.message }); },
    );
    return () => controller.abort();
  }, [fetchData, version, settings, enabled]);
  return result;
}

export function usePortfolio(settings) {
  const [revision, setRevision] = useState(0);
  const balance = useResource(getBalance, revision, settings, settings.apiConfigured);
  const history = useResource(getHistory, revision, settings);
  return {
    balance,
    history: { items: [], ...history.data, loading: history.loading, error: history.error },
    refresh: () => setRevision(v => v + 1),
  };
}
