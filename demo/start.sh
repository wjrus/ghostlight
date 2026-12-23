#!/bin/sh
set -eu
umask 077

enabled() {
  [ "${HOSTING:-}" != 1 ] || [ -f /run/signal/active ]
}

# In managed mode the gateway itself controls whether the daemon runs.
# Waiting for its first enable request is a healthy state.
if [ "${1:-}" = health ]; then
  if enabled; then exec bin/unrealircdctl status; fi
  exit 0
fi

issue() {
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
    -subj /CN=irc.stage.test -addext subjectAltName=DNS:irc.stage.test \
    -days 30 -keyout data/key.pem -out data/cert.pem
}

publish() {
  cat "$@" > /run/stage/cert.pem.new
  mv /run/stage/cert.pem.new /run/stage/cert.pem
}

start() {
  issue
  bin/unrealircdctl gencloak | sed -n '/^set {/,$p' > data/cloak.conf
  openssl rand -hex 32 > /run/stage/webirc.new
  printf '@define $WEBIRC_PASSWORD "%s"\n' "$(cat /run/stage/webirc.new)" > data/unrealircd.conf
  cat conf/unrealircd.conf >> data/unrealircd.conf
  mv /run/stage/webirc.new /run/stage/webirc
  publish data/cert.pem
  bin/unrealircd -F -f /opt/unrealircd/data/unrealircd.conf &
  pid=$!
  check_in=3600
}

stop() {
  if [ -n "$pid" ]; then
    kill -TERM "$pid" 2>/dev/null || :
    wait "$pid" || :
    pid=''
  fi
  rm -f /run/stage/webirc /run/stage/webirc.new /run/stage/cert.pem /run/stage/cert.pem.new \
    data/key.pem data/cert.pem data/cloak.conf data/unrealircd.conf
}

pid=''
check_in=0
trap stop EXIT
trap 'exit 0' INT TERM
stop
while :; do
  if ! enabled; then
    if [ -n "$pid" ]; then stop; fi
  elif [ -z "$pid" ]; then
    start
  elif ! kill -0 "$pid" 2>/dev/null; then
    echo "UnrealIRCd exited unexpectedly" >&2
    exit 1
  elif [ "$check_in" -le 0 ]; then
    # Renew a week early. Trust both certificates during the reload so new
    # TLS handshakes keep working without interrupting connected clients.
    if ! openssl x509 -in data/cert.pem -noout -checkend 604800 >/dev/null; then
      issue
      publish /run/stage/cert.pem data/cert.pem
      bin/unrealircdctl reloadtls
      publish data/cert.pem
    fi
    check_in=3600
  fi
  sleep 1
  if [ -n "$pid" ]; then check_in=$((check_in - 1)); fi
done
