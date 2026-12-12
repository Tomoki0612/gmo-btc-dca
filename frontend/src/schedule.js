const FREQ_LABEL = { daily: '毎日', weekly: '毎週', monthly: '毎月' };
const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

const fmtBtc = (n) => Number(n).toLocaleString('ja-JP', { minimumFractionDigits: 5, maximumFractionDigits: 8 });
const fmtYen = (n) => `¥${Number(n).toLocaleString('ja-JP')}`;
const fmtSchedule = (freq, day) => {
  if (freq === 'daily') return '毎日';
  if (freq === 'weekly') return day ? `毎週 ${WEEKDAYS[day - 1]}曜日` : '毎週';
  if (freq === 'monthly') return day ? `毎月 ${day}日` : '毎月';
  return '—';
};
const fmtTime = (h) => (h == null ? '—' : `${String(h).padStart(2, '0')}:00`);

// JST has no daylight saving. Shift once and use UTC methods throughout.
function jstDate(instant) {
  return new Date(new Date(instant).getTime() + 9 * 3600000);
}

function regularDate(freq, day, hour, instant) {
  const now = jstDate(instant);
  const target = new Date(now);
  target.setUTCMinutes(0, 0, 0);
  target.setUTCHours(hour);
  if (freq === 'daily') {
    if (target <= now) target.setUTCDate(target.getUTCDate() + 1);
  } else if (freq === 'weekly') {
    const jsDow = target.getUTCDay() === 0 ? 7 : target.getUTCDay();
    let diff = day - jsDow;
    if (diff < 0 || (diff === 0 && target <= now)) diff += 7;
    target.setUTCDate(target.getUTCDate() + diff);
  } else {
    target.setUTCDate(day);
    if (target <= now) target.setUTCMonth(target.getUTCMonth() + 1);
  }
  return target;
}

function formatRun(target) {
  const m = target.getUTCMonth() + 1;
  const d = target.getUTCDate();
  const h = String(target.getUTCHours()).padStart(2, '0');
  const wd = ['日', '月', '火', '水', '木', '金', '土'][target.getUTCDay()];
  return `${m}/${d}(${wd}) ${h}:00`;
}

function nextRun(freq, day, hour, instant = Date.now()) {
  return formatRun(regularDate(freq, day, hour, instant));
}

export function describeBonuses(rows) {
  return rows.map(row => row.date.replace('-', '/') + ' ' + fmtYen(row.amount)).join('、') || 'なし';
}

export function bonusError(rows, amount, frequency, scheduleDay) {
  const seen = new Set();
  for (const row of rows) {
    const date = new Date('2000-' + row.date + 'T00:00:00Z');
    if (!Number.isFinite(+date) || date.toISOString().slice(5, 10) !== row.date) return '月日を選択してください。';
    if (seen.has(row.date)) return '同じボーナス日は複数登録できません。';
    seen.add(row.date);
    if (!Number.isInteger(row.amount) || row.amount < 1000 || row.amount > 500000) {
      return '追加金額は1,000〜500,000円の整数で入力してください。';
    }
    if ((frequency !== 'monthly' || scheduleDay === date.getUTCDate()) && amount + row.amount > 500000) {
      return '通常分と追加分が重なる日の合計は500,000円以下にしてください。';
    }
  }
  return '';
}

// All dates below represent Japanese wall time, like regularDate().
export function nextPurchase(settings, instant = Date.now()) {
  const { amount, frequency, scheduleDay, scheduleTime, bonusDays = [] } = settings;
  const regular = regularDate(frequency, scheduleDay, scheduleTime, instant);
  const now = jstDate(instant);
  let bonus;
  for (const row of bonusDays) {
    const [month, day] = row.date.split('-').map(Number);
    // A leap day can be eight years away across a non-leap century.
    for (let offset = 0; offset <= 8; offset++) {
      const date = new Date(Date.UTC(now.getUTCFullYear() + offset, month - 1, day, scheduleTime));
      if (date <= now || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
      if (!bonus || date < bonus.date) bonus = { date, amount: row.amount };
      break;
    }
  }
  const when = bonus && bonus.date < regular ? bonus.date : regular;
  const regularAmount = +when === +regular ? amount : 0;
  const extra = bonus && +when === +bonus.date ? bonus.amount : 0;
  return {
    label: formatRun(when), total: regularAmount + extra, extra, regularAmount,
    nextBonus: bonus && (bonus.date.getUTCFullYear() + '/' + formatRun(bonus.date) + '　' + fmtYen(bonus.amount)),
  };
}

function fmtHistDate(iso) {
  const d = jstDate(iso);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const h = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const wd = ['日', '月', '火', '水', '木', '金', '土'][d.getUTCDay()];
  return `${d.getUTCFullYear()}/${m}/${day}(${wd}) ${h}:${min}`;
}
function fmtDateShort(iso) {
  const d = jstDate(iso);
  const day = d.getUTCDate();
  const wd = ['日', '月', '火', '水', '木', '金', '土'][d.getUTCDay()];
  return { day, wd };
}
function fmtTimeShort(iso) {
  const d = jstDate(iso);
  const h = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}
function ymKey(iso) {
  const d = jstDate(iso);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月`;
}


export { FREQ_LABEL, WEEKDAYS, fmtYen, fmtBtc, fmtSchedule, fmtTime, nextRun,
  fmtHistDate, fmtDateShort, fmtTimeShort, ymKey };
