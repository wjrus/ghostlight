# Sourced by the common IRC supervisor in /opt/unrealircd.
inspircd_start() {
  mkdir -p data/inspircd
  inspircd_secret=$(cat /run/stage/webirc.new)
  [ "${#inspircd_secret}" -eq 64 ] || return 1
  inspircd_hash=$(printf '%s' "$inspircd_secret" | openssl dgst -sha256 -r)
  unset inspircd_secret
  inspircd_cloak=$(openssl rand -hex 32)
  if [ "${HOSTING:-}" = 1 ]; then
    oper_hash=$(printf '%s' "$(cat /run/stage/oper.new)" | openssl dgst -sha256 -r)
  fi
  {
    printf '<define name="serverName" value="%s">\n' "$server_name"
    printf '<define name="webircHash" value="%s">\n' "${inspircd_hash%% *}"
    printf '<define name="cloakKey" value="%s">\n' "$inspircd_cloak"
    cat inspircd.conf
    if [ "${HOSTING:-}" = 1 ]; then
      printf '\n<oper name="owner" type="StageAdmin" host="*@*" hash="sha256" password="%s">\n' "${oper_hash%% *}"
    fi
  } > data/inspircd/inspircd.conf.in
  unset inspircd_hash inspircd_cloak
  configure_identity data/inspircd/inspircd.conf
  /opt/inspircd/bin/inspircd --nofork --nolog --nopid \
    --config /opt/unrealircd/data/inspircd/inspircd.conf &
  pid=$!
}

inspircd_health() {
  timeout 2 openssl s_client -brief -connect 127.0.0.1:6697 \
    -servername irc.stage.test -verify_hostname irc.stage.test \
    -verify_return_error -CAfile data/cert.pem </dev/null >/dev/null 2>&1
}

inspircd_reload() {
  # sslrehashsignal handles SIGUSR1 on the next five-second timer tick.
  # Keep the trust bundle intact until the new certificate is actually served.
  kill -USR1 "$pid"
  for attempt in 1 2 3 4 5 6 7 8; do
    sleep 1
    if inspircd_health; then return 0; fi
  done
  echo 'InspIRCd did not load its new certificate' >&2
  return 1
}
