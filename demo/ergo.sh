#!/bin/sh
# Sourced by start.sh after the common TLS keys and WEBIRC secret are ready.
ergo_start() {
  mkdir -p data/ergo
  printf '%s\n' 'Welcome to Ghostlight.' > data/ergo/motd
  # Keep the shared secret off the command line and out of the configuration.
  grep -Eq '^[a-f0-9]{64}$' /run/stage/webirc.new || return 1
  ergo_hash=$(bin/ergo genpasswd --quiet < /run/stage/webirc.new) || return 1
  {
    sed "s/@SERVER_NAME@/$server_name/" conf/ergo.yaml
    printf '      password: "%s"\n' "$ergo_hash"
    if [ "${HOSTING:-}" = 1 ]; then
      printf 'opers:\n  owner:\n    class: stage-admin\n    password: "%s"\n' "$oper_hash"
    fi
  } > data/ergo/ircd.yaml
  unset ergo_hash
  GOMAXPROCS=2 bin/ergo run --conf data/ergo/ircd.yaml &
  pid=$!
}

ergo_health() {
  timeout 3 openssl s_client -connect 127.0.0.1:6697 -servername irc.stage.test \
    -verify_hostname irc.stage.test -CAfile data/cert.pem -verify_return_error \
    </dev/null >/dev/null 2>&1
}

ergo_reload() {
  kill -HUP "$pid"
  # Ergo reloads asynchronously. Keep trusting both certificates until the
  # listener presents the replacement.
  for attempt in 1 2 3 4 5; do
    if ergo_health; then return 0; fi
    sleep 1
  done
  return 1
}
