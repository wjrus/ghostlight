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

FROM ${DEBIAN}
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl libpcre2-8-0 libargon2-1 libsodium23 libc-ares2 libjansson4 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o 1000 -g 1000 /run/signal
WORKDIR /opt/unrealircd
COPY --from=build --chown=1000:1000 /opt/unrealircd/ ./
COPY unrealircd.conf conf/
COPY start.sh ./
USER 1000:1000
CMD ["sh", "./start.sh"]
