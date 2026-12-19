"""Single account. Persist mutations and their audit records together."""

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

JST = timezone(timedelta(hours=9))
SETTING_FIELDS = {"amount", "frequency", "scheduleDay", "scheduleTime", "bonusDays"}
DEFAULT = dict(
    amount=1000,
    frequency="monthly",
    scheduleDay=1,
    scheduleTime=9,
    paused=True,
    bonusDays=[],
    balanceReminderDays=[3, 1],
    hasSchedule=False,
)
WEEKDAYS = list("月火水木金土日")


class Conflict(Exception):
    pass


def now():
    return datetime.now(JST)


@contextmanager
def transaction(path):
    db = sqlite3.connect(path, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN IMMEDIATE")
        yield db
        db.commit()
    finally:
        db.close()


def init(path):
    with transaction(path) as db:
        for sql in (
            "CREATE TABLE IF NOT EXISTS plan (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS slots (slot TEXT PRIMARY KEY, status TEXT NOT NULL, data TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, at TEXT NOT NULL, message TEXT NOT NULL, sent INTEGER DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS auth (id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB, digest BLOB, seed TEXT, last INTEGER DEFAULT 0, retry REAL DEFAULT 0)",
        ):
            db.execute(sql)
        db.execute(
            "INSERT OR IGNORE INTO plan VALUES(1,?)",
            (json.dumps(dict(DEFAULT, revision=uuid.uuid4().hex)),),
        )


def plan(db):
    return json.loads(db.execute("SELECT data FROM plan").fetchone()[0])


def history(db, row):
    db.execute(
        "INSERT INTO history VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        (row["id"], row["at"], json.dumps(row, allow_nan=False)),
    )


def event(db, key, stamp, message):
    db.execute(
        "INSERT OR IGNORE INTO events(id,at,message) VALUES(?,?,?)",
        (key, stamp.isoformat(timespec="seconds"), message),
    )


# Same field semantics as aws-lambda/settings-api/lambda_function.py, without AWS imports.
def decimal_to_num(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj == int(obj) else float(obj)
    raise TypeError


def _integer(value, label):
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{label}は整数で指定してください")
    return value


def _validate_bonuses(rows, amount, frequency, schedule_day):
    if not isinstance(rows, list):
        raise ValueError("ボーナス日は配列で指定してください")
    bonuses = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"date", "amount"}:
            raise ValueError("ボーナス日の月日と追加金額を指定してください")
        key = row["date"]
        try:
            # Leap year permits February 29. Only an exact MM-DD match runs.
            target = date.fromisoformat(f"2000-{key}")
            if key != target.isoformat()[5:]:
                raise ValueError
        except ValueError:
            raise ValueError(
                "ボーナス日は実在する月日をMM-DD形式で指定してください"
            ) from None
        if key in seen:
            raise ValueError("同じボーナス日は複数登録できません")
        seen.add(key)
        value = row["amount"]
        extra = _integer(
            decimal_to_num(value) if isinstance(value, Decimal) else value, "追加金額"
        )
        if not 1000 <= extra <= 500000:
            raise ValueError("追加金額は1,000〜500,000円で指定してください")
        # A weekly plan can coincide with this date in a future year.
        if (
            frequency != "monthly" or target.day == schedule_day
        ) and amount + extra > 500000:
            raise ValueError(
                "通常分と追加分が重なる日の合計は500,000円以下にしてください"
            )
        bonuses.append({"date": key, "amount": extra})
    return sorted(bonuses, key=lambda row: row["date"])


def _validated_settings_patch(body, existing):
    """Validate a complete prospective schedule whenever a setting is changed."""
    if not isinstance(body, dict):
        raise ValueError("JSONオブジェクトを指定してください")
    if not (SETTING_FIELDS & body.keys()):
        return {}

    # DynamoDB returns integral numbers as Decimal. Keep JSON input validation strict.
    candidate = {
        key: decimal_to_num(value) if isinstance(value, Decimal) else value
        for key, value in existing.items()
        if key in SETTING_FIELDS
    }
    candidate.update({key: body.get(key) for key in SETTING_FIELDS if key in body})

    amount = _integer(candidate.get("amount"), "積立金額")
    if not 1000 <= amount <= 500000:
        raise ValueError("積立金額は1,000円以上500,000円以下にしてください")

    frequency = candidate.get("frequency")
    if not isinstance(frequency, str):
        raise ValueError("積立頻度が不正です")
    if frequency not in {"daily", "weekly", "monthly"}:
        raise ValueError("積立頻度はdaily、weekly、monthlyのいずれかにしてください")

    schedule_time = _integer(candidate.get("scheduleTime"), "積立時間")
    if not 0 <= schedule_time <= 23:
        raise ValueError("積立時間は0〜23で指定してください")

    schedule_day = candidate.get("scheduleDay")
    if frequency == "daily":
        schedule_day = None
    else:
        schedule_day = _integer(schedule_day, "積立日")
        upper = 7 if frequency == "weekly" else 28
        if not 1 <= schedule_day <= upper:
            raise ValueError(f"積立日は1〜{upper}で指定してください")

    return {
        "amount": amount,
        "frequency": frequency,
        "scheduleDay": schedule_day,
        "scheduleTime": schedule_time,
        "bonusDays": _validate_bonuses(
            candidate.get("bonusDays", []), amount, frequency, schedule_day
        ),
    }


def _fmt_schedule(freq, day):
    if not freq:
        return "—"
    if freq == "daily":
        return "毎日"
    if freq == "weekly":
        try:
            return f"毎週 {WEEKDAYS[int(day) - 1]}曜日"
        except (TypeError, ValueError, IndexError):
            return "毎週"
    if freq == "monthly":
        if day is None:
            return "毎月"
        return f"毎月 {int(day)}日"
    return freq


def _fmt_yen(n):
    try:
        return f"¥{int(n):,}"
    except (TypeError, ValueError):
        return "—"


def _fmt_time(h):
    if h is None:
        return "—"
    try:
        return f"{int(h):02d}:00"
    except (TypeError, ValueError):
        return "—"


def reminders(days):
    if (
        not isinstance(days, list)
        or any(type(d) != int or d not in (1, 3) for d in days)
        or len(set(days)) != len(days)
    ):
        raise ValueError("通知日が不正です")
    return sorted(days, reverse=True)


def describe(s):
    return dict(
        amount=_fmt_yen(s["amount"]),
        time=_fmt_time(s["scheduleTime"]),
        schedule=_fmt_schedule(s["frequency"], s["scheduleDay"]),
        bonusDays="、".join(
            d["date"] + " " + _fmt_yen(d["amount"]) for d in s["bonusDays"]
        )
        or "なし",
        balanceReminderDays="・".join(f"{d}日前" for d in s["balanceReminderDays"])
        or "オフ",
        paused="一時停止中" if s["paused"] else "稼働中",
    )


def save(db, body, live):
    old = plan(db)
    if body.get("revision") != old["revision"]:
        raise Conflict("設定が変更されました。再読み込みしてください")
    keys = body.keys() - {"revision"}
    if keys == {"paused"} and type(body["paused"]) is bool:
        if not body["paused"] and not old["hasSchedule"]:
            raise ValueError("積立設定が必要です")
        patch = {"paused": body["paused"]}
    elif keys == {"balanceReminderDays"}:
        patch = {"balanceReminderDays": reminders(body["balanceReminderDays"])}
    elif keys and keys <= SETTING_FIELDS:
        patch = dict(_validated_settings_patch(body, old), hasSchedule=True)
    else:
        raise ValueError("未対応の設定です")
    new = dict(old, **patch, revision=uuid.uuid4().hex)
    if live and not new["paused"] and not old.get("armed") and keys != {"paused"}:
        raise Conflict("一時停止してから再開してください")
    new["armed"] = live and not new["paused"]
    db.execute("UPDATE plan SET data=?", (json.dumps(new),))
    before = describe(old)
    for field, value in describe(new).items():
        if value != before[field] or (
            not old["hasSchedule"] and new["hasSchedule"] and field == "amount"
        ):
            history(
                db,
                dict(
                    id=uuid.uuid4().hex,
                    at=now().isoformat(),
                    type="change",
                    field=field,
                    before=before[field],
                    after=value,
                ),
            )
    return new


def scheduled(s, t):
    if s["paused"] or not s["hasSchedule"] or t.hour != s["scheduleTime"]:
        return 0, 0
    regular = {
        "daily": True,
        "weekly": t.isoweekday() == s["scheduleDay"],
        "monthly": t.day == s["scheduleDay"],
    }[s["frequency"]]
    bonus = sum(x["amount"] for x in s["bonusDays"] if x["date"] == t.strftime("%m-%d"))
    return (s["amount"] if regular else 0) + bonus, bonus
