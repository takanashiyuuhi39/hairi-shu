"""Build dist/mahjong-cloud-run.zip with explicit Unix permissions and hygiene gates."""
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DEPLOY_FILES = [
    ".dockerignore",
    ".env.example",
    ".gcloudignore",
    "DEPLOY_CLOUD_RUN.md",
    "Dockerfile",
    "LICENSE",
    "app.py",
    "config.py",
    "index.html",
    "llm_coach.py",
    "mikiri_reviewer.py",
    "paipu_service.py",
    "profile_service.py",
    "requirements.txt",
    "reviewer.py",
    "storage.py",
    "deploy/cloud_shell_deploy.sh",
    "deploy/cloud_shell_resume.sh",
    "deploy/config.toml",
    "deploy/package-lock.json",
    "deploy/package.json",
    "deploy/prepare.cjs",
    "deploy/server.cjs",
    "deploy/start.py",
    "deploy/test-cn.ps1",
    "deploy/webgl_version.py",
    "static/icon-192.png",
    "static/icon-512.png",
    "static/icon.svg",
    "static/index.css",
    "static/index.js",
    "static/icons.js",
    "static/charts.js",
    "static/manifest.json",
    "static/manifest.webmanifest",
    "static/storage.js",
    "static/sw.js",
    "static/tiles.js",
    "static/review_parser.js",
    "static/replay_timeline.js",
    "static/turn_view.js",
    "static/heqie_engine.js",
    "static/heqie_bank.js",
    "static/chinitsu_engine.js",
    "static/score_engine.js",
    "static/training_stats.js",
    "static/sm2.js",
    "static/heqie_view.js",
    "static/profile_view.js",
    "static/guide_data.js",
    "static/guide_view.js",
    "static/admin_view.js",
    "static/home_view.js",
    "static/app_shell.js",
    "static/app_shell.css",
    "static/fonts/display.LICENSE",
    "static/fonts/display.woff2",
    "static/fonts/maru.LICENSE",
    "static/fonts/maru.woff2",
    "static/fonts/round.LICENSE",
    "static/fonts/round.woff2",
    "static/about_view.js",
    "static/hairi_card.css",
    "static/hairi_card.js",
    "static/hairi_card_data.js",
    "static/hairi_card_render.js",
    "static/photo_score_view.js",
    "static/clipboard_guard.js",
    "static/trainer_filters.js",
    "static/tiles/LICENSE",
    "static/tiles/Back.svg",
    "static/tiles/Chun.svg",
    "static/tiles/Front.svg",
    "static/tiles/Haku.svg",
    "static/tiles/Hatsu.svg",
    "static/tiles/Man1.svg",
    "static/tiles/Man2.svg",
    "static/tiles/Man3.svg",
    "static/tiles/Man4.svg",
    "static/tiles/Man5-Dora.svg",
    "static/tiles/Man5.svg",
    "static/tiles/Man6.svg",
    "static/tiles/Man7.svg",
    "static/tiles/Man8.svg",
    "static/tiles/Man9.svg",
    "static/tiles/Nan.svg",
    "static/tiles/Pei.svg",
    "static/tiles/Pin1.svg",
    "static/tiles/Pin2.svg",
    "static/tiles/Pin3.svg",
    "static/tiles/Pin4.svg",
    "static/tiles/Pin5-Dora.svg",
    "static/tiles/Pin5.svg",
    "static/tiles/Pin6.svg",
    "static/tiles/Pin7.svg",
    "static/tiles/Pin8.svg",
    "static/tiles/Pin9.svg",
    "static/tiles/Shaa.svg",
    "static/tiles/Sou1.svg",
    "static/tiles/Sou2.svg",
    "static/tiles/Sou3.svg",
    "static/tiles/Sou4.svg",
    "static/tiles/Sou5-Dora.svg",
    "static/tiles/Sou5.svg",
    "static/tiles/Sou6.svg",
    "static/tiles/Sou7.svg",
    "static/tiles/Sou8.svg",
    "static/tiles/Sou9.svg",
    "static/tiles/Ton.svg",
    "static/tiles_png/tiles_sprite.png",
    "static/vendor/dompurify.LICENSE",
    "static/vendor/i18next.LICENSE",
    "static/vendor/i18next.min.js",
    "static/vendor/marked.LICENSE",
    "static/vendor/marked.min.js",
    "static/vendor/purify.min.js",
    "static/vendor/qrcode.min.js",
    "static/vendor/qrcode.LICENSE",
    "tests/tensoul.test.cjs",
]
FORBIDDEN_TOKENS = (
    ".git/",
    ".venv/",
    ".data/",
    "__pycache__/",
    ".pth",
    ".safetensors",
    ".key",
    ".pem",
    "secrets/",
    "credentials",
    ".tmp",
)


def _check_safe_path(rel: str) -> None:
    low = rel.lower()
    if any(tok in low for tok in FORBIDDEN_TOKENS):
        raise ValueError(f"Forbidden entry in deployment zip: {rel}")
    if low.endswith(".env") or ("/.env" in low and not low.endswith(".env.example")):
        raise ValueError(f"Environment file forbidden in deployment zip: {rel}")


def build_zip(root: Path = ROOT, output: Path | None = None) -> tuple[Path, list[str]]:
    target = Path(output) if output is not None else root / "dist" / "mahjong-cloud-run.zip"
    target.parent.mkdir(parents=True, exist_ok=True)
    ordered = sorted(DEPLOY_FILES)

    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in ordered:
            _check_safe_path(rel)
            src = root / rel
            if not src.is_file():
                raise FileNotFoundError(f"Missing deployment file: {rel}")
            data = src.read_bytes()
            if rel.endswith(".sh") and b"\r\n" in data:
                raise ValueError(f"CRLF line ending found in shell script: {rel}")
            info = zipfile.ZipInfo(rel)
            info.create_system = 3  # Unix permissions preserved by Cloud Shell unzip
            info.compress_type = zipfile.ZIP_DEFLATED
            mode = 0o100755 if rel.endswith(".sh") else 0o100644
            info.external_attr = mode << 16
            zf.writestr(info, data)

    with zipfile.ZipFile(target, "r") as zf:
        infos = zf.infolist()
        for info in infos:
            _check_safe_path(info.filename)
            if info.create_system != 3:
                raise ValueError(f"Unexpected create_system for {info.filename}: {info.create_system}")
            perm = (info.external_attr >> 16) & 0o777
            expected_perm = 0o755 if info.filename.endswith(".sh") else 0o644
            if perm != expected_perm or not (perm & 0o004):
                raise ValueError(f"Unexpected permission {oct(perm)} for {info.filename}")
        names = [info.filename for info in infos]

    return target, names


def main() -> None:
    target, names = build_zip()
    size = target.stat().st_size
    print(f"ZIP_PATH: {target}")
    print(f"ZIP_SIZE_BYTES: {size} ({size / 1024:.1f} KiB)")
    print(f"FILE_COUNT: {len(names)}")


if __name__ == "__main__":
    main()
