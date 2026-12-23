#!/bin/sh
set -eu
umask 077
managed_links=${GHOSTLIGHT_MANAGED_FRIENDS:-0}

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
  want_links=${GHOSTLIGHT_FRIENDS:-0}
  if [ "$managed_links" = 1 ]; then
    # A concurrent daemon selection must never activate links on an
    # incompatible server, or prevent a standalone server from running.
    want_links=0
    if [ -s /run/friends/enabled ] && { [ -z "$selection" ] || [ "$selection" = unrealircd ]; }; then
      want_links=1
    fi
  elif [ "$want_links" = 1 ] && [ -n "$selection" ] && [ "$selection" != unrealircd ]; then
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

# This name is advertised over IRC. TLS still uses the private service alias.
# Validate the complete input, including any extra lines, before interpolating
# it into a daemon configuration. Match the DNS rules in irc-rules.ts.
configured_name() {
  if [ "$linking" = 1 ]; then
    cat /run/friends/server-name
  else
    printf '%s\n' "${GHOSTLIGHT_SERVER_NAME:-irc.localhost}"
  fi
}

read_server_name() {
  if ! server_name=$(configured_name | LC_ALL=C awk -F. '
    NR != 1 || NF < 2 || length($0) > 63 || $NF !~ /^[a-z][a-z0-9-]*[a-z0-9]$/ { exit 1 }
    $0 == "irc.stage.test" || $0 == "services.stage.test" { exit 1 }
    {
      for (i = 1; i <= NF; i++)
        if ($i !~ /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/) exit 1
      print
    }
    END { if (NR != 1) exit 1 }
  '); then
    echo 'Choose a lowercase IRC server DNS name of at most 63 characters.' >&2
    exit 1
  fi
  if [ -n "${GHOSTLIGHT_SERVER_NAME:-}" ] && [ "$GHOSTLIGHT_SERVER_NAME" != "$server_name" ]; then
    echo 'GHOSTLIGHT_SERVER_NAME conflicts with the linked IRC server name.' >&2
    exit 1
  fi
}

# Only these two bounded ASCII values enter the daemon configuration. The
# gateway writes the revision last so a rehash can acknowledge that edit.
setting() {
  if [ ! -e "/run/signal/$1" ]; then
    printf '%s\n' "$2"
    return
  fi
  LC_ALL=C awk -v pattern="$3" -v max="$4" '
    NR != 1 || length($0) > max || $0 !~ pattern { exit 1 }
    { print }
    END { if (NR != 1) exit 1 }
  ' "/run/signal/$1"
}

configure_identity() {
  config=$1
  for field in identity network-name channel motd; do
    path=/run/signal/$field
    if [ -L "$path" ] || { [ -e "$path" ] && [ ! -f "$path" ]; }; then return 1; fi
  done
  revision=$(setting identity '' '^[a-f0-9]+$' 32) || return 1
  [ -z "$revision" ] || [ "${#revision}" = 32 ] || return 1
  network=$(setting network-name Ghostlight '^[A-Za-z][A-Za-z0-9._-]*$' 32) || return 1
  channel=$(setting channel '#stage' '^#[A-Za-z0-9_.-]+$' 50) || return 1

  # Treat the MOTD as text, never as part of a shell command or daemon
  # configuration. Allow mIRC styling, reject other control bytes and
  # preserve literal backslashes through InspIRCd's own escape processing.
  if [ -s /run/signal/motd ]; then
    LC_ALL=C awk -v daemon="$daemon" '
      NR > 16 || length($0) > 300 || /[\000-\001\005-\016\020\022-\025\027-\034\177]/ { exit 1 }
      {
        if (daemon == "inspircd") gsub(/\\/, "&&")
        printf "%s%s", NR == 1 ? "" : "\n", $0
      }
    ' /run/signal/motd > data/motd.new || return 1
    iconv -f UTF-8 -t UTF-8 data/motd.new >/dev/null 2>&1 || return 1
  else
    printf '%s' 'Welcome to Ghostlight.' > data/motd.new || return 1
  fi
  sed -e "s/@NETWORK_NAME@/$network/g" -e "s/@HELP_CHANNEL@/$channel/g" \
    "$config.in" > "$config.new" || return 1
  mv data/motd.new data/motd && mv "$config.new" "$config"
}

publish_identity() {
  if [ -n "$revision" ]; then
    printf '%s' "$revision" > /run/stage/identity.new &&
      mv /run/stage/identity.new /run/stage/identity
  fi
}

# Preserve credentials, connections and channel state. The two SIGHUP
# handlers apply a rehash asynchronously. Keep the old revision on failure.
refresh_identity() {
  configure_identity "$config" || return 1
  case "$daemon" in
    unrealircd) bin/unrealircdctl rehash >/dev/null 2>&1 || return 1 ;;
    inspircd|ergo) kill -HUP "$pid" || return 1 ;;
  esac
  publish_identity
}

