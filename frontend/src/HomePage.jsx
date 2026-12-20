import { useEffect, useRef, useState } from 'react';
import { API_URL, authFetch } from './api';
import { fmtYen, fmtBtc, fmtSchedule, fmtTime, nextPurchase, describeBonuses, fmtHistDate } from './schedule';
import { usePortfolio } from './portfolio';
import { BalanceCard } from './BalanceCard';
import { SettingsPage } from './SettingsPage';
import { HistoryPage } from './HistoryPage';
import './HomePage.css';

function Performance({ stats }) {
  return (
    <section className="field-card performance">
      <h2>積立実績</h2>
      <dl>
        <div><dt>投入額</dt><dd>{fmtYen(stats.totalJpy)}</dd></div>
        <div><dt>購入数量</dt><dd>{fmtBtc(stats.totalBtc)} BTC</dd></div>
        <div><dt>平均取得単価 / BTC</dt><dd>{stats.count ? fmtYen(stats.average) : '—'}</dd></div>
      </dl>
    </section>
  );
}

function Recent({ history, showHistory, refresh }) {
  const { loading, items, error, stats } = history;
  const recent = items.filter(it => it.type === 'purchase').slice(0, 3);
  return (
    <section className="field-card">
      <div className="dash-row">
        <h2>最近の購入</h2>
        <button className="text-btn" onClick={showHistory}>履歴を見る →</button>
      </div>
      {loading ? <p role="status">履歴を読み込み中…</p> : error ? (
        <p role="alert">{error} <button className="text-btn" onClick={refresh}>再試行</button></p>
      ) : <>
        {!stats && <p>金額または数量が不明な購入があるため、累計を表示できません。</p>}
        {!recent.length && <p className="dash-note">購入履歴はまだありません。</p>}
        {recent.map(it => (
          <div className="dash-purchase" key={it.id}>
            <div className="dash-row">
              <time dateTime={it.at}>{fmtHistDate(it.at)}</time>
              <span className={it.status === 'ok' ? 'tl-ok-badge' : 'tl-fail-badge'}>
                {it.status === 'ok' ? '成功' : it.status === 'pending' ? '要確認' : '失敗'}
              </span>
            </div>
            {it.bonusAmount > 0 && <div className="dash-note">ボーナス設定分 {fmtYen(it.bonusAmount)}</div>}
            {it.status === 'ok'
              ? <strong>{it.amount != null ? fmtYen(it.amount) : '—'}　{it.btc != null ? fmtBtc(it.btc) : '—'} BTC</strong>
              : <p className="dash-note">{it.reason || '詳細は履歴をご確認ください'}</p>}
          </div>
        ))}
      </>}
    </section>
  );
}

