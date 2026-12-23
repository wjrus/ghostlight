ARG DEBIAN=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
FROM ${DEBIAN} AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential pkg-config ca-certificates curl libssl-dev libpcre2-dev \
    libargon2-dev libsodium-dev libc-ares-dev libjansson-dev
WORKDIR /build
RUN curl -fsSL --proto '=https' --connect-timeout 12 --max-time 90 --retry 1 \
      -o source.tar.gz https://www.unrealircd.org/downloads/unrealircd-6.2.8.tar.gz \
    && echo 'd1f8ff18953aeeba1d55837167ed0fdd895d886796ba41a5884d9fe8babdc451  source.tar.gz' | sha256sum -c - \
    && tar -xzf source.tar.gz --strip-components=1
# The default install location is $HOME/unrealircd.
RUN HOME=/opt ./configure --enable-dynamic-linking --enable-ssl --with-system-argon2 --with-datadir=/opt/unrealircd/data \
    && make -j4 && make install
COPY friend-links.c ./
RUN cc -O2 -Wall -Wextra -o /opt/unrealircd/bin/friend-links friend-links.c -ljansson

FROM ${DEBIAN} AS inspircd-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential perl pkg-config ca-certificates curl libssl-dev
WORKDIR /build
RUN curl -fsSL --proto '=https' --connect-timeout 12 --max-time 90 --retry 1 \
      -o source.tar.gz https://codeload.github.com/inspircd/inspircd/tar.gz/refs/tags/v4.12.1 \
    && echo 'd88d16014349c572776d5dc0a55e4b28e61caba857b5fbee47c3a49ca1591fef  source.tar.gz' | sha256sum -c - \
    && tar -xzf source.tar.gz --strip-components=1
# Build only core and the modules used by the local gateway.
RUN ./configure --enable-extras=ssl_openssl,sslrehashsignal \
    && ./configure --disable-auto-extras --disable-ownership --prefix=/opt/inspircd \
       --uid=nobody --gid=nogroup --data-dir=/opt/unrealircd/data/inspircd \
       --log-dir=/opt/unrealircd/data/inspircd \
    && make -j4 INSPIRCD_TARGET='inspircd coremods modules/m_gateway.so modules/m_sha2.so modules/m_password_hash.so modules/m_cloak.so modules/m_cloak_sha256.so modules/m_conn_umodes.so modules/m_ssl_openssl.so modules/m_sslrehashsignal.so modules/m_override.so modules/m_samode.so modules/m_sajoin.so' install \
    && strip /opt/inspircd/bin/inspircd /opt/inspircd/modules/*.so

# Build the upstream minimal target from its vendored dependencies.
FROM --platform=$BUILDPLATFORM golang:1.26.12-alpine3.25@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS ergo-build
WORKDIR /build
RUN apk add --no-cache patch
ADD --checksum=sha256:7b1f6fac874a75c766ccd41d068f4408ac09aa30e594233afe87e7793d93c587 https://codeload.github.com/ergochat/ergo/tar.gz/refs/tags/v2.19.1 /source.tar.gz
COPY ergo.patch /ergo.patch
RUN tar -xzf /source.tar.gz --strip-components=1 \
    && patch -p1 < /ergo.patch \
    && mkdir /licenses && cp LICENSE /licenses/ && cp /usr/local/go/LICENSE /licenses/Go.LICENSE \
    && find vendor -type f \( -iname 'license*' -o -iname 'notice*' -o -iname 'copying*' \) \
        -exec sh -ec 'for f do mkdir -p "/licenses/$(dirname "$f")"; cp "$f" "/licenses/$f"; done' sh {} +
ARG TARGETARCH
RUN --network=none CGO_ENABLED=0 GOARCH=$TARGETARCH go build -mod=vendor -trimpath \
    -ldflags="-s -w -X main.version=v2.19.1-ghostlight" -o /ergo .

FROM ${DEBIAN}
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl libstdc++6 libpcre2-8-0 libargon2-1 libsodium23 libc-ares2 libjansson4 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o 1000 -g 1000 /run/signal
WORKDIR /opt/unrealircd
COPY --from=build --chown=1000:1000 /opt/unrealircd/ ./
COPY --chmod=644 unrealircd.conf conf/
COPY --from=inspircd-build /opt/inspircd/bin/inspircd /opt/inspircd/bin/inspircd
COPY --from=inspircd-build /opt/inspircd/modules /opt/inspircd/modules
COPY --from=inspircd-build /build/docs/LICENSE.txt /opt/inspircd/LICENSE.txt
COPY --chmod=644 inspircd.sh inspircd.conf ./

COPY --from=ergo-build /ergo ./bin/ergo
COPY --from=ergo-build /licenses/ /usr/share/doc/ergo/
COPY --chmod=644 ergo.yaml conf/
COPY --chmod=644 ergo.sh ./
COPY --chmod=644 start.sh ./
USER 1000:1000
CMD ["sh", "./start.sh"]
