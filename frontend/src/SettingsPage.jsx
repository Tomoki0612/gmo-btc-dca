import { BonusDays } from './BonusDays';
import { BalanceReminders } from './BalanceReminders';
import { useState } from 'react';
import { API_URL, authFetch } from './api';
import { FREQ_LABEL, WEEKDAYS, fmtYen, fmtSchedule, fmtTime, nextPurchase, bonusError, describeBonuses } from './schedule';

function FieldCard({ label, icon, changed, currentDisplay, children, footer, onClick, linkLike, rightAdornment }) {
  return (
    <section
      className={`field-card ${linkLike ? 'field-card--link' : ''}`}
      data-changed={changed ? 'true' : 'false'}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(); } : undefined}
    >
      <header className="field-card__head">
        <div className="field-card__label">
          <span className="field-card__icon" aria-hidden>{icon}</span>
          <span>{label}</span>
        </div>
        {changed && <span className="badge badge--changed">変更</span>}
        {rightAdornment}
      </header>
      <div className="field-card__current" aria-live="polite">{currentDisplay}</div>
      {children && <div className="field-card__body">{children}</div>}
      {footer && <div className="field-card__footer">{footer}</div>}
    </section>
  );
}

function DiffValue({ before, after, changed, big }) {
  return (
    <div className={`diff ${big ? 'diff--big' : ''}`} data-changed={changed}>
      {changed && <span className="diff__before">{before}</span>}
      {changed && <span className="diff__arrow" aria-hidden>→</span>}
      <span className="diff__after">{after}</span>
    </div>
  );
}

const AMOUNT_MIN = 1000;
const AMOUNT_MAX = 500000;
const toSlider = (v) => Math.log(v / AMOUNT_MIN) / Math.log(AMOUNT_MAX / AMOUNT_MIN);
const fromSlider = (t) => {
  const raw = AMOUNT_MIN * Math.pow(AMOUNT_MAX / AMOUNT_MIN, t);
  return Math.round(raw / 1000) * 1000;
};

function AmountField({ value, saved, onChange }) {
  const changed = value !== saved;
  const preset = [3000, 5000, 10000, 30000, 50000, 100000];
  const clamped = Math.max(AMOUNT_MIN, Math.min(AMOUNT_MAX, value || AMOUNT_MIN));

  return (
    <FieldCard
      label="積立金額"
      icon="¥"
      changed={changed}
      currentDisplay={
        <DiffValue big changed={changed} before={fmtYen(saved ?? 0)} after={fmtYen(value ?? 0)} />
      }
      footer={
        <div className="field-card__hint">
          <span>1回あたり ¥1,000 〜 ¥500,000 / 最低 ¥3,000 推奨</span>
        </div>
      }
    >
      <div className="amount-input-row">
        <div className="numeric-input">
          <button
            type="button"
            className="numeric-input__btn"
            aria-label="減らす"
            onClick={() => onChange(Math.max(AMOUNT_MIN, Math.round(((value || 0) - 1000) / 1000) * 1000))}
          >−</button>
          <div className="numeric-input__display">
            <span className="numeric-input__currency">¥</span>
            <input
              type="text"
              inputMode="numeric"
              value={(value || 0).toLocaleString('ja-JP')}
              onChange={(e) => {
                const n = parseInt(e.target.value.replace(/[^0-9]/g, ''), 10);
                if (!isNaN(n)) onChange(Math.min(AMOUNT_MAX, Math.max(0, n)));
                else if (e.target.value === '') onChange(0);
              }}
              aria-label="積立金額"
            />
          </div>
          <button
            type="button"
            className="numeric-input__btn"
            aria-label="増やす"
            onClick={() => onChange(Math.min(AMOUNT_MAX, Math.round(((value || 0) + 1000) / 1000) * 1000))}
          >+</button>
        </div>
      </div>

      <div className="slider-wrap">
        <input
          type="range"
          min="0"
          max="1"
          step="0.001"
          value={toSlider(clamped)}
          onChange={(e) => onChange(fromSlider(parseFloat(e.target.value)))}
          style={{ '--t': `${toSlider(clamped) * 100}%` }}
          aria-label="金額スライダー"
        />
        <div className="slider-ticks" aria-hidden>
          <span>¥1千</span><span>¥1万</span><span>¥10万</span><span>¥50万</span>
        </div>
      </div>

      <div className="preset-row">
        {preset.map((p) => (
          <button
            key={p}
            type="button"
            className="chip"
            data-active={value === p}
            onClick={() => onChange(p)}
          >
            {p >= 10000 ? `${p / 10000}万` : `${p / 1000}千`}
          </button>
        ))}
      </div>
    </FieldCard>
  );
}