function Plan({ settings, balance, edit, onSaved, busy, setBusy, now }) {
  const { paused, amount, frequency, scheduleDay, scheduleTime, hasSchedule, apiConfigured } = settings;
  const [error, setError] = useState('');
  const power = balance.data?.buyingPower;
  const scheduled = hasSchedule && (apiConfigured || settings.live === false);
  const next = nextPurchase(settings, now);
  const action = paused ? '再開' : '一時停止';
  const toggle = async () => {
    const message = paused
      ? '保存済みの設定で積立を再開しますか？\n' + fmtYen(amount) + ' ／ ' + fmtSchedule(frequency, scheduleDay) + ' ' + fmtTime(scheduleTime) + ' JST\n毎年のボーナス追加分　' + describeBonuses(settings.bonusDays)
      : '積立を一時停止しますか？ すでに処理中の注文は取り消されません。';
    if (busy || !window.confirm(message)) return;
    setBusy('pause');
    setError('');
    try {
      const res = await authFetch(API_URL, { method: 'POST', body: JSON.stringify({ paused: !paused, revision: settings.revision }) });
      const data = await res.json();
      if (!res.ok || data.paused !== !paused) throw new Error(data.message || '状態を確認できませんでした');
      onSaved({ ...settings, paused: data.paused, revision: data.revision });
    } catch (e) {
      setError(e.message + '。再読み込みして積立状態をご確認ください。');
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <section className="dash-plan">
        <div role="status">{paused ? '積立は一時停止中です' : scheduled ? '次回の積立予定' : '積立の準備'}</div>
        {hasSchedule && <div className="dash-amount">{fmtYen(scheduled && !paused ? next.total : amount)} <small>分のBTC</small></div>}
        {scheduled && !paused && <strong>{next.label} JST</strong>}
        {scheduled && !paused && next.extra > 0 && (
          <div>{next.regularAmount > 0 && '通常 ' + fmtYen(next.regularAmount) + ' ＋ '}ボーナス {fmtYen(next.extra)}</div>
        )}
        {hasSchedule && <div>通常　{fmtSchedule(frequency, scheduleDay)} {fmtTime(scheduleTime)}（日本時間）</div>}
        {scheduled && !paused && next.nextBonus && !next.extra && (
          <div className="dash-bonus">次のボーナス追加分<br />{next.nextBonus}</div>
        )}
        {!hasSchedule && <p>金額とスケジュールを設定してください。</p>}
        {settings.live === false && <p>試算結果は右上のメニューに記録します。注文は送信しません。</p>}
        {!apiConfigured && settings.live !== false && <p>自動購入にはAPIキーの設定が必要です。</p>}
        <div className="dash-actions">
          <button className="btn btn--primary" onClick={edit}>積立設定を{hasSchedule ? '変更' : '作成'}</button>
          {hasSchedule && <button className="btn" disabled={!!busy || (paused && !scheduled)} onClick={toggle}>
            {busy === 'pause' ? '保存中…' : '積立を' + action}
          </button>}
        </div>
      </section>
      {error && <p role="alert" className="dash-alert">{error}</p>}
      {!paused && scheduled && power != null && power < next.total && (
        <p className="dash-alert" role="alert">次回の積立に必要な買付余力が {fmtYen(Math.ceil(next.total - power))} 不足しています。</p>
      )}
    </>
  );
}

export function HomePage({ active, savedSettings, onNavigate, onSaved }) {
  const [tab, setTab] = useState('home');
  const [busy, setBusy] = useState('');
  const headingRef = useRef(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const { history, balance, refresh } = usePortfolio(savedSettings);
  useEffect(() => {
    if (active) headingRef.current?.focus();
  }, [tab, active]);

  return (
    <div className="app">
      <header className="top-bar">
        <div className="top-bar__inner">
          <div className="brand">
            <span className="brand__mark" aria-hidden>₿</span>
            <span className="brand__name">ツミビット</span>
            {typeof savedSettings.live === 'boolean' && <span className={savedSettings.live ? 'mode-tag live' : 'mode-tag'}>
              {savedSettings.live ? '本番' : '試算'}
            </span>}
          </div>
          <button
            type="button"
            className="avatar-btn"
            aria-label="アカウントメニュー"
            disabled={!!busy} onClick={() => onNavigate('menu')}
          >
            <span className="avatar-btn__initial">T</span>
            <span className="avatar-btn__caret" aria-hidden>⌄</span>
          </button>
        </div>
        <nav className="home-tabs" aria-label="画面切替">
          {Object.entries({ home: 'ホーム', settings: '積立設定', history: '履歴' }).map(([key, label]) => (
            <button key={key} className="home-tab" data-active={tab === key} aria-pressed={tab === key}
              onClick={() => setTab(key)}>{label}</button>
          ))}
        </nav>
      </header>

      {tab === 'home' && (
        <main className="dashboard">
          <div className="dash-row">
            <h1 tabIndex={-1} ref={headingRef}>積立の状況</h1>
            <button className="text-btn" disabled={history.loading || balance.loading} onClick={refresh}>↻ 残高・履歴を更新</button>
          </div>
          <Plan now={now} settings={savedSettings} balance={balance} edit={() => setTab('settings')}
            onSaved={onSaved} busy={busy} setBusy={setBusy} />
          <div className="dash-grid">
            <BalanceCard balance={balance} apiConfigured={savedSettings.apiConfigured} local={typeof savedSettings.live === "boolean"}
              refresh={refresh} onSetup={() => onNavigate('api')} />
            <Recent history={history} refresh={refresh} showHistory={() => setTab('history')} />
          </div>
          {history.stats && <Performance stats={history.stats} />}
        </main>
      )}
      <div hidden={tab !== 'settings'}>
        <SettingsPage now={now} savedSettings={savedSettings} headingRef={tab === 'settings' ? headingRef : null}
          busy={busy} setBusy={setBusy}
          onSaved={onSaved} onNavigate={onNavigate} />
      </div>
      {tab === 'history' && <HistoryPage headingRef={headingRef} history={history} refresh={refresh} />}
    </div>
  );
}
