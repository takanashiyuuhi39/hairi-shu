"""Local-only UI demo: python -m uvicorn tests.mock_app:app --host 127.0.0.1"""
import asyncio
import json
from pathlib import Path

import app as backend
import llm_coach
from config import Settings

FIXTURES = Path(__file__).parent / "fixtures"
LINK = "https://game.maj-soul.com/1/?paipu=240101-12345678-1234-1234-1234-123456789abc_a123_2"


def sample(name):
    return json.loads((FIXTURES / f"{name}.json").read_text("utf-8"))


async def download(*args):
    await asyncio.sleep(.15)
    return sample("paipu")


async def review(*args):
    await asyncio.sleep(.3)
    return sample("review")


async def generate(cfg, messages):
    await asyncio.sleep(.15)
    return "## 离线演示报告\n\n这是一份模拟牌谱，仅用于验证页面。\n\n### 训练建议\n\n- 先看场况，再决定攻守。\n- 复查本局的关键选择。"


async def coach(cfg, report, paipu):
    return await llm_coach.coach(cfg, report, paipu, generate=generate)


app = backend.create_app(Settings(access_code="demo"), (download, review, coach))
