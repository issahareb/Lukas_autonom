# syntax=docker/dockerfile:1
# SPDX-License-Identifier: AGPL-3.0-only
# Build context: artifacts/api-server/bench/assemblyai only.
FROM node:22.22.2-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base

FROM base AS dependencies
WORKDIR /deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

FROM base AS native
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates cmake git && rm -rf /var/lib/apt/lists/*
# ggml-org/whisper.cpp v1.8.2. Reject a moved tag before compiling.
RUN git clone --depth=1 --branch v1.8.2 https://github.com/ggml-org/whisper.cpp.git /src \
 && test "$(git -C /src rev-parse HEAD)" = 4979e04f5dcaccb36057e059bbaed8a2f5288315 \
 && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DWHISPER_BUILD_SERVER=OFF \
      -DWHISPER_CURL=OFF -DGGML_NATIVE=OFF -DGGML_CUDA=OFF -DGGML_VULKAN=OFF \
      -DGGML_METAL=OFF -DGGML_OPENMP=OFF -DGGML_BLAS=OFF \
 && cmake --build /build --target whisper-cli --parallel 2

FROM base AS model
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /model
RUN curl --fail --location --proto '=https' --proto-redir '=https' --max-time 600 \
      -o ggml-base.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/0b364b566045a405be7225ee1e415a073e04da77/ggml-base.bin \
 && echo '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe  ggml-base.bin' | sha256sum -c - \
 && echo '465707469ff3a37a2b9b8d8f89f2f99de7299dac  ggml-base.bin' | sha1sum -c -

FROM base AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates espeak-ng ffmpeg libstdc++6 tini util-linux \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o node -g node -m 0700 /data/assemblyai /tmp/speech \
 && install -d -m 0755 /opt/models /opt/speech
COPY --from=native --chmod=0555 /build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=native /src/LICENSE /usr/local/share/doc/whisper.cpp/LICENSE
COPY --from=model --chmod=0444 /model/ggml-base.bin /opt/models/ggml-base.bin
WORKDIR /opt/speech
COPY --from=dependencies /deps/node_modules ./node_modules
COPY package.json package-lock.json runner.mjs compare.mjs credits.mjs fixture.mjs nonlive.mjs provider.mjs tts.mjs ./
COPY guards.mjs guards.test.mjs ./
COPY --chmod=0555 entrypoint.sh /usr/local/bin/speech-entrypoint
COPY cases.mjs trial-cases.mjs provider.test.mjs mutations.mjs ./
ENV NODE_ENV=test LUKAS_ASSEMBLYAI_SYNTHETIC=0 \
    LUKAS_ASSEMBLYAI_LEDGER=/data/assemblyai/trial.sqlite \
    WHISPER_MODEL=/opt/models/ggml-base.bin TMPDIR=/tmp/speech
# Only the fixed mount bootstrap runs as root. No user command is interpreted.
USER 0:0
ENTRYPOINT ["/usr/local/bin/speech-entrypoint"]
CMD []
