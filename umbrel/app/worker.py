"""The scheduler is the only entry point to order placement."""

import json
import logging
from datetime import timedelta

import httpx

from .exchange import quantity
from .store import (
    _validated_settings_patch,
    event,
    history,
    now,
    plan,
    scheduled,
    transaction,
)

log = logging.getLogger(__name__)


def persist(db, row):
    db.execute(
        "UPDATE slots SET status=?,data=? WHERE slot=?",
        (row["status"], json.dumps(row, allow_nan=False), row["id"]),
    )
    history(db, row)


def reconcile(path, client, t):
    with transaction(path) as db:
        rows = db.execute("SELECT data FROM slots WHERE status='pending'").fetchall()
    for raw in rows:
        row = json.loads(raw[0])
        if not row.get("orderId"):
            if not row.get("clientOrderId"):
                continue
            recovered = client.recover(row["clientOrderId"])
            if not recovered:
                continue
            row["orderId"] = recovered
            with transaction(path) as db:
                persist(db, row)
        result = client.lookup(row["orderId"])
        if not result:
            continue
        row.update(result)
        if result["status"] == "ok":
            row.pop("reason", None)
        with transaction(path) as db:
            persist(db, row)
            event(
                db,
                row["id"] + ":result",
                t,
                "積立が約定しました" if row["status"] == "ok" else "積立は未約定です",
            )


def purchase(path, client, t, live, clock=now):
    if t.minute != 0:
        return
    key = t.strftime("%Y-%m-%dT%H")
    with transaction(path) as db:
        s = plan(db)
        amount, bonus = scheduled(s, t)
        if not amount or (live and not s.get("armed")):
            return
        _validated_settings_patch(s, {})
        if db.execute(
            "SELECT 1 FROM slots WHERE slot=? OR status='pending'", (key,)
        ).fetchone():
            return
        if not live:
            db.execute("INSERT INTO slots VALUES(?, 'simulation','{}')", (key,))
            event(db, key, t, f"試算のみ · {amount:,}円（追加 {bonus:,}円）")
            return
    balance = client.balance()
    size = quantity(amount, client.quote())
    with transaction(path) as db:
        if plan(db)["revision"] != s["revision"]:
            return
        if db.execute(
            "SELECT 1 FROM slots WHERE slot=? OR status='pending'", (key,)
        ).fetchone():
            return
        if clock().replace(second=0, microsecond=0) != t.replace(
            second=0, microsecond=0
        ):
            return
        row = dict(
            id=key,
            clientOrderId=t.strftime("tsumibitJST%Y%m%d%H"),
            type="purchase",
            status="pending",
            at=t.isoformat(),
            requestedAmount=amount,
            bonusAmount=bonus,
            reason="注文状況を確認してください",
        )
        if balance["buyingPower"] < amount:
            row.update(status="failed", reason="現物買付余力が不足しています")
            event(db, key, t, row["reason"])
        db.execute(
            "INSERT INTO slots VALUES(?,?,?)", (key, row["status"], json.dumps(row))
        )
        history(db, row)
    if row["status"] != "pending":
        return
    try:
        row["orderId"] = client.buy(size, row["clientOrderId"])
        with transaction(path) as db:
            persist(db, row)
    except Exception:
        with transaction(path) as db:
            event(
                db,
                key + ":unknown",
                t,
                "注文結果が不明です。取引所で確認してください。自動再注文は行いません。",
            )
        return
    reconcile(path, client, t)


def remind(path, client, t):
    if t.hour != 9 or t.minute != 0:
        return
    with transaction(path) as db:
        s = plan(db)
    for n in s["balanceReminderDays"]:
        target = (t + timedelta(days=n)).replace(hour=s["scheduleTime"])
        amount, _ = scheduled(s, target)
        if amount and client.balance()["buyingPower"] < amount:
            with transaction(path) as db:
                event(
                    db,
                    f"short:{t.date()}:{n}",
                    t,
                    f"{n}日後の積立に必要な現物買付余力が不足しています",
                )


def deliver(path, url):
    with transaction(path) as db:
        rows = db.execute(
            "SELECT id,message FROM events WHERE sent=0 ORDER BY at LIMIT 5"
        ).fetchall()
    for key, message in rows:
        httpx.post(
            url, json={"content": "ツミビット · " + message}, timeout=5, trust_env=False
        ).raise_for_status()
        with transaction(path) as db:
            db.execute("UPDATE events SET sent=1 WHERE id=?", (key,))


def run(stop, path, client, live, webhook):
    # Never replay a missed minute on restart.
    previous = now().replace(second=0, microsecond=0)
    while not stop.wait(2):
        t = now().replace(second=0, microsecond=0)
        if t <= previous:
            continue
        previous = t
        tasks = [(purchase, (path, client, t, live))]
        if live:
            tasks.append((remind, (path, client, t)))
            if t.minute % 5 == 1:
                tasks.append((reconcile, (path, client, t)))
            if webhook:
                tasks.append((deliver, (path, webhook)))
        for fn, args in tasks:
            try:
                fn(*args)
            except Exception as exc:
                log.error("%s: %s", fn.__name__, type(exc).__name__)
                if fn != deliver:
                    try:
                        with transaction(path) as db:
                            event(
                                db,
                                f"{fn.__name__}:{t.date()}",
                                t,
                                f"{fn.__name__} に失敗。履歴を確認してください",
                            )
                    except Exception:
                        log.error("記録に失敗しました")
