import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


class AnalysisError(Exception):
    """Only user-safe messages may be exposed through SSE."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True, repr=False)
class Settings:
    access_code: str = os.getenv("ACCESS_CODE", "")
    admin_token: str = os.getenv("ADMIN_TOKEN", "")
    default_daily_review_limit: int = int(os.getenv("DEFAULT_DAILY_REVIEW_LIMIT", "5"))
    default_daily_llm_limit: int = int(os.getenv("DEFAULT_DAILY_LLM_LIMIT", "20"))
    tensoul_url: str = os.getenv("TENSOUL_URL", "")
    username: str = os.getenv("TENSOUL_USERNAME", "")
    password: str = os.getenv("TENSOUL_PASSWORD", "")
    reviewer: str = os.getenv("MJAI_REVIEWER_BIN", "")
    mortal: str = os.getenv("MORTAL_EXE", "")
    config: str = os.getenv("MORTAL_CONFIG_PATH", "")
    model_path: str = os.getenv("MORTAL_MODEL_PATH", "")
    mikiri_cli: str = os.getenv("MIKIRI_CLI_BIN", "")
    mikiri_4p_model: str = os.getenv("MIKIRI_4P_MODEL_PATH", "")
    mikiri_3p_model: str = os.getenv("MIKIRI_3P_MODEL_PATH", "")
    mikiri_bot: str = os.getenv("MIKIRI_BOT", "C")
    mikiri_timeout: float = float(os.getenv("MIKIRI_TIMEOUT", "120"))
    llm_url: str = os.getenv("LLM_BASE_URL", "")
    llm_key: str = os.getenv("LLM_API_KEY", "")
    model: str = os.getenv("LLM_MODEL", "")
    threshold: float = float(os.getenv("MISTAKE_THRESHOLD", "0.5"))
    concurrency: int = int(os.getenv("MORTAL_CONCURRENCY", "2"))
    reviewer_timeout: float = float(os.getenv("REVIEWER_TIMEOUT", "120"))
    llm_timeout: float = float(os.getenv("LLM_TIMEOUT", "90"))
    vision_timeout: float = float(os.getenv("VISION_TIMEOUT", "25"))
    total_timeout: float = 270
    heartbeat: float = 5
    port: int = int(os.getenv("PORT", "8080"))
    storage_backend: str = os.getenv("STORAGE_BACKEND", "none")
    storage_dir: str = os.getenv("STORAGE_LOCAL_DIR", ".data/storage")
    gcp_project: str = os.getenv("GCP_PROJECT", os.getenv("GOOGLE_CLOUD_PROJECT", ""))
    firestore_collection: str = os.getenv("FIRESTORE_COLLECTION", "replays")
    firestore_mistakes_collection: str = os.getenv("FIRESTORE_MISTAKES_COLLECTION", "mistakes")
    firestore_profiles_collection: str = os.getenv("FIRESTORE_PROFILES_COLLECTION", "profiles")
    firestore_invites_collection: str = os.getenv("FIRESTORE_INVITES_COLLECTION", "invite_tokens")
    firestore_database: str = os.getenv("FIRESTORE_DATABASE", "(default)")
    gcs_bucket: str = os.getenv("GCS_REPLAY_BUCKET", "")
    gcs_prefix: str = os.getenv("GCS_REPLAY_PREFIX", "replays")
    amae_koromo_base_url: str = os.getenv(
        "AMAE_KOROMO_BASE_URL", "https://5-data.amae-koromo.com/api/v2/pl4"
    )
    profile_refresh_cooldown_sec: int = int(os.getenv("PROFILE_REFRESH_COOLDOWN_SEC", "3600"))
    friend_profile_cooldown_sec: int = int(os.getenv("FRIEND_PROFILE_COOLDOWN_SEC", "3600"))
    friend_profile_rebind_cooldown_sec: int = int(os.getenv("FRIEND_PROFILE_REBIND_COOLDOWN_SEC", "600"))
    friend_profile_rate_limit_per_min: int = int(os.getenv("FRIEND_PROFILE_RATE_LIMIT_PER_MIN", "3"))
    profile_http_timeout: float = float(os.getenv("PROFILE_HTTP_TIMEOUT", "12"))

    def __post_init__(self):
        if not 0 <= self.threshold <= 1 or self.concurrency not in (1, 2):
            raise ValueError("恶手阈值必须在 0 到 1 之间，并发数只能为 1 或 2")
        if not 0 <= self.default_daily_review_limit <= 1000:
            raise ValueError("DEFAULT_DAILY_REVIEW_LIMIT 必须在 0 到 1000 之间")
        if not 0 <= self.default_daily_llm_limit <= 5000:
            raise ValueError("DEFAULT_DAILY_LLM_LIMIT 必须在 0 到 5000 之间")
        if self.profile_refresh_cooldown_sec < 0:
            raise ValueError("PROFILE_REFRESH_COOLDOWN_SEC 不能为负数")
        if self.friend_profile_cooldown_sec < 0:
            raise ValueError("FRIEND_PROFILE_COOLDOWN_SEC 不能为负数")
        if self.friend_profile_rebind_cooldown_sec < 0:
            raise ValueError("FRIEND_PROFILE_REBIND_COOLDOWN_SEC 不能为负数")
        if self.friend_profile_rate_limit_per_min < 1:
            raise ValueError("FRIEND_PROFILE_RATE_LIMIT_PER_MIN 必须大于等于 1")
        if self.profile_http_timeout <= 0:
            raise ValueError("PROFILE_HTTP_TIMEOUT 必须大于 0")
        if self.vision_timeout <= 0:
            raise ValueError("VISION_TIMEOUT 必须大于 0")
        if self.mikiri_timeout <= 0:
            raise ValueError("MIKIRI_TIMEOUT 必须大于 0")
        bot = (self.mikiri_bot or "C").strip().upper()
        if bot not in ("A", "B", "C", "H"):
            raise ValueError("MIKIRI_BOT 仅支持 A、B、C 或 H")
        object.__setattr__(self, "mikiri_bot", bot)
        backend = self.storage_backend.strip().lower() or "none"
        if backend not in ("none", "local", "gcp"):
            raise ValueError("STORAGE_BACKEND 仅支持 none、local 或 gcp")
        object.__setattr__(self, "storage_backend", backend)
        for field in ("admin_token", "storage_dir", "gcp_project", "firestore_collection",
                      "firestore_mistakes_collection", "firestore_profiles_collection",
                      "firestore_invites_collection",
                      "firestore_database", "gcs_bucket", "gcs_prefix",
                      "amae_koromo_base_url", "mikiri_cli", "mikiri_4p_model",
                      "mikiri_3p_model"):
            object.__setattr__(self, field, getattr(self, field).strip())
