import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MainApp } from './App';
import { getHistory, summarize, estimateProfit } from './portfolio';
import { nextRun, fmtHistDate, ymKey } from './schedule';
import { HISTORY_URL } from './api';

vi.mock('aws-amplify/auth', async (original) => ({
  ...await original(),
  fetchAuthSession: async () => ({ tokens: { idToken: 'test' } }),
}));

const success = { id: '1', at: '2026-01-02T00:00:00Z', type: 'purchase', status: 'ok', amount: 10000, btc: 0.001 };
const response = data => ({ ok: true, json: async () => data });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('schedule and history use JST across month and weekday boundaries', () => {
  const now = '2026-12-31T15:00:00Z';
  expect(nextRun('daily', null, 0, now)).toBe('1/2(土) 00:00');
  expect(nextRun('weekly', 5, 9, now)).toBe('1/1(金) 09:00');
  expect(nextRun('monthly', 1, 0, now)).toBe('2/1(月) 00:00');
  expect(fmtHistDate(now)).toBe('2027/1/1(金) 00:00');
  expect(ymKey(now)).toBe('2027年1月');
});

test('all pages count, including rows after an empty filtered page', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(response({ items: Array(200).fill(success), nextCursor: 'a#b' }))
    .mockResolvedValueOnce(response({ items: [], nextCursor: 'c' }))
    .mockResolvedValueOnce(response({ items: [success], nextCursor: null }));
  vi.stubGlobal('fetch', fetch);
  const { stats } = await getHistory();
  expect(fetch.mock.calls[1][0]).toBe(HISTORY_URL + '?cursor=a%23b');
  expect(stats).toEqual({ count: 201, totalJpy: 2010000, totalBtc: 0.201, average: 10000000 });
});

test('never report incomplete totals on a pagination failure', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(response({ items: [success], nextCursor: 'more' }))
    .mockResolvedValueOnce({ ok: false }));
  await expect(getHistory()).rejects.toThrow('履歴');
});

test('weighted average uses actual successful purchases and requires a valid market price', () => {
  const stats = summarize([success, { ...success, amount: 26000, btc: 0.002 },
    { ...success, status: 'pending' }, { ...success, status: 'failed' },
    { ...success, orderId: 'DRY_RUN' }, { type: 'change' }]);
  expect(stats.average).toBe(12000000);
  expect(estimateProfit(stats, 11000000)).toBe(-3000);
  expect(estimateProfit(stats, null)).toBeNull();
  expect(estimateProfit(summarize([]), 1)).toBeNull();
  expect(summarize([{ ...success, btc: null }])).toBeNull();
});

function setup() {
  const posts = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/balance')) return response({
      configured: true, jpy: 50000, btc: 0.02, buyingPower: 3000, btcJpyRate: 12000000,
    });
    if (url.endsWith('/history')) return response({ items: [success], nextCursor: null });
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      posts.push(body);
      return response({ ...body, revision: 'v' + posts.length });
    }
    return response({ apiConfigured: true, frequency: 'monthly', amount: 10000, scheduleTime: 9, scheduleDay: 1 });
  }));
  render(<MainApp />);
  return posts;
}

const click = name => fireEvent.click(screen.getByRole('button', { name }));

test('warns about spot buying power, confirms pause/resume independently from a draft', async () => {
  const posts = setup();
  expect(await screen.findByText(/¥7,000 不足/)).toBeVisible();
  expect(await screen.findByText('+¥2,000')).toBeVisible();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  click('積立を一時停止');
  expect(posts).toHaveLength(0);
  click('積立設定を変更');
  click('増やす');
  click('ホーム');
  click('積立を一時停止');
  expect(await screen.findByText('積立は一時停止中です')).toBeVisible();
  expect(screen.queryByText(/不足しています/)).toBeNull();
  click('積立を再開');
  await waitFor(() => expect(posts).toEqual([{ paused: true, revision: null }, { paused: false, revision: 'v1' }]));
  expect(confirm.mock.lastCall[0]).toContain('¥10,000');
  click('履歴');
  click('積立設定');
  expect(screen.getByRole('textbox', { name: '積立金額' })).toHaveValue('11,000');
  click('保存する');
  await waitFor(() => expect(posts[2]?.amount).toBe(11000));
  expect(posts[2]).not.toHaveProperty('paused');
});

test('fees live in the account menu and opening the menu keeps the draft', async () => {
  setup();
  await screen.findByText('積立の状況');
  expect(screen.queryByText('送金手数料')).toBeNull();
  click('積立設定');
  click('増やす');
  click('アカウントメニュー');
  expect(screen.getByText('送金手数料')).toBeVisible();
  click(/戻る/);
  expect(screen.getByRole('textbox', { name: '積立金額' })).toHaveValue('11,000');
});
