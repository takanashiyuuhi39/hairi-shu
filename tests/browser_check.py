"""Run separately with python -m tests.browser_check in a fresh process."""
import socket
import threading
from contextlib import closing

import uvicorn
from playwright.sync_api import sync_playwright

from tests.mock_app import LINK, app


def check_trainer(browser, url, width, height):
    page = browser.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page.set_default_timeout(5000)
    page.add_init_script("""localStorage.setItem('mahjong_coach_mistakes_v1', JSON.stringify([{
        mistake_id:'test', actor:0, last_actor:0, junme:5,
        tehai:'1m 2m 3m 4m 5m 6m 2p 3p 4p 5s 6s 7s E E'.split(' '),
        candidates:[{action:{type:'dahai',pai:'E'}}], expected:{type:'dahai',pai:'E'}
    }]))""")
    page.goto(url)
    page.click("#navTrainer")

    def hand(name, selector, count):
        row = page.locator("#trainerView " + selector)
        row.wait_for()
        page.evaluate("document.fonts.ready")
        row.scroll_into_view_if_needed()
        metrics = row.evaluate("""row => {
            const tiles = [...row.querySelectorAll('.tile')].map(t => t.getBoundingClientRect());
            const bounds = row.getBoundingClientRect();
            const small = [...document.querySelectorAll('button')].filter(b => {
                const r = b.getBoundingClientRect();
                if (!b.getClientRects().length) return false;
                if (b.matches('#trainerView .heqie-hand > .heqie-tile-btn')) return r.height < 48;
                return r.width < 44 || r.height < 44;
            });
            return {
                count:tiles.length, small:small.map(b => b.id || b.className),
                overflow:document.documentElement.scrollWidth > innerWidth || row.scrollWidth > row.clientWidth,
                fits:tiles.every((t,i) => t.width > 0 && t.left >= bounds.left - .5 &&
                    t.right <= bounds.right + .5 && (!i || t.left >= tiles[i-1].right) &&
                    Math.abs(t.top - tiles[0].top) <= 3.1 && Math.abs(t.height - t.width * 4/3) < 1),
                gap:tiles.at(-1).left - tiles.at(-2).right, width:tiles[0].width
            };
        }""")
        print(width, name, metrics)
        assert metrics["count"] == count and metrics["fits"] and not metrics["overflow"]
        assert not metrics["small"], metrics["small"]
        if name != "chinitsu":
            assert 6 <= metrics["gap"] <= 8
        page.screenshot(path=f".venv/trainer-{width}-{name}.png")

    hand("heqie", ".heqie-hand", 14)
    page.tap(".heqie-hand .is-last")
    page.wait_for_selector(".heqie-hand .is-last:is(.is-correct,.is-chosen-wrong)")
    tabs = page.locator(".trainer-pill")
    tabs.nth(1).click()
    hand("chinitsu", ".chinitsu-hand", 13)
    tabs.nth(2).click()
    page.click(".trainer-filter-btn")
    page.get_by_text("场况符番判定", exact=True).click()
    melds = page.locator(".score-prompt .meld-tile-group").count()
    hand("score", ".score-prompt .hand-row-single", 14 - 3 * melds)
    tabs.nth(3).click()
    hand("mistakes", ".turn-table .heqie-hand", 14)
    page.context.close()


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
            for width, height in ((360, 800), (390, 844)):
                check_trainer(browser, f"http://127.0.0.1:{sock.getsockname()[1]}", width, height)
            for width in (390, 1280):
                check(browser, f"http://127.0.0.1:{sock.getsockname()[1]}", width)
            browser.close()
        finally:
            server.should_exit = True
            worker.join(timeout=5)
