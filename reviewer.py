import asyncio
from contextlib import suppress
import json
import logging
import os
from pathlib import Path
import re
import signal
import tomllib

from config import AnalysisError

logger = logging.getLogger(__name__)
MAX_STDERR_BYTES = 65536
MAX_STDERR_LOG_CHARS = 500
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_SPACE_RE = re.compile(r"\s+")
_BEARER_RE = re.compile(r"(?i)bearer\s+\S+")
_KV_SECRET_RE = re.compile(r"(?i)(?:api[_-]?key|access[_-]?token|token|password|secret)\s*[:=]\s*\S+")
_URL_RE = re.compile(r"https?://\S+")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_WIN_PATH_RE = re.compile(r"""[A-Za-z]:\\[^\s"'<>|]+""")
_UNIX_PATH_RE = re.compile(r"/(?:[\w.\-]+/)+[\w.\-]+")


async def _read_bounded_stderr(stream, max_bytes=MAX_STDERR_BYTES) -> bytes:
    if stream is None:
        return b""
    buf = bytearray()
    while True:
        chunk = await stream.read(4096)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > max_bytes:
            del buf[:-max_bytes]
    return bytes(buf)


def _sanitize_stderr(raw: bytes) -> str:
    text = raw.decode("utf-8", errors="replace")
    lines = []
    for line in text.splitlines():
        cleaned = _CONTROL_RE.sub("", line)
        cleaned = _BEARER_RE.sub("<redacted>", cleaned)
        cleaned = _KV_SECRET_RE.sub("<redacted>", cleaned)
        cleaned = _URL_RE.sub("<url>", cleaned)
        cleaned = _EMAIL_RE.sub("<email>", cleaned)
        cleaned = _WIN_PATH_RE.sub("<path>", cleaned)
        cleaned = _UNIX_PATH_RE.sub("<path>", cleaned)
        cleaned = _SPACE_RE.sub(" ", cleaned).strip()
        if cleaned:
            lines.append(cleaned)
    joined = " | ".join(lines)
    if len(joined) > MAX_STDERR_LOG_CHARS:
        return "..." + joined[-(MAX_STDERR_LOG_CHARS - 3):]
    return joined


def prepare(cfg, directory, paipu, actor):
    source = directory / "paipu.json"
    result = directory / "review.json"
    if not all(p and Path(p).is_file() for p in
               (cfg.reviewer, cfg.mortal, cfg.config, cfg.model_path)):
        raise AnalysisError("ENGINE_CONFIG", "请检查 reviewer、Mortal、配置和权重文件路径。")
    # Mortal resolves relative paths against its working directory.
    cwd = Path(cfg.config).resolve().parent
    control = tomllib.loads(Path(cfg.config).read_text("utf-8"))["control"]
    if (cwd / control["state_file"]).resolve() != Path(cfg.model_path).resolve():
        raise AnalysisError("MODEL_PATH", "Mortal 配置中的 state_file 与模型路径不一致。")
    source.write_text(json.dumps(paipu, ensure_ascii=False), encoding="utf-8")
    args = [str(Path(cfg.reviewer).resolve()), "-e", "mortal",
            "--mortal-exe", str(Path(cfg.mortal).resolve()),
            "--mortal-cfg", str(Path(cfg.config).resolve()), "--show-rating",
            "--lang", "zh", "-a", str(actor), "-i", str(source),
            "-o", str(result), "--no-open", "--json"]
    return args, cwd, result


async def execute(args, cwd):
    process = await asyncio.create_subprocess_exec(
        *args, cwd=cwd, start_new_session=os.name != "nt",
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    stderr_task = asyncio.create_task(_read_bounded_stderr(process.stderr))
    try:
        returncode = await process.wait()
        if returncode:
            stderr_bytes = await stderr_task
            summary = _sanitize_stderr(stderr_bytes)
            logger.error("REVIEWER_EXIT returncode=%s stderr=%s", returncode, summary or "empty")
            raise AnalysisError("ENGINE_EXIT", "Mortal 分析失败，请检查牌谱及引擎配置。")
        await stderr_task
    finally:
        if process.returncode is None:
            try:
                if os.name == "nt":
                    killer = await asyncio.create_subprocess_exec(
                        "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
                        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
                    if await killer.wait() and process.returncode is None:
                        process.kill()
                else:
                    os.killpg(process.pid, signal.SIGKILL)
            except OSError:
                if process.returncode is None:
                    process.kill()
            await process.wait()
        if not stderr_task.done():
            stderr_task.cancel()
            with suppress(asyncio.CancelledError):
                await stderr_task


async def review(cfg, slots, directory, paipu, actor):
    import mikiri_reviewer
    import paipu_service

    mode = paipu_service.detect_game_mode(
        paipu.get("rule", {}) if isinstance(paipu, dict) else {},
        paipu.get("_mjai_rules", {}) if isinstance(paipu, dict) else {},
        ratingc=paipu.get("ratingc") if isinstance(paipu, dict) else None,
    )
    if mode in ("4p_east", "3p_south", "3p_east"):
        return await mikiri_reviewer.review_mikiri(cfg, slots, directory, paipu, actor, game_mode=mode)
    try:
        args, cwd, result = await asyncio.to_thread(prepare, cfg, directory, paipu, actor)
        async with slots, asyncio.timeout(cfg.reviewer_timeout):
            await execute(args, cwd)
        report = await asyncio.to_thread(result.read_text, "utf-8")
        return await asyncio.to_thread(json.loads, report)
    except TimeoutError:
        raise AnalysisError("ENGINE_TIMEOUT", "Mortal 分析超时，请稍后重试。")
    except (OSError, ValueError, KeyError, TypeError):
        raise AnalysisError("ENGINE_DATA", "无法启动引擎或读取复盘，请检查引擎配置和输出。")
