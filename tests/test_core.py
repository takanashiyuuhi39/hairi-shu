import asyncio
import json
from pathlib import Path
import sys
from unittest.mock import AsyncMock

import httpx
import pytest

import app
import llm_coach as coach
import paipu_service as paipu
import reviewer
from config import AnalysisError, Settings

LINK = "https://game.maj-soul.com/1/?paipu=240101-12345678-1234-1234-1234-123456789abc_a123_2"


def sample(name="review"):
    return json.loads((Path(__file__).parent / "fixtures" / (name + ".json")).read_text("utf-8"))


@pytest.mark.parametrize("domain", ["game.maj-soul.com", "mahjongsoul.game.yostar.com",
                                    "game.mahjongsoul.com", "game.mahjongsoul.yostar.jp"])
def test_link(domain):
    url = LINK.replace("game.maj-soul.com", domain)
    assert paipu.parse_link("雀魂牌谱：" + url + "。")[1].endswith("_a123_2")


@pytest.mark.parametrize("rule,code", [("三古役南喰赤", "RULE"), ("玉の間東", "RULE"),
                                       ("友人戦南", "RULE")])
def test_rules(rule, code):
    data = sample("paipu")
    assert paipu.resolve_actor(data, None) == 0
    assert paipu.resolve_actor(data, 2) == 2
    data["rule"]["disp"] = rule
    with pytest.raises(AnalysisError) as exc:
        paipu.resolve_actor(data, 0)
    assert exc.value.code == code


@pytest.mark.parametrize("label", ["玉の間東喰赤", "天外有天 東喰赤", "Mode 501 東喰赤",
                                   "友人戦東喰赤", "Gold Room East Red Fives"])
def test_standard_east(label):
    data = sample("paipu")
    data["rule"]["disp"] = label
    assert paipu.detect_game_mode(data["rule"], data.get("_mjai_rules", {})) == "4p_east"
    assert paipu.resolve_game_mode(data) == "4p_east"
    data["_mjai_rules"] = {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}
    assert paipu.detect_game_mode(data["rule"], data["_mjai_rules"]) == "4p_east"
    assert paipu.resolve_actor(data, 1) == 1
    assert not paipu.standard_hanchan(data["rule"], data["_mjai_rules"])


@pytest.mark.parametrize("label,details", [
    ("玉の間東喰赤", {"mode": 2, "special": [], "dora_count": 3, "init_point": 25000}),
    ("玉の間南喰赤", {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}),
    ("古役 東喰赤", {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}),
    ("玉の間東喰赤", {"mode": 1, "special": ["open_guyi"], "dora_count": 3, "init_point": 25000}),
    ("玉の間東喰赤", {"mode": 1, "special": [], "dora_count": 3, "init_point": 30000}),
])
def test_east_south_mode_cross_checks(label, details):
    data = sample("paipu")
    data["rule"]["disp"] = label
    data["_mjai_rules"] = details
    with pytest.raises(AnalysisError) as exc:
        paipu.resolve_actor(data, 0)
    assert exc.value.code == "RULE"


def test_east_variant_red_count():
    data = sample("paipu")
    data["rule"] = {"disp": "玉の間東喰赤", "aka51": 2, "aka52": 1, "aka53": 1}
    with pytest.raises(AnalysisError) as exc:
        paipu.resolve_actor(data, 0)
    assert exc.value.code == "RULE"


def test_east_coach_summary_and_south_in_context():
    data = sample()
    data["game_length"] = "tonpuusen"
    data["mjai_log"][1]["bakaze"] = "S"
    data["mjai_log"][1]["kyoku"] = 1
    data["review"]["kyokus"][0]["kyoku"] = 4
    top, count = coach.extract_mistakes(data)
    assert top and top[0]["局"] == "南1局" and top[0]["自风"] == "东"
    log = sample("paipu")
    log["rule"]["disp"] = "玉の間東喰赤"
    log["_mjai_rules"] = {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}
    stats = coach.extract_summary(data, log, count, .5)
    assert stats["game_mode"] == "4p_east"
    prompt = coach.build_coach_prompt(stats, top)
    assert "四东（东风场，东4局为All-Last）" in prompt[1]["content"]


