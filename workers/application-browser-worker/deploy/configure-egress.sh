#!/usr/bin/env bash
set -euo pipefail

readonly WORKER_IPV4="${WORKER_IPV4:-172.30.61.10}"
readonly PROXY_IPV4="${PROXY_IPV4:-172.30.64.10}"
readonly RUNNER_CONTROL_IPV4="172.30.62.20"
readonly RUNNER_PROXY_IPV4="172.30.63.10"
readonly CONTROL_WORKER_IPV4="172.30.62.10"
readonly INTERNAL_PROXY_IPV4="172.30.63.20"
readonly WORKER_SET="careertrack_worker_supabase"
readonly WORKER_NEXT_SET="careertrack_worker_supabase_next"
readonly PROXY_SET="careertrack_proxy_sites"
readonly PROXY_NEXT_SET="careertrack_proxy_sites_next"
readonly WORKER_CHAIN="CAREERTRACK_TRUSTED_WORKER_EGRESS"
readonly PROXY_CHAIN="CAREERTRACK_EGRESS_PROXY"
readonly RUNNER_CHAIN="CAREERTRACK_BROWSER_RUNNER"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script as root on the dedicated Linux Docker host." >&2
  exit 1
fi
if [[ "${WORKER_IPV4}" != "172.30.61.10" || "${PROXY_IPV4}" != "172.30.64.10" ]]; then
  echo "Worker/proxy IPv4 addresses must match the pinned Compose addresses." >&2
  exit 1
fi
: "${SUPABASE_URL:?Set SUPABASE_URL to the project's HTTPS origin.}"
: "${APPLICATION_AUTOMATION_SITES_JSON:?Set the exact approved site JSON; use [] when empty.}"

for command in iptables ipset python3; do
  command -v "${command}" >/dev/null || {
    echo "Required host command is missing: ${command}" >&2
    exit 1
  }
done

for set_name in "${WORKER_SET}" "${WORKER_NEXT_SET}" "${PROXY_SET}" "${PROXY_NEXT_SET}"; do
  ipset create "${set_name}" hash:ip family inet -exist
done
for chain in "${WORKER_CHAIN}" "${PROXY_CHAIN}" "${RUNNER_CHAIN}"; do
  iptables -w -N "${chain}" 2>/dev/null || true
  iptables -w -F "${chain}"
  iptables -w -A "${chain}" -j DROP
done
iptables -w -I "${WORKER_CHAIN}" 1 -p tcp --dport 443 -m set --match-set "${WORKER_SET}" dst -j ACCEPT
iptables -w -I "${PROXY_CHAIN}" 1 -p tcp --dport 443 -m set --match-set "${PROXY_SET}" dst -j ACCEPT
iptables -w -I "${RUNNER_CHAIN}" 1 -d "${CONTROL_WORKER_IPV4}" -p tcp --dport 3002 -j ACCEPT
iptables -w -I "${RUNNER_CHAIN}" 1 -d "${INTERNAL_PROXY_IPV4}" -p tcp --dport 3128 -j ACCEPT
iptables -w -C DOCKER-USER -s "${RUNNER_CONTROL_IPV4}/32" -j "${RUNNER_CHAIN}" 2>/dev/null \
  || iptables -w -I DOCKER-USER 1 -s "${RUNNER_CONTROL_IPV4}/32" -j "${RUNNER_CHAIN}"
iptables -w -C DOCKER-USER -s "${RUNNER_PROXY_IPV4}/32" -j "${RUNNER_CHAIN}" 2>/dev/null \
  || iptables -w -I DOCKER-USER 1 -s "${RUNNER_PROXY_IPV4}/32" -j "${RUNNER_CHAIN}"
iptables -w -C DOCKER-USER -s "${WORKER_IPV4}/32" -j "${WORKER_CHAIN}" 2>/dev/null \
  || iptables -w -I DOCKER-USER 1 -s "${WORKER_IPV4}/32" -j "${WORKER_CHAIN}"
iptables -w -C DOCKER-USER -s "${PROXY_IPV4}/32" -j "${PROXY_CHAIN}" 2>/dev/null \
  || iptables -w -I DOCKER-USER 1 -s "${PROXY_IPV4}/32" -j "${PROXY_CHAIN}"
