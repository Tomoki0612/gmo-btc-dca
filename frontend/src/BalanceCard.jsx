import { fmtBtc, fmtYen, fmtTimeShort } from './schedule';

export function BalanceCard({ balance, apiConfigured, refresh, onSetup, local }) {
  const { data, error, loading } = balance;
  if (!apiConfigured) {
    return (
      <section className="field-card balance-card">
        <header className="field-card__head">
          <div className="field-card__label">
            <span className="field-card__icon" aria-hidden>$</span>
            <span>取引所残高</span>
          </div>
        </header>
        <div className="field-card__current">
          <div className="api-status">
            <span className="api-dot" />
            APIキー未設定
          </div>
        </div>
        <div className="field-card__footer">
          <div className="field-card__hint"><button type="button" className="text-btn" onClick={onSetup}>{local ? "設定方法を確認" : "APIキーを設定する"} →</button></div>
        </div>
      </section>
    );
  }

  const btcInJpy = data?.btcJpyRate > 0 ? Math.round(data.btc * data.btcJpyRate) : null;
  const total = btcInJpy == null ? null : Math.round(data.jpy + btcInJpy);

  return (
    <section className="field-card balance-card">
      <header className="field-card__head">
        <div className="field-card__label">
          <span className="field-card__icon" aria-hidden>$</span>
          <span>取引所残高</span>
        </div>
        <button type="button" className="refresh-btn" onClick={refresh} aria-label="残高を更新" data-loading={loading} disabled={loading}>
          <span aria-hidden>↻</span>
          <span className="refresh-btn__txt">{data?.updatedAt ? fmtTimeShort(data.updatedAt) + ' JST' : '更新'}</span>
        </button>
      </header>

      <div className="balance-total">
        <span className="balance-total__label">評価額合計</span>
        <span className="balance-total__value">{total != null ? fmtYen(total) : '—'}</span>
      </div>

      {data && <p className="dash-note">現物買付余力　{data.buyingPower == null ? '取得できません' : fmtYen(data.buyingPower)}</p>}
      <div className="balance-rows">
        <div className="balance-row">
          <div className="balance-row__left">
            <span className="asset-mark asset-mark--jpy" aria-hidden>¥</span>
            <div>
              <div className="balance-row__ticker">JPY</div>
              <div className="balance-row__name">日本円</div>
            </div>
          </div>
          <div className="balance-row__right">
            <div className="balance-row__amount mono">
              {data ? Math.floor(data.jpy).toLocaleString('ja-JP') : '—'}
              {data && <span className="balance-row__unit">円</span>}
            </div>
            <div className="balance-row__sub" style={{ visibility: 'hidden' }}>—</div>
          </div>
        </div>

        <div className="balance-row">
          <div className="balance-row__left">
            <span className="asset-mark asset-mark--btc" aria-hidden>₿</span>
            <div>
              <div className="balance-row__ticker">BTC</div>
              <div className="balance-row__name">ビットコイン</div>
            </div>
          </div>
          <div className="balance-row__right">
            <div className="balance-row__amount mono">
              {data ? fmtBtc(data.btc) : '—'}
              {data && <span className="balance-row__unit">BTC</span>}
            </div>
            <div className="balance-row__sub">{btcInJpy != null ? `${btcInJpy.toLocaleString('ja-JP')}円` : '—'}</div>
          </div>
        </div>
      </div>

      <div className="field-card__footer">
        <div className="field-card__hint">
          {data?.btcJpyRate > 0 ? (
            <>1 BTC = <span className="mono">{fmtYen(data.btcJpyRate)}</span> ・ GMOコイン</>
          ) : (
            <>GMOコイン{data && ' ・ BTC価格を取得できません'}</>
          )}
          {error && <span className="balance-error"> ・ {error}</span>}
        </div>
      </div>
    </section>
  );
}
