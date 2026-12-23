#!/bin/sh
set -eu
umask 077

# Always rotate on startup, including when the gateway still has the shared
# tmpfs mounted. Keep private key material on the server's own tmpfs.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -subj /CN=irc.stage.test -addext subjectAltName=DNS:irc.stage.test \
  -days 30 -keyout data/key.pem -out data/cert.pem
bin/unrealircdctl gencloak | sed -n '/^set {/,$p' > data/cloak.conf

openssl rand -hex 32 > /run/stage/webirc.new
printf '@define $WEBIRC_PASSWORD "%s"\n' "$(cat /run/stage/webirc.new)" > data/unrealircd.conf
cat conf/unrealircd.conf >> data/unrealircd.conf
cp data/cert.pem /run/stage/cert.pem.new
mv /run/stage/webirc.new /run/stage/webirc
mv /run/stage/cert.pem.new /run/stage/cert.pem
exec bin/unrealircd -F -f /opt/unrealircd/data/unrealircd.conf
