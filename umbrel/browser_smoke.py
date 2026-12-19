import os
import secrets
import socket
import tempfile
import threading
from pathlib import Path

import pyotp
import uvicorn
from app.server import create, password_digest
from app.store import transaction
from playwright.sync_api import sync_playwright

with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    path = root / "test.db"
    app = create(path, root, "dist")
    password = secrets.token_urlsafe(18)
    seed = pyotp.random_base32()
    with transaction(path) as db:
        db.execute(
            "insert into auth(id,salt,digest,seed) values(1,?,?,?)",
            (b"salt", password_digest(password, b"salt"), seed),
        )
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
    t = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    t.start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_page(viewport=dict(width=390, height=844))
        page.set_default_timeout(10000)
        page.on("pageerror", lambda e: print(e))
        page.on("dialog", lambda d: d.accept())
        page.goto("http://127.0.0.1:" + str(sock.getsockname()[1]))
        page.fill("[name=password]", password)
        page.fill("[name=code]", pyotp.TOTP(seed).now())
        page.click("button")
        page.wait_for_timeout(600)
        page.wait_for_selector(".mode-tag")
        page.click("text=積立設定を作成")
        page.click("text=保存する")
        page.wait_for_selector("text=積立設定を保存しました")
        page.get_by_role("button", name="ホーム", exact=True).click()
        page.click("text=積立を再開")
        page.wait_for_selector("text=次回の積立予定")
        page.click("text=積立を一時停止")
        page.wait_for_selector("text=積立は一時停止中です")
        assert page.evaluate("document.documentElement.scrollWidth") <= 390
        page.click(".avatar-btn")
        page.click("text=ログアウト")
        page.wait_for_selector("[name=password]")
        print("OK")
        browser.close()
    server.should_exit = True
    t.join()
