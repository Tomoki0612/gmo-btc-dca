import { useState } from 'react';
import { fmtYen, fmtBtc, fmtHistDate, fmtDateShort, fmtTimeShort, ymKey } from './schedule';

const FIELD_LABEL = {
  balanceReminderDays: '買付余力の不足通知', bonusDays: 'ボーナス日', paused: '積立状態',
  time: '積立時間', amount: '積立金額', schedule: 'スケジュール', api: 'API設定',
};

function HistoryItem({ item }) {
  const { day, wd } = fmtDateShort(item.at);
  const time = fmtTimeShort(item.at);

  if (item.type === 'purchase') {
    const ok = item.status === 'ok';
    const pending = item.status === 'pending';
    return (
      <article className={`tl-row tl-row--purchase ${ok ? '' : 'tl-row--failed'}`}>
        <div className="tl-date" aria-label={fmtHistDate(item.at)}>
          <span className="tl-date__day mono">{day}</span>
          <span className="tl-date__wd">{wd}</span>
        </div>
        <div className="tl-rail" aria-hidden>
          <span className="tl-rail__dot"></span>
        </div>
        <div className="tl-body">
          {item.bonusAmount > 0 && <div className="tl-meta">ボーナス設定分 {fmtYen(item.bonusAmount)}</div>}
          {ok ? (
            <>
              <div className="tl-line">
                <span className="tl-ok-badge">成功</span>
                <span className="tl-amount mono">{item.amount == null ? '—' : '¥' + Number(item.amount).toLocaleString('ja-JP')}</span>
                <span className="tl-arrow" aria-hidden>→</span>
                <span className="tl-btc mono">{item.btc == null ? '—' : fmtBtc(item.btc)}<em>BTC</em></span>
              </div>
              <div className="tl-meta">
                <span className="tl-meta__time mono">{time}</span>
                {item.rate && (
                  <>
                    <span className="tl-meta__sep">·</span>
                    <span className="tl-meta__rate">1BTC = <span className="mono">¥{Math.round(item.rate).toLocaleString('ja-JP')}</span></span>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="tl-line">
                <span className="tl-fail-badge">{pending ? '要確認' : '失敗'}</span>
                <span className="tl-fail-reason">{item.reason || 'エラー'}</span>
              </div>
              <div className="tl-meta">
                <span className="tl-meta__time mono">{time}</span>
                {item.amount != null && (
                  <>
                    <span className="tl-meta__sep">·</span>
                    <span>¥{Number(item.amount).toLocaleString('ja-JP')} 予定</span>
                  </>
                )}
                {item.orderId && (
                  <><span className="tl-meta__sep">·</span><span>注文ID {item.orderId}</span></>
                )}
              </div>
            </>
          )}
        </div>
      </article>
    );
  }

  const changes = item.changes || [{ field: item.field, before: item.before, after: item.after }];

  return (
    <article className="tl-row tl-row--change">
      <div className="tl-date" aria-label={fmtHistDate(item.at)}>
        <span className="tl-date__day mono">{day}</span>
        <span className="tl-date__wd">{wd}</span>
      </div>
      <div className="tl-rail" aria-hidden>
        <span className="tl-rail__dot tl-rail__dot--change"></span>
      </div>
      <div className="tl-body">
        <div className="tl-line tl-line--change">
          <span className="tl-change-badge">設定変更</span>
          <span className="tl-change-summary">{changes.length}項目を変更</span>
        </div>
        <div className="tl-meta">
          <span className="tl-meta__time mono">{time}</span>
        </div>
        <ul className="tl-change-list">
          {changes.map((c, i) => (
            <li key={i} className="tl-change-list__item">
              <span className="tl-change-field">{FIELD_LABEL[c.field] || c.field}</span>
              <span className="tl-change-diff">
                <span className="tl-change-before">{c.before}</span>
                <span className="tl-arrow" aria-hidden>→</span>
                <span className="tl-change-after">{c.after}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

export function HistoryPage({ headingRef, history, refresh }) {
  const { items, loading, error, stats } = history;
  const [filter, setFilter] = useState('all');
  const counts = {
    all: items.length,
    purchase: items.filter((i) => i.type === 'purchase').length,
    change: items.filter((i) => i.type === 'change').length,
  };

  const filtered = items.filter((it) => (filter === 'all' ? true : it.type === filter));

  const groups = [];
  for (const it of filtered) {
    const k = ymKey(it.at);
    let g = groups.find((x) => x.key === k);
    if (!g) { g = { key: k, items: [] }; groups.push(g); }
    g.items.push(it);
  }

  return (
    <main className="hist-main">
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">履歴</h1>

      <div className="dash-row">
        <strong>積立履歴（JST）</strong>
        <button className="text-btn" disabled={loading} onClick={refresh}>履歴を更新</button>
      </div>
      {!loading && !error && !stats && <p>金額または数量が不明な購入があるため、累計を表示できません。</p>}
      {stats && <section className="hist-stats">
        <div className="hist-stats__primary">
          <span className="hist-stats__label">累計</span>
          <span className="hist-stats__btc">
            <span className="mono">{fmtBtc(stats.totalBtc)}</span>
            <em>BTC</em>
          </span>
        </div>
        <div className="hist-stats__divider" aria-hidden></div>
        <div className="hist-stats__secondary">
          <div className="hist-stats__kv">
            <span className="hist-stats__l">投入額</span>
            <span className="hist-stats__r mono">¥{stats.totalJpy.toLocaleString('ja-JP')}</span>
          </div>
          <div className="hist-stats__kv">
            <span className="hist-stats__l">実行</span>
            <span className="hist-stats__r mono">{stats.count}<em>回</em></span>
          </div>
        </div>
      </section>}

      <div className="hist-filter" role="tablist" aria-label="履歴フィルタ">
        {[
          { k: 'all', label: 'すべて' },
          { k: 'purchase', label: '積立' },
          { k: 'change', label: '設定変更' },
        ].map((f) => (
          <button
            key={f.k}
            type="button"
            role="tab"
            aria-selected={filter === f.k}
            className="hist-filter__item"
            data-active={filter === f.k}
            onClick={() => setFilter(f.k)}
          >
            <span>{f.label}</span>
            <span className="hist-filter__count">{counts[f.k]}</span>
          </button>
        ))}
      </div>

      {loading && <div className="hist-empty">読み込み中…</div>}
      {!loading && error && <div className="hist-empty">{error}</div>}
      {!loading && !error && groups.length === 0 && (
        <div className="hist-empty">該当する履歴がありません</div>
      )}

      {groups.map((g) => (
        <section key={g.key} className="hist-month">
          <h2 className="hist-month__title">{g.key}</h2>
          <div className="hist-timeline">
            {g.items.map((it) => (
              <HistoryItem key={it.id} item={it} />
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