@pytest.mark.parametrize("label", ["天外有天 南喰赤", "Mode 502 南喰赤", "Mode 503 南喰赤",
                                   "友人戦南喰赤", "新房间南喰赤", "Gold Room South Red Fives"])
def test_standard_hanchan(label):
    data = sample("paipu")
    data["rule"]["disp"] = label
    assert paipu.resolve_actor(data, None) == 0
    data["_mjai_rules"] = {"mode": 2, "special": [], "dora_count": 3, "init_point": 25000}
    assert paipu.resolve_actor(data, 3) == 3


@pytest.mark.parametrize("details", [{"special": ["guyi_mode"]}, {"special": ["xuezhandaodi"]},
                                     {"mode": 11}, {"dora_count": 4}, {"init_point": 30000}])
def test_variant_metadata_overrides_label(details):
    data = sample("paipu")
    data["rule"]["disp"] = "天外有天 南喰赤"
    data["_mjai_rules"] = details
    with pytest.raises(AnalysisError, match="特殊规则"):
        paipu.resolve_actor(data, None)


@pytest.mark.parametrize("rule", [{"disp": "古役 南喰赤"}, {"disp": "Mode 504 南喰"},
                                  {"disp": "Mode 502 南喰赤", "aka52": 2},
                                  {"disp": "Mode 505 南喰赤", "guyi_mode": 1}])
def test_variant_label_or_red_count(rule):
    data = sample("paipu")
    data["rule"] = rule
    with pytest.raises(AnalysisError, match="特殊规则"):
        paipu.resolve_actor(data, None)


def test_summary_and_top_six():
    data = sample()
    top, count = coach.extract_mistakes(data)
    assert [item["巡目"] for item in top] == [2, 6, 5, 8, 3, 4]
    assert count == 4 and coach.extract_mistakes(data, .85)[1] == 1
    log = sample("paipu")
    log["sc"] = [27000, 0, 27000, 0, 28000, 0, 18000, 0]
    stats = coach.extract_summary(data, log, count, .5)
    assert stats["rank"] == 2 and stats["score"] == 27000
    assert stats["match_rate"] == 10/18 and stats["mistake_rate"] == 4/18
    assert stats["rating"] != stats["match_rate"]
    for item in top:
        assert item["自风"] == "东" and len(item["手牌"]) == 14
    assert "tehais" not in str(coach.build_coach_prompt(stats, top))


def test_context_and_bad_entries():
    data = sample()
    entries = data["review"]["kyokus"][0]["entries"]
    entries[0]["actual_index"] = -1
    entries[1]["details"][0]["q_value"] = float("nan")
    entries[3]["details"] = []
    data["mjai_log"][11:11] = [{"type": "reach_accepted", "actor": 2},
                                {"type": "dora", "dora_marker": "5mr"}]
    top, _ = coach.extract_mistakes(data)
    assert len(top) == 5
    assert all(x["各家点数"][2] == 24000 and x["宝牌指示牌"][-1] == "5mr" for x in top)
    entries[1]["details"][0]["q_value"] = .5
    first = coach.extract_mistakes(data)[0][0]
    assert first["各家点数"][2] == 25000 and len(first["宝牌指示牌"]) == 1
    for entry in entries:
        entry["is_equal"] = True
    assert coach.extract_mistakes(data) == ([], 0)


