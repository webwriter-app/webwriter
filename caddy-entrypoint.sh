#!/bin/sh
# Starts Caddy. Basic auth is only enabled when both BASIC_USER and BASIC_PASS are set;
# if only one of them is set, startup fails instead of silently serving without a login.
set -eu

# Deployment settings served as /runtime-config.js (Caddyfile). Caddy inserts them verbatim into
# JavaScript, so only plain URLs are accepted: scheme, host, optional port, no quotes or paths.
for name in APP_ORIGIN EDITOR_ORIGIN EDUMIX_URL; do
  eval "value=\${$name:-}"
  if [ -n "$value" ] && ! printf '%s' "$value" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
    echo "runtime-config: $name must be an http(s) origin like https://example.org, got '$value'" >&2
    exit 1
  fi
done
echo "runtime-config: app=${APP_ORIGIN:-<build>} editor=${EDITOR_ORIGIN:-<build>} edumix=${EDUMIX_URL:-<build>}"

# Same default as the Caddyfile; Kubernetes sets CADDY_AUTH_FILE under /tmp (read-only root).
AUTH_FILE=${CADDY_AUTH_FILE:-/etc/caddy/auth.caddy}
mkdir -p "$(dirname "$AUTH_FILE")"

if [ -n "${BASIC_USER:-}" ] && [ -n "${BASIC_PASS:-}" ]; then
  HASH=$(caddy hash-password --plaintext "$BASIC_PASS")
  # The editor frame origin stays open: cross-origin iframes can't reliably show a login prompt,
  # and it only serves the same static files as the app origin.
  EDITOR_HOST=$(printf '%s' "${EDITOR_ORIGIN:-}" | sed -E 's#^[a-z]+://##; s#[:/].*$##')
  {
    echo '@protected {'
    echo '	not path /health'
    # Service worker script fetches don't reliably carry Basic Auth credentials
    printf '\tnot {\n\t\tmethod GET HEAD\n\t\tpath /local-package-service-worker.js\n\t}\n'
    if [ -n "$EDITOR_HOST" ]; then echo "	not host $EDITOR_HOST"; fi
    echo '}'
    echo 'basic_auth @protected {'
    printf '\t%s %s\n' "$BASIC_USER" "$HASH"
    echo '}'
  } > "$AUTH_FILE"
  echo "basic-auth: enabled for user '$BASIC_USER'${EDITOR_HOST:+ (except $EDITOR_HOST)}"
elif [ -n "${BASIC_USER:-}" ] || [ -n "${BASIC_PASS:-}" ]; then
  echo "basic-auth: BASIC_USER and BASIC_PASS must both be set (or both be empty)" >&2
  exit 1
else
  echo '# basic auth disabled' > "$AUTH_FILE"
  echo "basic-auth: disabled (BASIC_USER/BASIC_PASS not set)"
fi

if [ -n "${APP_ORIGIN:-}" ] && [ -n "${EDITOR_ORIGIN:-}" ]; then
  node /opt/relay/signaling-only.mjs &
  relay=$!
  caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
  web=$!
  trap 'kill "$web" "$relay" 2>/dev/null || true' EXIT
  trap 'exit 0' TERM INT
  wait -n
  exit 1
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
