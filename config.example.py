"""本地开发配置示例。真实密钥只放在 .env 或环境变量中。"""
from config import Settings

settings = Settings(
    tensoul_url="http://127.0.0.1:3000/convert",
    concurrency=2,
    threshold=0.5,
)
