# Optional registration-time ident

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

Some IRC servers query [ident](https://www.rfc-editor.org/rfc/rfc1413.html) at the start of a connection. This host helper can return the configured IRC username for the matching connection. Treat the reply as advisory. Use IRC account authentication for access control.

Install this separately on a single-owner Linux host running Ghostlight. It requires systemd with unified cgroups and socket bind filtering, Python 3.11+, the standard local Docker sessions volume, an RFC 1918 bridge and a stable public IPv4 address assigned directly to the host. The host must perform the outbound source NAT and support [conntrack lookups over netlink](https://docs.kernel.org/netlink/specs/conntrack.html) in the default zone. IPv6, additional upstream NAT and servers querying from another address are unsupported.

Set **Network settings → Identity, SASL & connection → Username** for each external network. If blank, the nickname is used at save time with unsupported characters replaced by underscores. A later nickname change leaves this username alone. Saving a changed username reconnects that network. [Local IRC](../demo/README.md#start-a-server-from-your-settings) uses the community gateway and WEBIRC instead.

The Linux helper replies with `USERID : UNIX` and the username. Older versions used `OTHER`, which [ircu rejects](https://github.com/UndernetIRC/ircu2/blob/master/ircd/s_auth.c#L785-L791). After updating the installed responder, the new reply takes effect on the next connection.

## How it works

1. Before dialing, the IRC service opens a private Unix socket. It waits up to 750 ms for readiness. If ident is unavailable the IRC connection proceeds.
2. The responder binds TCP 113 on the configured IPv4 address. Once the IRC connection is established, including any TLS verification, the IRC service supplies the connected endpoints and IRC username. A public query that arrives early can wait up to 2.5 seconds for a match.
3. A separate process checks the original TCP connection and its translated address and port. A reply requires the exact IRC peer and public client port. By default the server port must also match. For translated server ports, choose [automatic matching or explicit aliases](#server-port-aliases). An ambiguous, missing or expired mapping cannot identify anyone.
4. The IRC service closes the private stream on welcome, failure or disconnect. Each attempt expires after at most 60 seconds. TCP 113 closes when the last attempt ends. Existing IRC connections stay online through installation and removal.

The registration socket is mode 0600 and owned by the sessions volume UID. Trust all processes with that access, including the `irc` and `web` containers. A read-only mount still permits connecting to a Unix socket. The responder runs as `ghostlight-ident` with only `CAP_NET_BIND_SERVICE` and a bind filter allowing IPv4 TCP 113. It limits pending connections and request rates.

Only the private registration path requests a mapping. The mapper accepts a single connection tuple without a username and issues one conntrack GET. It runs as a temporary user with `CAP_NET_ADMIN`, a powerful capability that allows more than reads. It can open only netlink sockets and uses an inherited private stream for input and output. Neither process needs sudo, Docker access or application secrets. Keep application users out of the `ghostlight-ident` group.

## Install and verify

Run the examples from a reviewed, root-owned copy of [deploy/ident](../deploy/ident/) outside the release tree. Start the IRC service first. Set `public_ipv4` to the host's outbound IRC address and `iface` to its external interface. Check for conflicting firewall rules or existing ident services before installing.

The installer defaults to Compose project `ghostlight`. For a different project, append the exact name from `docker compose ls` to both installer commands after `"$public_ipv4"`. An existing helper can stay in place through the Ghostlight upgrade if the sessions volume stays the same. Keep using its original unit names and configuration paths. Never install two responders on the same socket.

```sh
python3 -I -B -W error::ResourceWarning -m unittest discover -s .
sudo ./install --check "$public_ipv4"
sudo ./install --install "$public_ipv4"
systemctl is-active ghostlight-ident.socket ghostlight-ident-map.socket
sudo systemctl start ghostlight-ident.service
systemctl show ghostlight-ident.service -p User -p CapabilityBoundingSet -p SocketBindAllow -p SocketBindDeny
ss -H -lnt 'sport = :113'
```

Both private sockets should be active. The last command should print nothing while idle. The installer refuses to overwrite an existing installation. It leaves firewall policy unchanged. On a host with UFW enabled and incoming traffic denied by default, allow the one destination and port.

```sh
sudo ufw allow in on "$iface" proto tcp from any to "$public_ipv4" port 113 comment 'Ghostlight registration ident'
```

Apply the same restriction to any upstream firewall. A real server has to query during registration. Check on the next normal connection. No IRC restart is required.

For an isolated positive check on a Linux test machine with nftables and iproute2, run `sudo unshare --net -- /usr/bin/python3 -I -B -S verify_nat.py`. It creates a loopback-only network namespace, forces source port translation and verifies automatic and manual matching, early queries, wrong client ports, another peer and final listener shutdown. It does not exercise the host firewall.

## Server port aliases

Some IRC servers accept TLS on one port and ask ident about a different internal port. To handle this across all networks, set the following line in the root-only `/etc/ghostlight-ident/address` file. Keep `IDENT_ADDRESS` unchanged and replace any existing `IDENT_PORT_ALIASES` line.

```ini
IDENT_PORT_ALIASES=auto
```

Automatic matching accepts any valid server port in a query and echoes the requested pair. The mapper still verifies the actual TCP connection. The querying IPv4 address and public client port must identify exactly one live Ghostlight registration across all server ports. If another registration could match, the responder waits up to 2.5 seconds for it to resolve. Ambiguous or unverified matches receive no username. The helper saves no learned rules.

This relaxes [ident’s usual two-port check](https://www.rfc-editor.org/rfc/rfc1413.html#section-3). Another service sharing the IRC server’s IP could obtain the username during registration if it knows the public client port. Leave the setting unset for strict matching or use explicit rules to limit exceptions.

For **manual matching**, specify the peer IPv4 address, connection port and reported port in place of `auto`. This example allows a connection to `192.0.2.10:6697` to match a query from that address for port 7000 as well.

```ini
IDENT_PORT_ALIASES=192.0.2.10:6697=7000
```

Separate rules with commas and no spaces. Each peer and connection port may appear once. Use numeric addresses, never wildcards. Aliases apply in one direction only. If the server changes addresses, verify its new behavior before updating the rule.

After editing, restart only `ghostlight-ident.service` while idle and check that it is active. Invalid rules prevent startup. Remove the line and restart the helper to return to exact port matching. Changes apply on the next IRC connection.

## Disable, upgrade or remove

Remove only the firewall rule you installed. To stop activation and the responder, run the following on an otherwise idle installation.

```sh
sudo ufw delete allow in on "$iface" proto tcp from any to "$public_ipv4" port 113
sudo systemctl disable --now ghostlight-ident.socket ghostlight-ident-map.socket
sudo systemctl stop ghostlight-ident.service
ss -H -lnt 'sport = :113'
```

Application deployments and rollbacks leave this host installation alone. For an upgrade, save the existing files, disable the helper and review changes to the installer, account and socket paths. For unchanged paths, replace the two Python files under `/usr/local/lib/ghostlight-ident/` and the corresponding units under `/etc/systemd/system/` as root with mode 0644. Preserve the actual sessions path and numeric UID in `ghostlight-ident.socket`. Keep `/etc/ghostlight-ident/address` root-only. Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now ghostlight-ident-map.socket ghostlight-ident.socket`, repeat the checks and restore the firewall rule. Restore the saved files the same way to roll back.

For permanent removal, disable the helper first. Remove its four unit files, the two installed Python files, `/etc/ghostlight-ident/address` and `/etc/sysusers.d/ghostlight-ident.conf`. Reload systemd and retire the dedicated account and group after checking ownership. Preserve the sessions volume and its IRC socket.
