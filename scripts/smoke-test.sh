#!/usr/bin/env bash
# Checks a running shop from the outside: UI, products, register, order.
# Usage: scripts/smoke-test.sh http://localhost:8080
set -euo pipefail
base="${1:?Usage: smoke-test.sh <base-url>}"
req() { curl -sS --fail-with-body --retry 10 --retry-delay 3 --retry-all-errors --max-time 15 -H 'content-type: application/json' "$@"; }

echo "1. UI loads";            req "$base/" | grep -q '<div id="root">'
echo "2. Products are listed"; req "$base/api/products" | grep -q 'KEY-01'
echo "3. Register a user"
token=$(req "$base/api/users/register" -d "{\"email\":\"smoke-$(date +%s)-$RANDOM@example.com\",\"name\":\"Smoke\",\"password\":\"smoke-$RANDOM-$RANDOM-pw\"}" | sed -E 's/.*"token":"([^"]+)".*/\1/')
echo "4. Place an order";      req "$base/api/orders" -H "authorization: Bearer $token" -d '{"items":[{"productId":6,"quantity":1}]}' | grep -q '"totalPaise":44900'
echo "5. Internal API is hidden"
if curl -s --max-time 15 "$base/internal/reserve" -d '{}' | grep -q 'Items are not valid'; then echo "FAIL: /internal is public"; exit 1; fi
echo "Smoke test passed: $base"