@pytest.mark.parametrize("room,expected_mode", [
    ("玉の間南喰赤", "4p_south"),
    ("天外有天 南喰赤", "4p_south"),
    ("Mode 502 南喰赤", "4p_south"),
])
def test_stream(monkeypatch, tmp_path, room, expected_mode):
    monkeypatch.setattr(app, "TASK_ROOT", tmp_path)
    cfg = Settings(access_code="test", heartbeat=.01, tensoul_url="https://mock.test",
                   llm_key="fake", llm_url="https://mock.test/v1", model="test")
    server = app.create_app(cfg)
    real_client = httpx.AsyncClient
    def respond(request):
        if request.url.path == "/convert":
            assert request.url.params["id"].endswith("_a123_2")
            data = sample("paipu")
            data["rule"]["disp"] = room
            return httpx.Response(200, json=data)
        assert request.url.path == "/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer fake"
        assert len(json.loads(request.content)["messages"]) == 2
        return httpx.Response(200, json={"choices": [{"message": {"content": "# 报告"}}]})
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(
        transport=httpx.MockTransport(respond), **kw))
    def prepare(cfg, directory, data, actor):
        result = directory / "review.json"
        result.write_text(json.dumps(sample()), "utf-8")
        return [sys.executable, "-c", "import time; time.sleep(.05)"], directory, result
    monkeypatch.setattr(reviewer, "prepare", prepare)

    async def check():
        async with server.router.lifespan_context(server), real_client(
                transport=httpx.ASGITransport(app=server), base_url="http://test") as client:
            assert (await client.get("/api/verify")).status_code == 401
            assert (await client.post("/api/analyze")).status_code == 401
            client.headers["X-Access-Code"] = "test"
            assert (await client.get("/api/verify")).status_code == 200
            assert "INVALID_LINK" in (await client.post("/api/analyze", json={})).text
            res = await client.post("/api/analyze", json={"url": LINK})
            assert res.headers["content-type"].startswith("text/event-stream")
            assert ": heartbeat" in res.text
            frames = [f.split("\n") for f in res.text.split("\n\n") if f.startswith("event:")]
            assert [x[0] for x in frames[:3]] == ["event: progress"]*3
            done = json.loads(frames[-1][1][6:])
            assert done["coach_markdown"] == "# 报告"
            assert done["game_mode"] == expected_mode
            assert done["cached"] is False
            raw = "".join(json.loads(f[1][6:])["chunk"] for f in frames if f[0] == "event: review")
            assert json.loads(raw) == sample()
            assert not list(tmp_path.iterdir())
    asyncio.run(check())


def test_concurrency(monkeypatch, tmp_path):
    current = peak = 0
    async def fake(*args):
        nonlocal current, peak
        current += 1
        peak = max(current, peak)
        await asyncio.sleep(.03)
        current -= 1
    monkeypatch.setattr(reviewer, "execute", fake)
    monkeypatch.setattr(reviewer, "prepare", lambda *args: (
        [], tmp_path, Path(__file__).parent / "fixtures/review.json"))
    async def run():
        slots = asyncio.Semaphore(2)
        await asyncio.gather(*(reviewer.review(Settings(), slots, tmp_path, {}, 0) for _ in range(6)))
    asyncio.run(run())
    assert peak == 2


@pytest.mark.parametrize("disconnect", [False, True])
def test_abort(monkeypatch, tmp_path, disconnect):
    monkeypatch.setattr(app, "TASK_ROOT", tmp_path)
    cancelled = []
    async def slow(*args):
        try:
            await asyncio.sleep(60)
        finally:
            cancelled.append(True)
    monkeypatch.setattr(paipu, "download", slow)
    async def run():
        stream = app.stream(Settings(total_timeout=.06, heartbeat=.01), None, {"url": LINK})
        await anext(stream)
        assert "heartbeat" in await anext(stream)
        if disconnect:
            await stream.aclose()
        else:
            assert "TIMEOUT" in "".join([x async for x in stream])
    asyncio.run(run())
    assert cancelled and not list(tmp_path.iterdir())


def test_llm_config_trim(monkeypatch):
    response = httpx.Response(200, request=httpx.Request("POST", "https://test"),
                              json={"choices": [{"message": {"content": " report "}}]})
    post = AsyncMock(return_value=response)
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    cfg = Settings(llm_url=" https://test/v1/\r\n", llm_key="\tsecret \n", model=" m\t")
    assert asyncio.run(coach.generate_coach_report(cfg, [])) == "report"
    post.assert_awaited_once_with("https://test/v1/chat/completions",
                                  headers={"Authorization": "Bearer secret"},
                                  json={"model": "m", "messages": []})


@pytest.mark.parametrize("field", ["llm_key", "llm_url", "model"])
def test_blank_llm_config(field, monkeypatch):
    cfg = dict(llm_url="https://test", llm_key="secret", model="m")
    cfg[field] = " \t\n"
    post = AsyncMock()
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    with pytest.raises(AnalysisError) as exc:
        asyncio.run(coach.generate_coach_report(Settings(**cfg), []))
    assert exc.value.code == "LLM_CONFIG"
    post.assert_not_awaited()


