import './BonusDays.css';

const pad = n => String(n).padStart(2, '0');

export function BonusDays({ rows, onChange, changed, error, next, paused }) {
  const edit = (i, patch) => onChange(rows.map((row, index) => index === i ? { ...row, ...patch } : row));
  return (
    <section className="field-card bonus-days" data-changed={changed} aria-label="ボーナス日の追加積立">
      <header className="field-card__head">
        <strong>ボーナス日の追加積立</strong>
        {changed && <span className="badge badge--changed">変更</span>}
      </header>
      <p className="dash-note">毎年、指定した日の積立時刻に追加分を購入します。通常の積立日と重なれば合算して1回購入します。</p>
      {rows.map(({ date, amount }, i) => {
        const [month, day] = date.split('-');
        const lastDay = month ? new Date(Date.UTC(2000, Number(month), 0)).getUTCDate() : 31;
        return (
          <div className="bonus-row" key={i} role="group" aria-label={'ボーナス日 ' + (i + 1)}>
            <label>月
              <select value={month} onChange={e => {
                const m = e.target.value;
                const max = new Date(Date.UTC(2000, Number(m), 0)).getUTCDate();
                edit(i, { date: m + '-' + (Number(day) > max ? '' : day) });
              }}>
                <option value="" disabled>月</option>
                {Array.from({ length: 12 }, (_, j) => <option key={j} value={pad(j + 1)}>{j + 1}</option>)}
              </select>
            </label>
            <label>日
              <select value={day} onChange={e => edit(i, { date: month + '-' + e.target.value })}>
                <option value="" disabled>日</option>
                {Array.from({ length: lastDay }, (_, j) => <option key={j} value={pad(j + 1)}>{j + 1}</option>)}
              </select>
            </label>
            <label>追加金額（円）
              <input type="number" inputMode="numeric" min="1000" max="500000"
                value={amount || ''} placeholder="金額" onChange={e => edit(i, { amount: Number(e.target.value) })} />
            </label>
            <button type="button" className="text-btn" aria-label={'ボーナス日 ' + (i + 1) + ' を削除'}
              onClick={() => onChange(rows.filter((_, j) => i !== j))}>削除</button>
          </div>
        );
      })}
      {rows.length > 0 && <p className="dash-note">追加は1,000円から。通常分との合計は1回50万円までです。</p>}
      {rows.some(row => row.date === '02-29') && <p className="dash-note">2月29日の追加分はうるう年だけ購入します。</p>}
      <button type="button" className="btn btn--ghost btn--block"
        onClick={() => onChange([...rows, { date: '-', amount: 0 }])}>＋ ボーナス日を追加</button>
      {error && <p role="alert" className="error-message">{error}</p>}
      {next && !paused && <p className="dash-note">次の追加予定（JST）　{next}</p>}
    </section>
  );
}
