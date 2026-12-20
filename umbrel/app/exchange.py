"""GMO spot BTC only. Never follow redirects or retry an order."""

import hashlib
import hmac
import json
import time
from decimal import ROUND_DOWN
from decimal import Decimal as D

import httpx


class Exchange:
    def __init__(self, credentials=None):
        self.credentials = credentials

    def private(self, path, query=None, body=None):
        key, secret = self.credentials
        stamp = str(int(time.time() * 1000))
        method = "GET" if body is None else "POST"
        content = json.dumps(body) if body is not None else ""
        signature = hmac.new(
            secret.encode(), (stamp + method + path + content).encode(), hashlib.sha256
        ).hexdigest()
        res = httpx.request(
            method,
            "https://api.coin.z.com/private" + path,
            params=query,
            content=content,
            headers={
                "API-KEY": key,
                "API-TIMESTAMP": stamp,
                "API-SIGN": signature,
                "Content-Type": "application/json",
            },
            follow_redirects=False,
            trust_env=False,
            timeout=5,
        )
        data = res.raise_for_status().json()
        if data["status"] != 0:
            raise RuntimeError("取引所の応答を確認してください")
        return data["data"]

    def balance(self):
        assets = self.private("/v1/account/assets")
        sums = {r["symbol"]: float(r["amount"]) for r in assets}
        margin = self.private("/v1/account/margin")
        power = D(
            str(margin.get("availableAmountForSpot", margin.get("availableAmount")))
        )
        if not power.is_finite():
            raise ValueError
        return dict(
            configured=True,
            jpy=sums.get("JPY", 0),
            btc=sums.get("BTC", 0),
            buyingPower=power,
        )

    def quote(self):
        res = httpx.get(
            "https://api.coin.z.com/public/v1/ticker?symbol=BTC",
            timeout=5,
            trust_env=False,
        )
        data = res.raise_for_status().json()
        if data["status"] != 0:
            raise ValueError
        price = D(data["data"][0]["last"])
        if not price.is_finite() or price <= 0:
            raise ValueError
        return price

    def buy(self, size, client_id):
        value = self.private(
            "/v1/order",
            body=dict(
                clientOrderId=client_id,
                symbol="BTC",
                side="BUY",
                executionType="MARKET",
                size=format(size, "f"),
            ),
        )
        if not str(value).isdigit() or int(value) <= 0:
            raise ValueError
        return str(value)

    def recover(self, client_id):
        # Never send a new order to resolve a lost response.
        rows = self.private("/v1/orders", {"clientOrderId": client_id})["list"]
        if len(rows) != 1:
            return None
        order = rows[0]
        if (
            order.get("clientOrderId") != client_id
            or order.get("symbol") != "BTC"
            or order.get("side") != "BUY"
            or not str(order.get("orderId")).isdigit()
        ):
            return None
        return str(order["orderId"])

    def lookup(self, oid):
        order = next(
            r
            for r in self.private("/v1/orders", {"orderId": oid})["list"]
            if str(r["orderId"]) == oid
        )
        if order["status"] not in ("EXECUTED", "CANCELED", "EXPIRED"):
            return
        if order["symbol"] != "BTC" or order["side"] != "BUY":
            raise ValueError
        filled = D(order["executedSize"])
        if filled == 0 and order["status"] != "EXECUTED":
            return dict(status="failed", reason="未約定で終了")
        rows = self.private("/v1/executions", {"orderId": oid})["list"]
        if len({r["executionId"] for r in rows}) != len(rows) or any(
            str(r["orderId"]) != oid for r in rows
        ):
            return
        if filled <= 0 or sum(D(r["size"]) for r in rows) != filled:
            return
        gross = sum(D(r["size"]) * D(r["price"]) for r in rows)
        fee = sum(D(r["fee"]) for r in rows)
        return dict(
            status="ok",
            # Match the yen amount stored by the AWS purchase history.
            amount=int((gross + fee).to_integral_value()),
            btc=float(filled),
            rate=float(gross / filled),
            fee=float(fee),
        )


def quantity(amount, price):
    size = (D(amount) / price).quantize(D("0.00001"), rounding=ROUND_DOWN)
    if size <= 0:
        raise ValueError("最小取引数量未満")
    return size
