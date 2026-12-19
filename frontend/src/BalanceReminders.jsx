import { useState } from 'react';
import { API_URL, authFetch } from './api';
import './BalanceReminders.css';

const choices = [3, 1];
const sameDays = (a, b) => Array.isArray(b) && a.length === b.length && a.every(day => b.includes(day));

export function BalanceReminders({ savedSettings, onSaved, busy, setBusy }) {
  const saved = savedSettings.balanceReminderDays;
  const [days, setDays] = useState(saved);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const changed = !sameDays(days, saved);
  const saving = busy === 'reminders';

  function update(next) {
    setDays(next);
    setMessage('');
    setError('');
  }

  async function save() {
    if (busy || !changed) return;
    setBusy('reminders');
    setError('');
    try {
      const res = await authFetch(API_URL, {
        method: 'POST',
        body: JSON.stringify({ balanceReminderDays: days, revision: savedSettings.revision }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.message || '通知設定を保存できませんでした。');
      if (!sameDays(days, result.balanceReminderDays) || !result.revision) {
        throw new Error('通知設定の保存を確認できません。再読み込みしてください。');
      }
      onSaved({ ...savedSettings, balanceReminderDays: days, revision: result.revision });
      setMessage('通知設定を保存しました');
    } catch (e) {
      setError(e.message || '通知設定を保存できませんでした。');
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="field-card reminders" data-changed={changed} aria-labelledby="reminders-title">
      <header className="field-card__head">
        <h2 id="reminders-title">買付余力の不足通知</h2>
        <span className="reminders-channel">{savedSettings.live === false ? '試算中・通知なし' : savedSettings.discord === false ? 'アプリ内' : 'Discord'}</span>
      </header>
      <p>{typeof savedSettings.live === 'boolean' ? '朝9時' : '朝9時5分'}ごろ（日本時間）に、ボーナス分を含む積立予定額に現物買付余力が足りない場合だけお知らせします。</p>
      <div className="reminders-days" role="group" aria-label="積立日までの通知タイミング">
        {choices.map(day => (
          <label key={day} data-selected={days.includes(day)}>
            <input type="checkbox" disabled={!!busy} checked={days.includes(day)}
              onChange={e => update(choices.filter(d => d === day ? e.target.checked : days.includes(d)))} />
            {day === 3 ? '3日前' : '前日'}
          </label>
        ))}
      </div>
      <p>{days.length ? '積立の一時停止中は通知しません。' : changed ? '保存すると不足通知がオフになります。' : '不足通知はオフです。'}購入結果の通知は変わりません。</p>
      {changed && <div className="reminders-actions">
        <button type="button" className="btn btn--ghost" onClick={() => update(saved)} disabled={!!busy}>元に戻す</button>
        <button type="button" className="btn btn--primary" onClick={save} disabled={!!busy}>
          {saving ? '保存中…' : '通知設定を保存'}
        </button>
      </div>}
      {message && <div className="success-message" role="status">{message}</div>}
      {error && <div className="error-message" role="alert">{error}</div>}
    </section>
  );
}