@pytest.mark.parametrize("status,body,kind,summary", [
    (401, {"error": {"status": "UNAUTHENTICATED", "message": "Bearer private-key"}},
     "HTTPStatusError", "provider_error/UNAUTHENTICATED"),
    (200, {"error": {"status": "private-key"}}, "ValueError", "provider_error"),
    (200, {"choices": []}, "IndexError", "empty_choices"),
    (200, {"choices": [{"message": {"content": " "}, "finish_reason": "content_filter"}]},
     "ValueError", "empty_content finish_reason=content_filter"),
    (200, {"choices": [{"message": {}, "finish_reason": "private-key"}]},
     "KeyError", "missing_or_invalid_content finish_reason=unknown"),
    (200, None, "JSONDecodeError", "invalid_json"),
])
def test_llm_safe_log(status, body, kind, summary, monkeypatch, caplog):
    request = httpx.Request("POST", "https://test/?key=private-key",
                            headers={"Authorization": "Bearer private-key"})
    raw = json.dumps(body) if body else "Authorization: Bearer private-key"
    response = httpx.Response(status, request=request, text=raw)
    monkeypatch.setattr(httpx.AsyncClient, "post", AsyncMock(return_value=response))
    cfg = Settings(llm_url="https://test", llm_key="private-key", model="m")
    with pytest.raises(AnalysisError) as exc:
        asyncio.run(coach.generate_coach_report(cfg, []))
    assert exc.value.code == "LLM_FAILED"
    assert f"exception={kind} http_status={status} response={summary}" in caplog.text
    for value in ("private-key", "Authorization", "Bearer", "https://test"):
        assert value not in caplog.text + str(exc.value)


def test_llm_timeout(monkeypatch, caplog):
    monkeypatch.setattr(httpx.AsyncClient, "post", AsyncMock(side_effect=httpx.ReadTimeout("private-key")))
    with pytest.raises(AnalysisError) as exc:
        asyncio.run(coach.coach(Settings(llm_url="http://test", llm_key="x", model="m"),
                                sample(), sample("paipu")))
    assert exc.value.code == "LLM_TIMEOUT" and exc.value.extra["summary"]["score"] == 25000
    assert "exception=ReadTimeout http_status=none response=no_response" in caplog.text
    assert "private-key" not in caplog.text


def test_prepare(tmp_path):
    weights = tmp_path / "model.pth"
    weights.touch()
    config = tmp_path / "mortal.toml"
    config.write_text('[control]\nstate_file="model.pth"\n', "utf-8")
    cfg = Settings(reviewer=sys.executable, mortal=sys.executable, model_path=str(weights),
                   config=str(config))
    args, cwd, output = reviewer.prepare(cfg, tmp_path, sample("paipu"), 2)
    assert cwd == tmp_path and output == tmp_path / "review.json"
    assert args[args.index("-a")+1] == "2" and "--json" in args
    assert json.loads((tmp_path / "paipu.json").read_text("utf-8")) == sample("paipu")


def test_subprocess_cancel(tmp_path):
    async def run():
        task = asyncio.create_task(reviewer.execute([
            sys.executable, "-c", "from pathlib import Path; import time; "
            "Path('ready').touch(); time.sleep(.7); Path('leaked').touch()"], tmp_path))
        async with asyncio.timeout(5):
            while not (tmp_path / "ready").exists():
                await asyncio.sleep(.01)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        await asyncio.sleep(.8)
        assert not (tmp_path / "leaked").exists()
    asyncio.run(run())

