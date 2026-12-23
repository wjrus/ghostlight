#!/bin/sh
set -eu
umask 077

# The owner controls a marker in a private tmpfs. Older gateways used "1"
# to start the only available server, UnrealIRCd.
requested() {
  if [ "${HOSTING:-}" = 1 ]; then
    selection=$(cat /run/signal/active 2>/dev/null || :)
  else
    selection=${IRCD:-unrealircd}
  fi
  case "$selection" in
    1) selection=unrealircd ;;
    ''|unrealircd|inspircd|ergo) ;;
    *) echo 'Unsupported IRC server' >&2; exit 1 ;;
  esac
  if [ "${GHOSTLIGHT_FRIENDS:-}" = 1 ] && [ -n "$selection" ] && [ "$selection" != unrealircd ]; then
    echo 'Linked servers require UnrealIRCd' >&2
    exit 1
  fi
}

. ./inspircd.sh
. ./ergo.sh

healthy() {
  case "$daemon" in
    unrealircd) bin/unrealircdctl status ;;
    inspircd) inspircd_health ;;
    ergo) ergo_health ;;
    *) return 1 ;;
  esac
}

if [ "${1:-}" = health ]; then
  requested
  daemon=$(cat /run/stage/ready 2>/dev/null || :)
  [ "$daemon" = "$selection" ] || exit 1
  # When hosting is disabled, the supervisor runs without a listening daemon.
  [ -z "$daemon" ] || healthy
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

# Only the IRC server reads the link keys. The gateway needs the server
# name to verify the owner login replies over its existing private TLS path.
friends() {
  for file in links.conf cert.pem key.pem server-name; do
    if [ ! -r "/run/friends/$file" ] || [ ! -s "/run/friends/$file" ]; then
      echo "Missing or unreadable friends file: $file" >&2
      exit 1
    fi
  done
  if ! LC_ALL=C awk -F. '
    NR != 1 || NF < 2 || length($0) > 63 { exit 1 }
    {
      for (i = 1; i <= NF; i++)
        if ($i !~ /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/) exit 1
      print
    }
  ' /run/friends/server-name > /run/stage/server-name.new; then
    echo 'Invalid linked IRC server name' >&2
    exit 1
  fi
  printf '@define $GHOSTLIGHT_FRIENDS "1"\ninclude "/run/friends/links.conf";\n' >> data/unrealircd.conf
}

start() {
  daemon=$selection
  issue
  openssl rand -hex 32 > /run/stage/webirc.new
  # Only managed hosting has a private owner socket. Rotate independently
  # of WEBIRC at each start and keep plaintext out of argv and daemon config.
  if [ "${HOSTING:-}" = 1 ]; then
    openssl rand -hex 32 > /run/stage/oper.new
    if [ "$daemon" != inspircd ]; then
      oper_hash=$(bin/ergo genpasswd --quiet < /run/stage/oper.new)
    fi
  fi
  case "$daemon" in
    unrealircd)
      printf '@define $WEBIRC_PASSWORD "%s"\n' "$(cat /run/stage/webirc.new)" > data/unrealircd.conf
      if [ "${GHOSTLIGHT_FRIENDS:-}" = 1 ]; then
        friends
      else
        bin/unrealircdctl gencloak | sed -n '/^set {/,$p' > data/cloak.conf
        printf 'include "/opt/unrealircd/data/cloak.conf";\n' >> data/unrealircd.conf
      fi
      cat conf/unrealircd.conf >> data/unrealircd.conf
      if [ "${HOSTING:-}" = 1 ]; then
        printf '\noper owner { mask *; class clients; operclass stage-admin; password "%s" { bcrypt; } }\n' \
          "$oper_hash" >> data/unrealircd.conf
      fi
      bin/unrealircd -F -f /opt/unrealircd/data/unrealircd.conf &
      pid=$!
      ;;
    inspircd) inspircd_start ;;
    ergo) ergo_start ;;
  esac
  unset oper_hash
  attempts=0
  until healthy >/dev/null 2>&1; do
    attempts=$((attempts+1))
    if [ "$attempts" -ge 12 ] || ! kill -0 "$pid" 2>/dev/null; then
      echo 'IRC server did not start' >&2
      exit 1
    fi
    sleep 1
  done
  mv /run/stage/webirc.new /run/stage/webirc
  if [ "${HOSTING:-}" = 1 ]; then mv /run/stage/oper.new /run/stage/oper; fi
  publish data/cert.pem
  if [ "${GHOSTLIGHT_FRIENDS:-}" = 1 ]; then mv /run/stage/server-name.new /run/stage/server-name; fi
  printf '%s\n' "$daemon" > /run/stage/ready.new
  mv /run/stage/ready.new /run/stage/ready
  check_in=3600
}

stop() {
  if [ -n "$pid" ]; then
    kill -TERM "$pid" 2>/dev/null || :
    wait "$pid" || :
    pid=''
  fi
  rm -f /run/stage/webirc /run/stage/webirc.new /run/stage/cert.pem /run/stage/cert.pem.new \
    /run/stage/oper /run/stage/oper.new \
    /run/stage/server-name /run/stage/server-name.new \
    data/key.pem data/cert.pem data/cloak.conf data/unrealircd.conf \
    data/inspircd/inspircd.conf data/ergo/ircd.yaml /run/stage/ready.new /run/stage/ready
  daemon=''
}

pid=''
check_in=0
trap stop EXIT
trap 'exit 0' INT TERM
stop
while :; do
  requested
  if [ "$selection" != "$daemon" ]; then
    if [ -n "$pid" ]; then stop; fi
    if [ -n "$selection" ]; then start; fi
  elif [ -n "$pid" ]; then
    if ! kill -0 "$pid" 2>/dev/null; then
      echo 'IRC server exited unexpectedly' >&2
      exit 1
    fi
    if [ "$check_in" -le 0 ]; then
      # Keep both certificates trusted until the new one is in service.
      if ! openssl x509 -in data/cert.pem -noout -checkend 604800 >/dev/null; then
        issue
        publish /run/stage/cert.pem data/cert.pem
        case "$daemon" in
          unrealircd) bin/unrealircdctl reloadtls ;;
          inspircd) inspircd_reload ;;
          ergo) ergo_reload ;;
        esac
        publish data/cert.pem
      fi
      check_in=3600
    fi
  fi
  sleep 1
  if [ -n "$pid" ]; then check_in=$((check_in - 1)); fi
done