function ScheduleField({ frequency, day, savedFrequency, savedDay, onChangeFreq, onChangeDay }) {
  const freqChanged = frequency !== savedFrequency;
  const dayChanged = frequency === savedFrequency && frequency !== 'daily' && day !== savedDay;
  const changed = freqChanged || dayChanged;
  const beforeText = fmtSchedule(savedFrequency, savedDay);
  const afterText = fmtSchedule(frequency, day);

  return (
    <FieldCard
      label="積立スケジュール"
      icon="◷"
      changed={changed}
      currentDisplay={<DiffValue big changed={changed} before={beforeText} after={afterText} />}
    >
      <div className="segmented" role="tablist" aria-label="積立頻度">
        {['daily', 'weekly', 'monthly'].map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={frequency === f}
            className="segmented__item"
            data-active={frequency === f}
            onClick={() => onChangeFreq(f)}
          >
            {FREQ_LABEL[f]}
          </button>
        ))}
      </div>

      {frequency === 'weekly' && (
        <div className="sub-section">
          <div className="sub-label">曜日</div>
          <div className="weekday-row">
            {WEEKDAYS.map((w, idx) => {
              const v = idx + 1;
              return (
                <button
                  key={v}
                  type="button"
                  className="pill"
                  data-active={day === v}
                  onClick={() => onChangeDay(v)}
                  aria-pressed={day === v}
                >
                  {w}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {frequency === 'monthly' && (
        <div className="sub-section">
          <div className="sub-label">日付（月末ズレ回避のため1〜28日）</div>
          <div className="date-grid">
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <button
                key={d}
                type="button"
                className="date-cell"
                data-active={day === d}
                onClick={() => onChangeDay(d)}
                aria-pressed={day === d}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      )}

      {frequency === 'daily' && (
        <div className="sub-section sub-section--hint">
          毎日、指定した時刻に実行されます。
        </div>
      )}
    </FieldCard>
  );
}

function TimeField({ value, saved, onChange }) {
  const changed = value !== saved;
  const cur = value ?? 0;
  return (
    <FieldCard
      label="積立時間"
      icon="✦"
      changed={changed}
      currentDisplay={
        <DiffValue big changed={changed} before={fmtTime(saved)} after={fmtTime(value)} />
      }
      footer={<div className="field-card__hint"><span>日本時間 (JST) </span></div>}
    >
      <div className="time-edit">
        <div className="time-edit__editor">
          <button type="button" className="time-step" aria-label="1時間戻す" onClick={() => onChange((cur - 1 + 24) % 24)}>−</button>
          <div className="time-edit__display">
            <span className="time-edit__value mono">{String(cur).padStart(2, '0')}</span>
            <span className="time-edit__sep">:</span>
            <span className="time-edit__value mono">00</span>
          </div>
          <button type="button" className="time-step" aria-label="1時間進める" onClick={() => onChange((cur + 1) % 24)}>+</button>
        </div>
        <div className="time-presets">
          {[
            { h: 7, label: '朝' },
            { h: 12, label: '昼' },
            { h: 18, label: '夕方' },
            { h: 21, label: '夜' },
          ].map((p) => (
            <button
              key={p.h}
              type="button"
              className="time-preset"
              data-active={cur === p.h}
              onClick={() => onChange(p.h)}
            >
              <span className="time-preset__label">{p.label}</span>
              <span className="time-preset__hour mono">{p.h}:00</span>
            </button>
          ))}
        </div>
      </div>
    </FieldCard>
  );
}

function sameBonuses(rows, other) {
  return Array.isArray(other) && rows.length === other.length &&
    rows.every((row, i) => row.date === other[i]?.date && row.amount === other[i]?.amount);
}

export function SettingsPage({ savedSettings, onNavigate, onSaved, headingRef, busy, setBusy, now }) {
  const hasSaved = savedSettings.hasSchedule;
  const savedAmount = savedSettings?.amount ?? 0;
  const savedFrequency = savedSettings?.frequency || 'monthly';
  const savedDay = savedSettings?.scheduleDay ?? 1;
  const savedTime = savedSettings?.scheduleTime ?? 0;

  const savedBonuses = savedSettings.bonusDays;
  const [bonusDays, setBonusDays] = useState(savedBonuses);
  const [amount, setAmount] = useState(savedAmount);
  const [frequency, setFrequency] = useState(savedFrequency);
  const [scheduleDay, setScheduleDay] = useState(savedDay);
  const [scheduleTime, setScheduleTime] = useState(savedTime);
  const [toast, setToast] = useState(null);
  const [error, setError] = useState('');
  const saving = busy === 'settings';

  const handleFreqChange = (f) => {
    setFrequency(f);
    if (f === 'weekly') setScheduleDay(savedFrequency === 'weekly' ? savedDay : 1);
    else if (f === 'monthly') setScheduleDay(savedFrequency === 'monthly' ? savedDay : 1);
  };

  const changes = [];
  if (amount !== savedAmount) {
    changes.push({ k: 'amount', label: '積立金額', before: fmtYen(savedAmount), after: fmtYen(amount) });
  }
  if (frequency !== savedFrequency || (frequency !== 'daily' && scheduleDay !== savedDay)) {
    changes.push({
      k: 'schedule',
      label: 'スケジュール',
      before: fmtSchedule(savedFrequency, savedDay),
      after: fmtSchedule(frequency, scheduleDay),
    });
  }
  if (scheduleTime !== savedTime) {
    changes.push({ k: 'time', label: '積立時間', before: fmtTime(savedTime), after: fmtTime(scheduleTime) });
  }
  const sorted = [...bonusDays].sort((a, b) => a.date.localeCompare(b.date));
  const bonusChanged = !sameBonuses(sorted, savedBonuses);
  const problem = bonusError(bonusDays, amount, frequency, scheduleDay);
  const next = problem ? null : nextPurchase({ amount, frequency, scheduleDay, scheduleTime, bonusDays }, now);
  if (bonusChanged) {
    changes.push({ k: 'bonusDays', label: 'ボーナス日', before: fmtYen(savedBonuses.reduce((sum, b) => sum + b.amount, 0)),
      after: fmtYen(sorted.reduce((sum, b) => sum + b.amount, 0)) });
  }
  const hasChanges = changes.length > 0 || !hasSaved;
  const amountValid = amount >= AMOUNT_MIN && amount <= AMOUNT_MAX;
  const canSave = hasChanges && amountValid && !problem && !busy;

  const discard = () => {
    setBonusDays(savedBonuses);
    setAmount(savedAmount);
    setFrequency(savedFrequency);
    setScheduleDay(savedDay);
    setScheduleTime(savedTime);
    setError('');
  };

  const save = async () => {
    if (!canSave) return;
    if (bonusChanged && !window.confirm(
      '毎年のボーナス設定を保存しますか？\n変更前　' + describeBonuses(savedBonuses)
      + '\n変更後　' + describeBonuses(sorted)
      + '\n通常日と重なる場合は合算して1回購入します。'
    )) return;
    setBusy('settings');
    setError('');
    try {
      const body = {
        revision: savedSettings.revision,
        amount: Number(amount),
        bonusDays: sorted,
        frequency,
        scheduleDay: frequency === 'daily' ? null : Number(scheduleDay),
        scheduleTime: Number(scheduleTime),
      };
      const res = await authFetch(API_URL, { method: 'POST', body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.message || 'API通信エラー');
      if (bonusChanged && !sameBonuses(sorted, result.bonusDays)) {
        throw new Error('ボーナス設定の保存を確認できません。再読み込みしてください。');
      }
      onSaved({ ...savedSettings, ...body, hasSchedule: true, revision: result.revision,
        paused: result.paused ?? savedSettings.paused });
      setToast('積立設定を保存しました');
      setTimeout(() => setToast(null), 2600);
    } catch (e) {
      setError(e.message || '保存に失敗しました');
    } finally {
      setBusy('');
    }
  };

  const local = typeof savedSettings.live === "boolean";
  const apiConfigured = !!savedSettings?.apiConfigured;

  return (
    <>
      <section className="hero-preview">
        <div className="hero-preview__label">{savedSettings.paused ? '一時停止中・保存しても再開しません' : hasChanges ? '保存後の積立予定（未保存）' : '次回の積立'} ・ JST</div>
        <h1 ref={headingRef} tabIndex={-1} className="hero-preview__value">
          {savedSettings.paused ? '一時停止中' : (next?.label ?? '入力内容を確認')}
        </h1>
        <div className="hero-preview__meta">
          <span>BTC</span>
          <span className="dot-sep">•</span>
          <span>{next ? fmtYen(savedSettings.paused ? amount : next.total) : '—'}</span>
          {!savedSettings.paused && next?.extra > 0 && <span>（ボーナス分 {fmtYen(next.extra)}）</span>}
          <span className="dot-sep">•</span>
          <span>通常　{fmtSchedule(frequency, scheduleDay)} {fmtTime(scheduleTime)}</span>
        </div>
      </section>

      <main className="settings-grid" inert={saving}>
        <div>
          <AmountField value={amount} saved={savedAmount} onChange={setAmount} />
          {!amountValid && <p role="alert" className="error-message">1,000〜500,000円で入力してください。</p>}
        </div>
        <ScheduleField
          frequency={frequency}
          day={scheduleDay}
          savedFrequency={savedFrequency}
          savedDay={savedDay}
          onChangeFreq={handleFreqChange}
          onChangeDay={setScheduleDay}
        />
        <TimeField value={scheduleTime} saved={savedTime} onChange={setScheduleTime} />

        <BonusDays rows={bonusDays} onChange={setBonusDays} changed={bonusChanged}
          error={problem} next={next?.nextBonus} paused={savedSettings.paused} />

        <BalanceReminders savedSettings={savedSettings} onSaved={onSaved} busy={busy} setBusy={setBusy} />

        <FieldCard
          label="GMOコイン API"
          icon="⚙"
          linkLike
          onClick={() => onNavigate('api')}
          rightAdornment={<span className="chev" aria-hidden>›</span>}
          currentDisplay={
            <div className="api-status">
              <span className={`api-dot ${apiConfigured ? 'api-dot--ok' : ''}`} />
              {apiConfigured ? (local ? '設定あり' : '接続済み') : '未設定'}
            </div>
          }
        >
          <div className="kv-row">
            <span>APIキー</span>
            <span className="kv-row__val">{apiConfigured ? (local ? 'サーバーで管理' : 'SecureStringに保存済み') : '未設定'}</span>
          </div>
          <div className="kv-row">
            <span>APIシークレット</span>
            <span className="kv-row__val">{apiConfigured ? (local ? 'サーバーで管理' : 'SecureStringに保存済み') : '未設定'}</span>
          </div>
        </FieldCard>
      </main>

      <div className="spacer-bottom" />

      <div className={`save-bar ${hasChanges ? 'save-bar--visible' : ''}`} role="region" aria-label="変更の保存">
        <div className="save-bar__inner">
          {error && <p className="error-message" role="alert">{error}</p>}
          <div className="save-bar__summary">
            <div className="save-bar__count">
              <span className="save-bar__num">{hasSaved ? changes.length : '新規'}</span>
              <span className="save-bar__countLabel">{hasSaved ? '件の変更' : '設定'}</span>
            </div>
            <ul className="save-bar__list">
              {changes.map((c) => (
                <li key={c.k}>
                  <span className="save-bar__listLabel">{c.label}</span>
                  <span className="save-bar__before">{c.before}</span>
                  <span className="save-bar__arrow" aria-hidden>→</span>
                  <span className="save-bar__after">{c.after}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="save-bar__actions">
            <button type="button" className="btn btn--ghost" onClick={discard} disabled={saving || !changes.length}>破棄</button>
            <button type="button" className="btn btn--primary" onClick={save} disabled={!canSave}>
              {saving ? '保存中…' : '保存する'}
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div className="toast" role="status">
          <span className="toast__check" aria-hidden>✓</span>
          {toast}
        </div>
      )}
    </>
  );
}