for source in "${RUNNER_CONTROL_IPV4}" "${RUNNER_PROXY_IPV4}" "${PROXY_IPV4}"; do
  iptables -w -C INPUT -s "${source}/32" -j DROP 2>/dev/null \
    || iptables -w -I INPUT 1 -s "${source}/32" -j DROP
done

# A refresh failure leaves the live address sets empty and traffic denied.
ipset flush "${WORKER_SET}"
ipset flush "${WORKER_NEXT_SET}"
ipset flush "${PROXY_SET}"
ipset flush "${PROXY_NEXT_SET}"
readonly RESOLVED_FILE="$(mktemp)"
trap 'rm -f "${RESOLVED_FILE}"' EXIT

python3 - <<'PY' > "${RESOLVED_FILE}"
import ipaddress
import json
import os
import re
import socket
from urllib.parse import urlsplit

def resolve_public(host: str) -> set[str]:
    try:
        addresses = {
            result[4][0]
            for result in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)
        }
    except OSError as error:
        raise SystemExit(f"DNS lookup failed for configured host {host}: {error}")
    if not addresses:
        raise SystemExit(f"Configured host has no IPv4 address: {host}")
    if any(not ipaddress.ip_address(address).is_global for address in addresses):
        raise SystemExit(f"Configured host {host} resolved to a non-public IPv4 address.")
    return addresses

project = urlsplit(os.environ["SUPABASE_URL"])
if (
    project.scheme != "https"
    or not project.hostname
    or project.username
    or project.password
    or project.port not in (None, 443)
):
    raise SystemExit("SUPABASE_URL must be an HTTPS URL with a DNS hostname.")

try:
    sites = json.loads(os.environ["APPLICATION_AUTOMATION_SITES_JSON"])
except json.JSONDecodeError as error:
    raise SystemExit(f"Approved site configuration is invalid JSON: {error}")
if not isinstance(sites, list) or len(sites) > 50:
    raise SystemExit("Approved site configuration must be an array of at most 50 entries.")

worker_addresses = resolve_public(project.hostname.lower().rstrip("."))
proxy_addresses: set[str] = set()
for index, site in enumerate(sites):
    if not isinstance(site, dict):
        raise SystemExit(f"Approved site entry {index + 1} is invalid.")
    host = site.get("host")
    if (
        not isinstance(host, str)
        or host != host.lower()
        or "*" in host
        or "/" in host
        or ":" in host
        or not re.fullmatch(r"(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))+", host)
        or site.get("provider") != "company_careers"
        or site.get("automation_permitted") is not True
        or not isinstance(site.get("submission_permitted"), bool)
    ):
        raise SystemExit(f"Approved site entry {index + 1} must use an exact authorized HTTPS host.")
    proxy_addresses.update(resolve_public(host))

for address in sorted(worker_addresses):
    print(f"worker {address}")
for address in sorted(proxy_addresses):
    print(f"proxy {address}")
PY

while read -r role address; do
  case "${role}" in
    worker) ipset add "${WORKER_NEXT_SET}" "${address}" -exist ;;
    proxy) ipset add "${PROXY_NEXT_SET}" "${address}" -exist ;;
    *) echo "Unexpected resolver output; refusing to install egress rules." >&2; exit 1 ;;
  esac
done < "${RESOLVED_FILE}"

worker_count="$(ipset list "${WORKER_NEXT_SET}" | awk '/Number of entries:/ {print $4}')"
if [[ "${worker_count:-0}" -eq 0 ]]; then
  echo "Supabase resolved to no public IPv4 addresses; worker egress remains blocked." >&2
  exit 1
fi

ipset swap "${WORKER_NEXT_SET}" "${WORKER_SET}"
ipset swap "${PROXY_NEXT_SET}" "${PROXY_SET}"
ipset flush "${WORKER_NEXT_SET}"
ipset flush "${PROXY_NEXT_SET}"

echo "Trusted worker egress permits HTTPS only to Supabase IPs."
echo "Browser runner forwarding is restricted to its one-use worker callback and proxy ports; host INPUT is denied."
echo "Egress proxy IPs are restricted to approved-site destinations; exact host and SNI enforcement is performed by the proxy."
