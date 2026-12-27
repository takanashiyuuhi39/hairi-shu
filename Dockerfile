# syntax=docker/dockerfile:1
FROM rust:1.92-bookworm AS sources
WORKDIR /src
# Fetch immutable commits without retaining credentials or .git directories.
RUN set -eu; fetch() { \
      git init -q "$2"; git -C "$2" fetch --depth 1 "https://github.com/$1.git" "$3"; \
      git -C "$2" checkout --detach FETCH_HEAD; test "$(git -C "$2" rev-parse HEAD)" = "$3"; \
      rm -rf "$2/.git"; \
    }; \
    fetch Equim-chan/mjai-reviewer reviewer 2dc5ec5c8b28517cfb45f57eb21536d9a8f67aa9; \
    fetch Equim-chan/Mortal Mortal 0cff2b52982be5b1163aa9a62fb01f03ce91e0d2; \
    fetch Equim-chan/tensoul tensoul f840fae039b52e7af8afa436fd1a2808eb20bc80; \
    fetch killerducky/killer_mortal_gui ui 9f85c6ba7c554ad5957ed01e1dc36c7f3064ce40
RUN set -eu; \
    curl -fsSL --retry 3 "https://github.com/nanomena/mikiri/releases/download/v2613/Mikiri-2613-linux-x64.tar.gz" -o /tmp/mikiri.tar.gz; \
    printf '%s  %s\n' "bbd58d94ea675232cae944ce02168373617f325cd076e45f50e37cdbdc224d81" "/tmp/mikiri.tar.gz" | sha256sum -c -; \
    mkdir -p /src/mikiri; \
    tar -xzf /tmp/mikiri.tar.gz --strip-components=1 -C /src/mikiri; \
    rm -f /tmp/mikiri.tar.gz; \
    chmod -R a+rX /src/mikiri && chmod 755 /src/mikiri/mikiri-cli

FROM sources AS native
RUN apt-get update && apt-get install -y --no-install-recommends python3-dev pkg-config libssl-dev
# Both bookworm Python and the final Python image use the CPython 3.11 ABI.
ENV PYO3_PYTHON=/usr/bin/python3 CARGO_BUILD_JOBS=2 CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_DEBUG=0
RUN cd reviewer && cargo build --release --locked --bin mjai-reviewer
# Only the Python extension is needed. Skip standalone tools such as validate_logs.
RUN cd Mortal && cargo build --release --locked -p libriichi --lib

FROM node:22-bookworm-slim AS tensoul
WORKDIR /opt/tensoul
COPY deploy/package.json deploy/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --from=sources /src/tensoul/client.js /src/tensoul/server_config.js /src/tensoul/config.example.js /src/tensoul/convert.js /src/tensoul/data.json /src/tensoul/deobfuse.js /src/tensoul/LICENSE ./
COPY deploy/prepare.cjs deploy/server.cjs deploy/webgl_version.py ./
RUN node prepare.cjs && node -e "require('./client'); require('./server.cjs')"

FROM python:3.11-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 RAYON_NUM_THREADS=1 PORT=8080 \
    MJAI_REVIEWER_BIN=/usr/local/bin/mjai-reviewer MORTAL_EXE=/usr/local/bin/mortal \
    MORTAL_CONFIG_PATH=/opt/mortal/config.toml MORTAL_MODEL_PATH=/models/mortal.pth \
    MIKIRI_CLI_BIN=/opt/mikiri/mikiri-cli MIKIRI_4P_MODEL_PATH=/models/riichi-4p-2613.safetensors \
    MIKIRI_3P_MODEL_PATH=/models/riichi-3p-2613.safetensors MIKIRI_BOT=C TENSOUL_URL=http://127.0.0.1:2563/convert
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libgomp1 libstdc++6 libssl3 tini && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 coach && mkdir /models
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu 'torch==2.10.0+cpu' \
    && pip install --no-cache-dir -r requirements.txt numpy==1.26.4 toml==0.10.2 tqdm tensorboard UnityPy==1.25.4 \
    && pip check
COPY --from=native /src/reviewer/target/release/mjai-reviewer /usr/local/bin/
COPY --from=native /src/Mortal/target/release/libriichi.so /opt/mortal/libriichi.so
COPY --from=sources /src/Mortal/mortal/ /opt/mortal/
COPY --from=sources /src/Mortal/LICENSE /opt/mortal/LICENSE
COPY --from=sources /src/reviewer/LICENSE /opt/reviewer/LICENSE
COPY --from=sources /src/mikiri/ /opt/mikiri/
COPY --from=tensoul /usr/local/bin/node /usr/local/bin/node
COPY --from=tensoul /opt/tensoul/ /opt/tensoul/
COPY --from=sources /src/ui/ ./ui/
COPY deploy/config.toml /opt/mortal/config.toml
RUN printf '%s\n' '#!/bin/sh' 'exec /usr/local/bin/python /opt/mortal/mortal.py "$@"' > /usr/local/bin/mortal \
    && chmod 755 /usr/local/bin/mortal
COPY app.py config.py llm_coach.py mikiri_reviewer.py paipu_service.py profile_service.py reviewer.py storage.py index.html LICENSE ./
COPY static/ ./static/
COPY deploy/start.py ./start.py
USER coach
RUN mjai-reviewer --help >/dev/null && node --version && test -s ui/index.html \
    && test -x /opt/mikiri/mikiri-cli && test -s /opt/mikiri/mikiri.json \
    && python -c "import app" && cd /opt/mortal && python -c "import mortal, libriichi; from libriichi.mjai import Bot"
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "python", "/app/start.py"]
