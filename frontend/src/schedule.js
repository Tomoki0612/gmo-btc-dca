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

function nextRun(freq, day, hour, instant = Date.now()) {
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
  const m = target.getUTCMonth() + 1;
  const d = target.getUTCDate();
  const h = String(target.getUTCHours()).padStart(2, '0');
  const wd = ['日', '月', '火', '水', '木', '金', '土'][target.getUTCDay()];
  return `${m}/${d}(${wd}) ${h}:00`;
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
