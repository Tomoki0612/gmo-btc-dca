import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

import pyotp
from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, SecretStr

from .exchange import Exchange
from .store import Conflict, init, now, plan, save, transaction
from .worker import run


def password_digest(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=128 * 1024**2
    )


class Login(BaseModel):
    password: SecretStr
    code: str = Field(pattern=r"^[0-9]{6}$")


def authenticate(db, password, code):
    row = db.execute("SELECT * FROM auth").fetchone()
    if not row:
        raise HTTPException(503, "管理端末で初期設定をしてください")
    ts = time.time()
    if ts < row["retry"]:
        raise HTTPException(429, "少し待ってから再試行してください")
    db.execute("UPDATE auth SET retry=?", (ts + 5,))
    if (
        int(ts // 30) <= row["last"]
        or not hmac.compare_digest(
            row["digest"], password_digest(password, row["salt"])
        )
        or not pyotp.TOTP(row["seed"]).verify(code, for_time=int(ts))
    ):
        return False
    db.execute("UPDATE auth SET last=?,retry=0", (int(ts // 30),))
    return True


def create(path, secret_dir, static=None):
    init(path)
    simulation = secret_dir is None
    live = False
    webhook = credentials = None
    if not simulation:
        keyfile = secret_dir / "gmo.json"
        credentials = None
        if keyfile.exists():
            keys = json.loads(keyfile.read_text())
            credentials = keys["apiKey"], keys["apiSecret"]
            if not all(isinstance(x, str) and x.strip() for x in credentials):
                raise ValueError("鍵の設定が不正です")
        flag = secret_dir / "enable-live"
        live = flag.exists() and flag.read_text().strip() == "ENABLE REAL ORDERS"
        if live and not credentials:
            raise ValueError("本番用の鍵がありません")
        hook = secret_dir / "discord"
        webhook = hook.read_text().strip() if hook.exists() else None
        if webhook and not re.fullmatch(
            r"https://discord\.com/api/webhooks/[0-9]+/[\w.-]+", webhook
        ):
            raise ValueError("通知先が不正です")
    with transaction(path) as db:
        # Restoring a DB or switching modes must never arm trading.
        s = plan(db)
        if live or s.get("armed"):
            save(db, {"revision": s["revision"], "paused": True}, live)
    client = Exchange(credentials)
    sessions = {}

    @asynccontextmanager
    async def lifespan(app):
        stop = threading.Event()
        thread = threading.Thread(
            target=run, args=(stop, path, client, live, webhook), daemon=True
        )
        thread.start()
        yield
        stop.set()
        thread.join(10)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def protect(request, call_next):
        route = request.url.path
        if route.startswith("/api/") and route != "/api/login":
            if (
                sessions.get(request.headers.get("authorization", ""), 0)
                <= time.monotonic()
            ):
                return JSONResponse({"message": "再ログインが必要です"}, 401)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://mempool.space; frame-ancestors 'none'"
        )
        return response

    @app.exception_handler(HTTPException)
    async def error(request, exc):
        return JSONResponse({"message": exc.detail}, exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({"message": "入力値を確認してください"}, 422)

    @app.get("/health")
    def health():
        return {"ok": True, "trial": simulation}

    @app.post("/api/login")
    def login(body: Login):
        with transaction(path) as db:
            valid = authenticate(db, body.password.get_secret_value(), body.code)
        if not valid:
            raise HTTPException(
                401, "認証に失敗しました。次のコードで再試行してください"
            )
        token = secrets.token_urlsafe(32)
        sessions.clear()
        sessions["Bearer " + token] = time.monotonic() + 1800
        return {"token": token}

    @app.post("/api/logout")
    def logout(authorization: Annotated[str, Header()]):
        sessions.pop(authorization, None)
        return {"ok": True}

    def public(s):
        return dict(
            s, live=live, apiConfigured=bool(credentials), discord=bool(webhook)
        )

    @app.get("/api/settings")
    def settings():
        with transaction(path) as db:
            return public(plan(db))

    @app.post("/api/settings")
    def update(body: dict):
        try:
            with transaction(path) as db:
                return public(save(db, body, live))
        except Conflict as e:
            raise HTTPException(409, str(e))
        except ValueError as e:
            raise HTTPException(400, str(e))

    @app.get("/api/history")
    def records(cursor: int = 0):
        with transaction(path) as db:
            rows = db.execute(
                "SELECT data FROM history ORDER BY at DESC,id DESC LIMIT 201 OFFSET ?",
                (max(cursor, 0),),
            ).fetchall()
            return dict(
                items=[json.loads(r[0]) for r in rows[:200]],
                nextCursor=str(cursor + 200) if len(rows) > 200 else None,
            )

    @app.get("/api/events")
    def events():
        with transaction(path) as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT at,message,sent FROM events ORDER BY at DESC LIMIT 30"
                )
            ]

    @app.get("/api/balance")
    def balance():
        if simulation:
            return {"configured": False}
        try:
            result = client.balance() if credentials else {"configured": False}
            return dict(result, btcJpyRate=client.quote(), updatedAt=now().isoformat())
        except Exception:
            raise HTTPException(502, "取引所の残高または価格を取得できませんでした")

    if static:
        app.mount("/", StaticFiles(directory=static, html=True))
    return app


def factory():
    os.umask(0o077)
    return create(Path("/data/tsumi.db"), Path("/keys"), "/ui")

def trial_factory():
    """Separate storage and no credentials, regardless of environment or mounts."""
    os.umask(0o077)
    return create(Path("/data/tsumi.db"), None, "/ui")
