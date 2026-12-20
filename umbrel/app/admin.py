"""Local console only. No command-line secrets."""

import getpass
import json
import math
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

import pyotp

from .server import password_digest
from .store import JST, SETTING_FIELDS, history, init, plan, save, transaction


def enroll(path):
    password = getpass.getpass("新しいパスワード（14文字以上）: ")
    if len(password) < 14 or password != getpass.getpass("確認: "):
        raise SystemExit("パスワードを確認してください")
    salt = os.urandom(16)
    seed = pyotp.random_base32()
    print(
        "認証アプリに手動登録してください（TOTP / SHA1 / 6桁 / 30秒）。共有禁止。", seed
    )
    if not pyotp.TOTP(seed).verify(getpass.getpass("確認コード: ")):
        raise SystemExit("登録中止")
    with transaction(path) as db:
        db.execute(
            "INSERT INTO auth(id,salt,digest,seed) VALUES(1,?,?,?)",
            (salt, password_digest(password, salt), seed),
        )


def migrate(path, data):
    # Accept only the public API representation, not raw DynamoDB or secrets.
    if set(data) != {"settings", "items"} or not isinstance(data["items"], list):
        raise ValueError
    with transaction(path) as db:
        if (
            plan(db)["hasSchedule"]
            or any(db.execute("SELECT 1 FROM history LIMIT 1"))
            or any(db.execute("SELECT 1 FROM slots LIMIT 1"))
        ):
            raise ValueError("移行先は空のDBを指定してください")
        src = data["settings"]
        if not {"frequency", "amount", "scheduleTime"} <= src.keys():
            raise ValueError
        s = save(
            db,
            dict(
                {k: src[k] for k in SETTING_FIELDS if k in src},
                revision=plan(db)["revision"],
            ),
            False,
        )
        if "balanceReminderDays" in src:
            save(
                db,
                dict(
                    balanceReminderDays=src["balanceReminderDays"],
                    revision=s["revision"],
                ),
                False,
            )
        db.execute("DELETE FROM history")
        seen = set()
        orders = set()
        allowed = [
            "id",
            "type",
            "at",
            "field",
            "before",
            "after",
            "status",
            "amount",
            "btc",
            "rate",
            "fee",
            "orderId",
            "requestedAmount",
            "bonusAmount",
            "reason",
        ]
        for raw in data["items"]:
            row = {k: raw[k] for k in allowed if k in raw}
            if row.get("type") == "purchase" and row.get("orderId") == "DRY_RUN":
                continue
            if (
                not row["id"]
                or row["id"] in seen
                or row["type"] not in ("purchase", "change")
            ):
                raise ValueError("履歴が不正です")
            seen.add(row["id"])
            dt = datetime.fromisoformat(row["at"])
            if not dt.tzinfo:
                raise ValueError("タイムゾーンが必要です")
            row["at"] = dt.astimezone(JST).isoformat()
            if row["type"] == "purchase":
                if row["status"] not in ("ok", "failed"):
                    raise ValueError("移行前に未確定注文を照合してください")
                order_id = row.get("orderId")
                if order_id is not None:
                    if type(order_id) not in (str, int) or not str(order_id).strip():
                        raise ValueError("注文IDが不正です")
                    key = str(order_id).strip()
                    if key in orders:
                        raise ValueError("同じ注文IDの履歴が複数あります")
                    orders.add(key)
                if row["status"] == "ok":
                    amount, btc = row.get("amount"), row.get("btc")
                    if type(amount) is not int or amount <= 0:
                        raise ValueError("約定金額を確認してください")
                    if type(btc) not in (int, float) or btc <= 0 or (
                        isinstance(btc, float) and not math.isfinite(btc)
                    ):
                        raise ValueError("約定BTC数量を確認してください")
                db.execute(
                    "INSERT OR IGNORE INTO slots VALUES(?, 'imported','{}')",
                    (row["at"][:13],),
                )
            history(db, row)
        return len(seen)


if __name__ == "__main__":
    os.umask(0o077)
    path = Path("/data/tsumi.db")
    init(path)
    match sys.argv[1:]:
        case ["init"]:
            enroll(path)
        case ["import"]:
            print("移行件数", migrate(path, json.load(sys.stdin)))
        case ["backup", name] if name.isalnum():
            dest = path.with_name(name + ".sqlite")
            dest.touch(exist_ok=False)
            with sqlite3.connect(path) as source, sqlite3.connect(dest) as target:
                source.backup(target)
        case _:
            raise SystemExit("init | import | backup NAME")
