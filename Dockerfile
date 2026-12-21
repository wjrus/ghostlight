# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS epic-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential libncurses-dev libssl-dev xz-utils patch ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
# The Debian orig archive is byte-identical. build.sh verifies the pinned
# digest regardless of which host supplied it, before extraction.
WORKDIR /build
RUN curl -fsSL --proto '=https' --connect-timeout 12 --max-time 90 --retry 1 \
      -o epic.tar.xz https://ftp.epicsol.org/pub/epic/EPIC5-PRODUCTION/epic5-3.0.3.tar.xz \
    || curl -fsSL --proto '=https' --connect-timeout 12 --max-time 90 \
      -o epic.tar.xz https://deb.debian.org/debian/pool/main/e/epic5/epic5_3.0.3.orig.tar.xz
COPY engine/build.sh engine/epic5.patch engine/web.c engine/web.h engine/
RUN sh engine/build.sh epic.tar.xz /opt/epic

FROM ${NODE_IMAGE} AS engine
RUN apt-get update && apt-get install -y --no-install-recommends libtinfo6 libssl3t64 libcrypt1 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /run/epicweb
WORKDIR /app
COPY --from=epic-build /opt/epic /opt/epic
COPY package.json contract.ts protocol.ts ./
COPY server/validation.ts server/
COPY runner/ runner/
COPY licenses/ licenses/
USER node
CMD ["node", "runner/main.ts"]

FROM ${NODE_IMAGE} AS server-deps
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM engine AS verify
USER root
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY server/ server/
COPY --from=server-deps /build/node_modules/ node_modules/
COPY themes.ts previews.ts ./
COPY test/ test/
COPY engine/verify.mjs engine/
COPY epic/custom.epic epic/
USER node
CMD ["node", "--test", "engine/verify.mjs", "test/integration.ts"]

FROM ${NODE_IMAGE} AS client-build
WORKDIR /build/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY contract.ts themes.ts previews.ts /build/
COPY client/ ./
RUN npm run build

FROM ${NODE_IMAGE} AS web
WORKDIR /app
RUN install -d -o node -g node -m 0700 /data /keys /run/epicweb
COPY --from=client-build /build/client/dist/ public/
COPY --from=server-deps /build/node_modules/ node_modules/
COPY package.json contract.ts protocol.ts themes.ts previews.ts ./
COPY server/ server/
COPY licenses/ licenses/
USER node
EXPOSE 8080
CMD ["node", "server/main.ts"]

# The separately deployed browser and preview service has no mounted data,
# storage key or access to the socket that controls EPIC.
FROM web AS frontend
CMD ["node", "server/frontend-main.ts"]

FROM web AS default
