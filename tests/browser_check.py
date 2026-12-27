"""Run separately with python -m tests.browser_check in a fresh process."""
import socket
import threading
from contextlib import closing

import uvicorn
from playwright.sync_api import sync_playwright

from tests.mock_app import LINK, app


def check(browser, url, width):
    page = browser.new_page(viewport={"width": width, "height": 844})
    page.set_default_timeout(5000)
    errors = []
    page.context.on("response", lambda r: errors.append(r.url) if r.status >= 400 and
                    not r.url.endswith("/api/verify") else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.fill("#code", "demo")
    page.click("#login button")
    page.wait_for_selector("#gate", state="hidden")
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    page.screenshot(path=f".venv/home-{width}.png", full_page=True)
    page.click("#navReview")
    page.fill("#url", "雀魂牌谱：" + LINK + "。")
    page.click("#submit")
    page.wait_for_selector("#progress")
    page.wait_for_selector("#report")
    assert "离线演示" in page.inner_text("#markdown")
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    page.screenshot(path=f".venv/result-{width}.png", full_page=True)
    assert "mjai_log" not in page.evaluate("JSON.stringify(localStorage)")
    assert page.evaluate("""async () => {
        const {save, historyRecords} = await import('/static/storage.js');
        const saved = historyRecords();
        const many = Array.from({length: 33}, (_, i) => ({...saved[0], id: String(i)}));
        save(many);
        const limited = historyRecords();
        save(saved);
        return limited.length === 30 && limited.at(-1).id === '29';
    }""")
    if width > 1000:
        with page.context.expect_page() as popup:
            page.click("#gui")
        gui = popup.value
        gui.on("pageerror", lambda e: errors.append(str(e)))
        gui.on("console", lambda msg: print(msg.text[:180]) if msg.type == "error" else None)
        gui.on("dialog", lambda dialog: (errors.append(dialog.message), dialog.dismiss()))
        gui.wait_for_load_state()
        gui.wait_for_timeout(900)
        gui.screenshot(path=".venv/gui.png")
        print("GUI", gui.inner_text("body")[:150], errors)
        assert gui.locator(".hand-closed-p0").first.inner_html()
        gui.close()
    page.reload()
    page.wait_for_selector(".record")
    page.context.set_offline(True)
    page.click(".record")
    assert "离线演示" in page.inner_text("#markdown") and page.is_disabled("#gui")
    page.click(".remove")
    assert not page.locator(".record").count()
    assert not errors, errors
    page.context.close()
    print(width, "passed")


if __name__ == "__main__":
    with closing(socket.socket()) as sock, sync_playwright() as pw:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            browser = pw.chromium.launch(channel="msedge")
            for width in (390, 1280):
                check(browser, f"http://127.0.0.1:{sock.getsockname()[1]}", width)
            browser.close()
        finally:
            server.should_exit = True
            worker.join(timeout=5)
