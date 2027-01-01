# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim
WORKDIR /app
# Pin the tokenizer and ONNX weights at image build time. Inference reads only local files.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3-venv libgomp1 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/recall \
 && /opt/recall/bin/pip install --no-cache-dir --only-binary=:all: numpy==1.26.4 onnxruntime==1.20.1 tokenizers==0.21.1
ADD --checksum=sha256:66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/onnx/model_quantized.onnx /opt/recall/model.onnx
ADD --checksum=sha256:b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441 https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/tokenizer.json /opt/recall/tokenizer.json
RUN chmod 0444 /opt/recall/model.onnx /opt/recall/tokenizer.json
COPY services/cloud/encoder.py /opt/recall/encoder.py
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./
COPY services/browser/package*.json services/browser/LICENSE services/browser/NOTICE ./services/browser/
COPY package.json package-lock.json .npmrc tsconfig*.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY services/cloud ./services/cloud
RUN npm ci --include=dev --no-audit --no-fund
RUN node services/cloud/build.mjs
ENV NODE_ENV=production
USER node
CMD ["node", "services/cloud/dist/server.mjs"]
