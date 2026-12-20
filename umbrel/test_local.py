"""Only synthetic records, a disposable DB and fake exchange clients."""

import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock, patch

import pyotp
from app.admin import migrate
from app.exchange import Exchange, quantity
from app.server import create, password_digest
from app.store import JST, Conflict, init, plan, save, scheduled, transaction
from app.worker import deliver, purchase, reconcile, remind
from fastapi.testclient import TestClient

T = datetime(2026, 12, 28, 9, tzinfo=JST)
S = dict(
    frequency="monthly",
    scheduleDay=28,
    amount=12000,
    scheduleTime=9,
    bonusDays=[{"date": "12-28", "amount": 2000}],
)
FILLED = dict(status="ok", amount=14000, btc=0.0014, rate=10000000, fee=1)


class Local(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "tsumi.db"
        init(self.path)
        self.client = Mock(spec=Exchange)
        self.client.balance.return_value = {"buyingPower": 20000}
        self.client.quote.return_value = Decimal("10000000")
        self.client.buy.return_value = "99"
        self.client.recover.return_value = None
        self.client.lookup.return_value = FILLED
        for method in ("get", "post", "request"):
            guard = patch(
                "httpx." + method, side_effect=AssertionError("network disabled")
            )
            guard.start()
            self.addCleanup(guard.stop)

    def update(self, live=True, **values):
        with transaction(self.path) as db:
            return save(db, dict(revision=plan(db)["revision"], **values), live)

    def arm(self, live=True):
        self.update(live, **S)
        return self.update(live, paused=False)

    def tick(self, t=T, live=True):
        purchase(self.path, self.client, t, live, lambda: t)

    def rows(self, table):
        with transaction(self.path) as db:
            return [dict(r) for r in db.execute("SELECT * FROM " + table)]

    def test_initial_pause(self):
        self.update(**S)
        self.tick()
        self.assertFalse(self.client.mock_calls)

    def test_simulation_is_separate(self):
        self.arm(False)
        self.tick(live=False)
        self.tick(live=False)
        self.assertEqual(len(self.rows("events")), 1)
        self.assertFalse(self.client.mock_calls)
        self.assertFalse(
            any(
                json.loads(r["data"])["type"] == "purchase"
                for r in self.rows("history")
            )
        )

    def test_concurrent_workers(self):
        self.arm()
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(lambda _: self.tick(), range(12)))
        self.client.buy.assert_called_once_with(
            Decimal("0.00140"), "tsumibitJST2026122809"
        )
        self.assertEqual(self.rows("slots")[0]["status"], "ok")

    def test_db_failure_prevents_submission(self):
        self.arm()
        with patch("app.worker.history", side_effect=sqlite3.OperationalError):
            with self.assertRaises(sqlite3.OperationalError):
                self.tick()
        self.client.buy.assert_not_called()
        self.assertFalse(self.rows("slots"))

    def test_timeout_is_not_retried_even_next_month(self):
        self.arm()
        self.client.buy.side_effect = TimeoutError
        self.tick()
        init(self.path)
        self.tick()
        self.tick(T.replace(year=2027, month=1))
        reconcile(self.path, self.client, T)
        self.client.buy.assert_called_once()
        self.client.lookup.assert_not_called()
        self.assertEqual(self.rows("slots")[0]["status"], "pending")

    def test_known_order_reconciled_no_duplicate(self):
        self.arm()
        self.client.lookup.side_effect = [None, FILLED]
        self.tick()
        self.assertEqual(self.rows("slots")[0]["status"], "pending")
        reconcile(self.path, self.client, T)
        reconcile(self.path, self.client, T)
        self.client.buy.assert_called_once()
        self.assertEqual(
            len(
                [
                    r
                    for r in self.rows("history")
                    if json.loads(r["data"])["type"] == "purchase"
                ]
            ),
            1,
        )
        self.assertEqual(self.rows("slots")[0]["status"], "ok")

    def test_stale_or_missed_minute(self):
        self.arm()
        self.tick(T.replace(minute=1))
        purchase(self.path, self.client, T, True, lambda: T + timedelta(minutes=1))
        self.client.buy.assert_not_called()

    def test_pause_during_preflight(self):
        self.arm()

        def balance():
            self.update(paused=True)
            return {"buyingPower": 20000}

        self.client.balance.side_effect = balance
        self.tick()
        self.client.buy.assert_not_called()

    def test_insufficient(self):
        self.arm()
        self.client.balance.return_value = {"buyingPower": 13999}
        self.tick()
        self.client.buy.assert_not_called()
        self.assertEqual(self.rows("slots")[0]["status"], "failed")

    def test_reminders(self):
        self.arm()
        self.update(balanceReminderDays=[1])
        self.client.balance.return_value = {"buyingPower": 100}
        for n in (3, 1, 1):
            remind(self.path, self.client, T - timedelta(days=n))
        self.assertEqual(len(self.rows("events")), 1)
        self.client.buy.assert_not_called()

    def test_delivery_retry(self):
        self.arm()
        self.tick()
        with patch("app.worker.httpx.post", side_effect=[TimeoutError, Mock()]) as send:
            with self.assertRaises(TimeoutError):
                deliver(self.path, "unused")
            deliver(self.path, "unused")
            deliver(self.path, "unused")
            self.assertEqual(send.call_count, 2)
        self.client.buy.assert_called_once()

    def test_validation(self):
        self.arm()
        for bad in [
            dict(amount=True),
            dict(amount=500000),
            dict(scheduleDay=29),
            dict(scheduleTime=24),
            dict(bonusDays=S["bonusDays"] * 2),
            dict(apiKey="invalid"),
            dict(paused=1),
            dict(balanceReminderDays=[2]),
        ]:
            with self.assertRaises(ValueError):
                self.update(**bad)

    def test_revision(self):
        with transaction(self.path) as db:
            with self.assertRaises(Conflict):
                save(db, {"paused": False, "revision": "old"}, True)

    def test_scheduling(self):
        s = self.arm()
        self.assertEqual(scheduled(s, T), (14000, 2000))
        self.assertEqual(scheduled(dict(s, scheduleDay=1), T), (2000, 2000))
        self.assertEqual(
            scheduled(self.update(frequency="weekly", scheduleDay=1), T), (14000, 2000)
        )
        self.assertEqual(
            scheduled(self.update(frequency="daily"), T + timedelta(days=1)), (12000, 0)
        )

    def test_import_is_atomic_and_paused(self):
        row = dict(id="test", at=T.isoformat(), type="purchase", **FILLED)
        with self.assertRaises(ValueError):
            migrate(self.path, dict(settings=S, items=[row, row]))
        self.assertFalse(self.rows("history"))
        self.assertEqual(migrate(self.path, dict(settings=S, items=[row])), 1)
        with transaction(self.path) as db:
            self.assertTrue(plan(db)["paused"])
        self.update(paused=False)
        self.tick()
        self.client.buy.assert_not_called()

    def test_import_rejects_duplicate_orders_and_invalid_fills(self):
        row = dict(id="one", orderId="123", at=T.isoformat(), type="purchase", **FILLED)
        with transaction(self.path) as db:
            initial = plan(db)
        for patch_data in (
            {"orderId": "123"}, {"orderId": 123}, {"orderId": " 123 "},
            {"orderId": ""}, {"orderId": False},
            {"amount": None}, {"amount": True}, {"amount": -1}, {"amount": 1.5},
            {"btc": None}, {"btc": False}, {"btc": 0}, {"btc": float("nan")},
            {"btc": float("inf")}, {"btc": -1},
        ):
            with self.subTest(patch_data=patch_data):
                second = {**row, "id": "two", "orderId": "456", **patch_data}
                with self.assertRaises(ValueError):
                    migrate(self.path, dict(settings=S, items=[row, second]))
                with transaction(self.path) as db:
                    self.assertEqual(plan(db), initial)
                self.assertFalse(self.rows("slots"))
                self.assertFalse(self.rows("history"))

    def test_import_mixed_history_preserves_changes_and_skips_simulations(self):
        row = dict(id="filled", at=T.isoformat(), type="purchase", orderId="123", **FILLED)
        change = dict(id="change", at=T.isoformat(), type="change", field="amount")
        items = [row, dict(row, id="simulation", orderId="DRY_RUN"), change]
        self.assertEqual(migrate(self.path, dict(settings=S, items=items)), 2)
        self.assertEqual({r["id"] for r in self.rows("history")}, {"filled", "change"})
        self.assertEqual(len(self.rows("slots")), 1)

    def test_import_allows_failed_orders_without_fills(self):
        row = dict(at=T.isoformat(), type="purchase", status="failed", btc=None, orderId=None)
        items = [dict(row, id="one"), dict(row, id="two")]
        self.assertEqual(migrate(self.path, dict(settings=S, items=items)), 2)

    def test_import_blocks_pending(self):
        with self.assertRaises(ValueError):
            migrate(
                self.path,
                dict(
                    settings=S,
                    items=[
                        dict(
                            id="x", at=T.isoformat(), type="purchase", status="pending"
                        )
                    ],
                ),
            )

    def test_reboot_disarms(self):
        self.arm()
        (self.root / "enable-live").write_text("ENABLE REAL ORDERS")
        with self.assertRaises(ValueError):
            create(self.path, self.root)
        (self.root / "gmo.json").write_text(
            json.dumps({"apiKey": "dummy", "apiSecret": "dummy"})
        )
        create(self.path, self.root)
        self.tick()
        self.client.buy.assert_not_called()
        with transaction(self.path) as db:
            self.assertTrue(plan(db)["paused"])

    def test_login_logout(self):
        seed = pyotp.random_base32()
        with transaction(self.path) as db:
            db.execute(
                "INSERT INTO auth(id,salt,digest,seed) VALUES(1,?,?,?)",
                (b"test", password_digest("fixture", b"test"), seed),
            )
        with (
            TestClient(create(self.path, self.root)) as c,
            patch("app.server.time.time", return_value=T.timestamp()),
        ):
            self.assertEqual(c.get("/api/settings").status_code, 401)
            body = dict(password="fixture", code=pyotp.TOTP(seed).at(T))
            token = c.post("/api/login", json=body).json()["token"]
            self.assertEqual(c.post("/api/login", json=body).status_code, 401)
            c.headers.update({"Authorization": "Bearer " + token})
            s = c.get("/api/settings").json()
            self.assertFalse(s["live"])
            self.assertNotIn("apiSecret", s)
            self.assertEqual(
                c.post(
                    "/api/settings", json=dict(S, revision=s["revision"])
                ).status_code,
                200,
            )
            self.assertEqual(
                c.post(
                    "/api/settings", json=dict(S, revision=s["revision"])
                ).status_code,
                409,
            )
            self.assertTrue(c.get("/api/history").json()["items"])
            self.assertEqual(c.post("/api/logout").status_code, 200)
            self.assertEqual(c.get("/api/history").status_code, 401)

    def test_execution_completeness(self):
        client = Exchange()
        order = {
            "list": [
                dict(
                    orderId=99,
                    status="EXECUTED",
                    symbol="BTC",
                    side="BUY",
                    executedSize="0.002",
                )
            ]
        }
        one = dict(orderId=99, executionId=1, size="0.001", price="10000000", fee="1")
        two = dict(one, executionId=2, price="12000000")
        with patch.object(
            client,
            "private",
            side_effect=[order, {"list": [one]}, order, {"list": [one, two]}],
        ):
            self.assertIsNone(client.lookup("99"))
            fill = client.lookup("99")
            self.assertEqual(
                (fill["rate"], fill["fee"], fill["amount"]), (11000000, 2, 22002)
            )
        for fee, expected in (("0", 10001), ("-1", 10000), ("1.75", 10002)):
            with self.subTest(fee=fee):
                trade = dict(one, size="0.002", price="5000375", fee=fee)
                with patch.object(client, "private", side_effect=[order, {"list": [trade]}]):
                    self.assertEqual(client.lookup("99")["amount"], expected)
        self.assertEqual(quantity(1000, Decimal("12000000")), Decimal("0.00008"))

    def test_recover_lost_post_response(self):
        self.arm()
        self.client.buy.side_effect = TimeoutError
        self.tick()
        self.client.recover.return_value = "99"
        reconcile(self.path, self.client, T)
        self.client.recover.assert_called_once_with("tsumibitJST2026122809")
        self.client.lookup.assert_called_once_with("99")
        self.tick()
        self.client.buy.assert_called_once()
        self.assertEqual(self.rows("slots")[0]["status"], "ok")

    def test_gmo_client_id(self):
        client = Exchange()
        key = "tsumibitJST2026122809"
        order = dict(orderId=99, clientOrderId=key, symbol="BTC", side="BUY")
        with patch.object(
            client, "private", side_effect=["99", {"list": [order]}, {"list": [order]}]
        ) as request:
            self.assertEqual(client.buy(Decimal("0.00140"), key), "99")
            self.assertEqual(request.call_args.kwargs["body"]["clientOrderId"], key)
            self.assertEqual(client.recover(key), "99")
            request.assert_called_with("/v1/orders", {"clientOrderId": key})
            self.assertIsNone(client.recover("different"))

    def test_restore_without_keys(self):
        self.arm()
        self.tick()
        dest = self.root / "restored.db"
        with closing(sqlite3.connect(self.path)) as source, closing(sqlite3.connect(dest)) as target:
            source.backup(target)
        create(dest, self.root)
        with transaction(dest) as db:
            self.assertTrue(plan(db)["paused"])
            self.assertEqual(db.execute("SELECT status FROM slots").fetchone()[0], "ok")
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_trial_has_no_credentials(self):
        from app.offline import Exchange as Offline

        (self.root / "gmo.json").write_text("invalid")
        (self.root / "enable-live").write_text("ENABLE REAL ORDERS")
        with patch("app.server.Exchange", Offline):
            trial = create(self.path, None)
        with TestClient(trial) as c:
            self.assertEqual(c.get("/health").json(), {"ok": True, "trial": True})
            self.assertEqual(c.get("/api/settings").status_code, 401)
        self.assertFalse(hasattr(Offline(), "buy"))
        with self.assertRaises(RuntimeError):
            Offline(("dummy", "dummy"))