def test_stream_routes_east_and_degrades_when_mikiri_missing(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "TASK_ROOT", tmp_path)
    cfg = Settings(access_code="test", heartbeat=.01, mikiri_cli="", mikiri_4p_model="")
    east = sample("paipu")
    east["rule"]["disp"] = "玉の間東喰赤"
    east["_mjai_rules"] = {"mode": 1, "special": [], "dora_count": 3, "init_point": 25000}
    download = AsyncMock(return_value=east)
    coach_mock = AsyncMock()
    server = app.create_app(cfg, services=(download, reviewer.review, coach_mock))

    async def check():
        async with server.router.lifespan_context(server), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=server), base_url="http://test",
            headers={"X-Access-Code": "test"},
        ) as client:
            res = await client.post("/api/analyze", json={"url": LINK})
            frames = [f.split("\n") for f in res.text.split("\n\n") if f.startswith("event:")]
            err = json.loads(frames[-1][1][6:])
            assert frames[-1][0] == "event: error"
            assert err["code"] == "ENGINE_CONFIG"
            assert "Mikiri" in err["message"]
            coach_mock.assert_not_awaited()

    asyncio.run(check())


def test_reviewer_logs_sanitized_truncated_stderr(tmp_path, caplog):
    script = (
        "import sys;"
        "sys.stderr.write(('noisy progress line\\n' * 3800) + "
        "'path=C:\\\\Users\\\\secret\\\\file.txt /tmp/mjai_tasks/abc/paipu.json "
        "https://secret.example/?key=abc user@example.com Bearer tok123 password=mysecret\\n"
        "Error: Mortal supports hanchan games only\\n');"
        "sys.exit(1)"
    )
    with pytest.raises(AnalysisError) as exc:
        asyncio.run(reviewer.execute([sys.executable, "-c", script], tmp_path))
    assert exc.value.code == "ENGINE_EXIT"
    assert str(exc.value) == "Mortal 分析失败，请检查牌谱及引擎配置。"
    assert "REVIEWER_EXIT returncode=1" in caplog.text
    assert "Mortal supports hanchan games only" in caplog.text
    rec = next(r for r in caplog.records if "REVIEWER_EXIT" in r.getMessage())
    logged_stderr = rec.getMessage().split("stderr=", 1)[1]
    assert len(logged_stderr) <= reviewer.MAX_STDERR_LOG_CHARS
    for forbidden in (
        "tok123", "mysecret", "secret.example", "user@example.com",
        r"C:\Users\secret", "/tmp/mjai_tasks/abc/paipu.json",
    ):
        assert forbidden not in caplog.text + str(exc.value)


def test_pack_cloud_run_zip_permissions_and_hygiene(tmp_path):
    import zipfile
    from deploy.pack_cloud_run import build_zip

    out, names = build_zip(output=tmp_path / "test.zip")
    assert out.is_file()
    for required in (
        "app.py", "mikiri_reviewer.py", "profile_service.py", "storage.py",
        "static/tiles.js", "static/review_parser.js",
        "static/turn_view.js", "static/heqie_engine.js", "static/heqie_view.js",
        "static/profile_view.js",
        "static/manifest.webmanifest", "static/sw.js", "static/tiles/LICENSE",
        "static/tiles/Man5-Dora.svg", "static/tiles/Back.svg",
    ):
        assert required in names
    assert sum(1 for n in names if n.startswith("static/tiles/") and n.endswith(".svg")) == 39
    with zipfile.ZipFile(out, "r") as zf:
        for info in zf.infolist():
            assert info.create_system == 3
            perm = (info.external_attr >> 16) & 0o777
            if info.filename.endswith(".sh"):
                assert perm == 0o755
                assert b"\r\n" not in zf.read(info.filename)
            else:
                assert perm == 0o644


def test_container_credential_isolation():
    from deploy.start import service_envs

    pair = dict(MJS_ACCOUNT="user", MJS_PASSWORD="secret", MJS_BASE="https://game.maj-soul.com/1")
    for auth in [pair, {"ACCESS_TOKEN": "test"}]:
        node, api = service_envs(dict(auth, LLM_API_KEY="llm", ACCESS_CODE="demo"))
        assert node == auth
        assert api == {"LLM_API_KEY": "llm", "ACCESS_CODE": "demo"}
    for bad in [{}, dict(pair, ACCESS_TOKEN="test"), dict(pair, MJS_ACCOUNT=""),
                dict(pair, MJS_BASE="https://example.com")]:
        with pytest.raises(SystemExit):
            service_envs(bad)