# Only the IRC server reads the link keys.
friends() {
  for file in links.conf cert.pem key.pem server-name; do
    if [ ! -r "/run/friends/$file" ] || [ ! -s "/run/friends/$file" ]; then
      echo "Missing or unreadable friends file: $file" >&2
      exit 1
    fi
  done
  links=/run/friends/links.conf
  if [ -f /run/friends/auto ]; then
    # Keep a private snapshot in tmpfs so a rejected rehash cannot replace
    # the configuration UnrealIRCd will read on its next reload.
    restart_token=$(cat /run/friends/restart)
    [ -n "$restart_token" ] || { echo 'Empty friends restart token' >&2; exit 1; }
    cat "$links" > data/links.conf
    links_seen=$(cksum < data/links.conf)
    links=/opt/unrealircd/data/links.conf
  fi
  printf '@define $GHOSTLIGHT_FRIENDS "1"\ninclude "%s";\n' "$links" >> data/unrealircd.conf
  if [ "$managed_links" = 1 ]; then
    printf '@define $GHOSTLIGHT_MANAGED_FRIENDS "1"\n' >> data/unrealircd.conf
  fi
}

# Never share the daemon control socket, credentials or raw RPC data.
# An unavailable snapshot means unknown, not that all members are offline.
live_links() {
  if bin/friend-links > /run/friend-status/friend-links.new; then
    mv /run/friend-status/friend-links.new /run/friend-status/friend-links
  else
    rm -f /run/friend-status/friend-links.new /run/friend-status/friend-links
  fi
}

refresh_links() {
  # The publisher replaces links.conf before changing the token. Rehash
  # alone cannot evict an already linked peer or rotate active cloaks.
  [ -s /run/friends/links.conf ] && [ -s /run/friends/restart ] || return 0
  token=$(cat /run/friends/restart) || return 0
  if [ "$token" != "$restart_token" ]; then
    stop
    start
    return
  fi
  stamp=$(cksum < /run/friends/links.conf) || return 0
  [ "$stamp" != "$links_seen" ] || return 0
  # Retry a failed control request once a minute, or immediately on edits.
  if [ "$stamp" = "$failed_stamp" ] && [ $((check_in % 60)) -ne 0 ]; then return 0; fi
  cat /run/friends/links.conf > data/links.new || return 0
  [ "$stamp" = "$(cksum < data/links.new)" ] || return 0
  cp data/links.conf data/links.previous || return 0
  mv data/links.new data/links.conf || return 0
  if bin/unrealircdctl rehash >/dev/null 2>&1; then
    links_seen=$stamp
    failed_stamp=''
    rm -f data/links.previous
  else
    mv data/links.previous data/links.conf
    failed_stamp=$stamp
    echo 'Failed to reload IRC links. Restored previous configuration.' >&2
  fi
}

start() {
  daemon=$selection
  read_server_name
  printf '%s\n' "$server_name" > /run/stage/server-name.new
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
      printf '@define $GHOSTLIGHT_SERVER_NAME "%s"\n' "$server_name" >> data/unrealircd.conf
      if [ "$linking" = 1 ]; then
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
      mv data/unrealircd.conf data/unrealircd.conf.in
      configure_identity data/unrealircd.conf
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
  mv /run/stage/server-name.new /run/stage/server-name
  publish_identity
  printf '%s\n' "$daemon" > /run/stage/ready.new
  mv /run/stage/ready.new /run/stage/ready
  check_in=3600
}

stop() {
  if [ "$managed_links" = 1 ]; then
    rm -f /run/friend-status/friend-links /run/friend-status/friend-links.new
  fi
  if [ -n "$pid" ]; then
    kill -TERM "$pid" 2>/dev/null || :
    wait "$pid" || :
    pid=''
  fi
  rm -f /run/stage/webirc /run/stage/webirc.new /run/stage/cert.pem /run/stage/cert.pem.new \
    /run/stage/identity /run/stage/identity.new data/motd data/motd.new \
    data/unrealircd.conf.in data/inspircd/inspircd.conf.in data/ergo/ircd.yaml.in \
    /run/stage/oper /run/stage/oper.new \
    /run/stage/server-name /run/stage/server-name.new \
    data/key.pem data/cert.pem data/cloak.conf data/unrealircd.conf \
    data/links.conf data/links.new data/links.previous data/friend-rpc.socket \
    data/inspircd/inspircd.conf data/ergo/ircd.yaml /run/stage/ready.new /run/stage/ready
  daemon=''
  links_seen=''
  failed_stamp=''
}

pid=''
linking=''
check_in=0
trap stop EXIT
trap 'exit 0' INT TERM
stop
while :; do
  requested
  if [ "$selection" != "$daemon" ] || [ "$want_links" != "$linking" ]; then
    if [ -n "$pid" ]; then stop; fi
    linking=$want_links
    # Keep the owner's daemon selector locked when hosting is paused.
    if [ "$managed_links" = 1 ]; then
      if [ "$linking" = 1 ]; then
        printf '1\n' > /run/friend-status/linking
      else
        rm -f /run/friend-status/linking
      fi
    fi
    if [ -n "$selection" ]; then start; fi
  elif [ -n "$pid" ]; then
    if ! kill -0 "$pid" 2>/dev/null; then
      echo 'IRC server exited unexpectedly' >&2
      exit 1
    fi
    if [ -f /run/signal/identity ] && ! cmp -s /run/signal/identity /run/stage/identity; then
      if ! refresh_identity; then
        echo 'Failed to reload IRC network settings.' >&2
      fi
    fi
    if [ -n "$links_seen" ] && [ $((check_in % 5)) -eq 0 ]; then
      refresh_links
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
  if [ "$managed_links" = 1 ] && [ "$linking" = 1 ] && [ -n "$pid" ] && [ $((check_in % 5)) -eq 0 ]; then
    live_links
  fi
  sleep 1
  if [ -n "$pid" ]; then check_in=$((check_in - 1)); fi
done
