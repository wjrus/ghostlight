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
COPY engine/build.sh engine/epic5.patch engine/member.c engine/web.c engine/web.h engine/
RUN sh engine/build.sh epic.tar.xz /opt/epic

FROM ${NODE_IMAGE} AS engine
RUN apt-get update && apt-get install -y --no-install-recommends libtinfo6 libssl3t64 libcrypt1 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /run/ghostlight
WORKDIR /app
COPY --from=epic-build /opt/epic /opt/epic
COPY package.json irc-rules.ts protocol.ts ./
COPY server/validation.ts server/
COPY runner/ runner/
COPY licenses/ licenses/
# A checkout made with umask 077 is readable only by root after COPY.
# Normalize the packaged code, leaving all state and socket paths private.
RUN chmod -R a+rX package.json *.ts server runner licenses
ARG GHOSTLIGHT_COMMIT=""
ENV GHOSTLIGHT_COMMIT=${GHOSTLIGHT_COMMIT}
USER node
CMD ["node", "runner/main.ts"]

# Keep browser builds, HTTP handlers and npm packages out of the service
# that owns the live IRC and EPIC5 connections.
FROM ${NODE_IMAGE} AS irc
WORKDIR /app
# Large history indexes can spill to disk. The root filesystem is read-only.
ENV SQLITE_TMPDIR=/data
RUN install -d -o node -g node -m 0700 /data /keys /run/ghostlight /run/sessions /run/hosting
COPY package.json compat.ts irc-rules.ts protocol.ts themes.ts signoffs.ts ./
COPY server/database.ts server/portable.ts server/json.ts server/session-main.ts server/session-server.ts server/session-events.ts server/nicknames.ts server/
COPY server/local-irc.ts server/network.ts server/bridge.ts server/ident-window.ts server/certificates.ts server/transport.ts server/irc.ts server/epic-colors.ts server/store.ts server/history-policy.ts server/seal.ts server/pending-history.ts server/epic-runtime.ts server/validation.ts server/preferences.ts server/
COPY licenses/ licenses/
RUN chmod -R a+rX package.json *.ts server licenses
USER node
CMD ["node", "server/session-main.ts"]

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
COPY compat.ts contract.ts themes.ts signoffs.ts previews.ts roster.ts ./
COPY demo/*.ts demo/
COPY test/ test/
COPY engine/verify.mjs engine/
COPY epic/custom.epic epic/
RUN chmod -R a+rX *.ts server demo test engine epic
USER node
CMD ["node", "--test", "engine/verify.mjs", "test/integration.ts"]

FROM ${NODE_IMAGE} AS client-build
WORKDIR /build/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY compat.ts contract.ts irc-rules.ts themes.ts signoffs.ts previews.ts roster.ts /build/
COPY site/brand.css /build/site/
COPY client/ ./
RUN npm run build

FROM ${NODE_IMAGE} AS web
WORKDIR /app
RUN install -d -o node -g node -m 0700 /data /run/sessions /run/notifications /run/hosting
COPY --from=client-build /build/client/dist/ public/
COPY --from=server-deps /build/node_modules/ node_modules/
COPY package.json compat.ts contract.ts irc-rules.ts previews.ts roster.ts ./
COPY server/backup*.ts server/reading-list.ts server/personal.ts server/watch*.ts server/history*.ts server/push.ts server/seal.ts server/
COPY server/hosting.ts server/access.ts server/passkeys.ts server/app.ts server/health.ts server/auth.ts server/password.ts server/database.ts server/events.ts server/main.ts server/owner.ts server/setup.ts server/session-client.ts server/uploads.ts server/pastes.ts server/
COPY server/http.ts server/http-site.ts server/irc.ts server/epic-colors.ts server/json.ts server/origin.ts server/raster.ts server/transport.ts server/validation.ts server/
COPY server/frontend*.ts server/link-card.ts server/preview-fetch.ts server/previews.ts server/
COPY licenses/ licenses/
RUN chmod -R a+rX package.json *.ts server licenses public
USER node
EXPOSE 8080
CMD ["node", "server/main.ts"]

# The separately deployed browser and preview service has no mounted data,
# storage key or access to the socket that controls EPIC5.
FROM web AS frontend
CMD ["node", "server/frontend-main.ts"]

# A community gets the public IRC client at /chat. The root redirects there.
FROM web AS stage
USER root
RUN install -d -o node -g node -m 0700 /keys && mv public/index.html public/chat.html \
    && sed -i 's|"start_url": "/"|"start_url": "/chat"|' public/manifest.webmanifest
COPY themes.ts signoffs.ts protocol.ts ./
COPY server/ server/
COPY demo/*.ts demo/
RUN chmod -R a+rX *.ts server demo
USER node
CMD ["node", "demo/gateway.ts"]

# Only the project website adds the marketing homepage and screenshots.
FROM client-build AS stage-site
WORKDIR /build
COPY site/index.html site/guides.html site/explainers.ts site/site.css site/guides.css site/explainers.css site/site.js site/
COPY site/install.html site/install.css site/install.js site/wizard-compose.ts site/wizard-release.json site/
COPY scripts/build-site.ts scripts/
COPY docs/chat.png docs/mobile.png docs/inbox.png docs/scripts.png docs/statistics.png docs/
RUN node scripts/build-site.ts && chmod -R a+rX site/dist

FROM stage AS stage-with-site
COPY --from=stage-site /build/site/dist/ public/

# Opt-in operator service. Keep signing keys outside both web applications.
FROM ${NODE_IMAGE} AS friends
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /data /run/hosting /run/friends
WORKDIR /app
COPY package.json contract.ts irc-rules.ts ./
COPY server/hosting.ts server/session-client.ts server/validation.ts server/json.ts server/origin.ts server/transport.ts server/irc.ts server/epic-colors.ts server/
COPY scripts/friend-*.ts scripts/
RUN chmod -R a+rX package.json *.ts server scripts
USER node
CMD ["node", "scripts/friend-service.ts"]

FROM web AS default
