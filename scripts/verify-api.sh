#!/usr/bin/env bash
# ==============================================================================
# Server-side RBAC, Workflow & Health Check Verification Script
# Usage: ./scripts/verify-api.sh http://localhost:3000 [PASSWORD]
# ==============================================================================
set -euo pipefail

BASE_URL="${1:-http://localhost:3000}"
PASSWORD="${2:-PepBrands@2026}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

pass() { echo "  [PASS] $1"; }
fail() { echo "  [FAIL] $1"; exit 1; }

expect_status() {
  local expected="$1"
  local actual="$2"
  local label="$3"
  if [ "$actual" = "$expected" ]; then
    pass "$label (HTTP $actual)"
  else
    fail "$label (expected HTTP $expected, got HTTP $actual)"
  fi
}

echo "Verifying PEP Brands PO Portal at: $BASE_URL"

# 1. Health endpoint
CODE=$(curl -s -o "$TMP_DIR/health.json" -w "%{http_code}" "$BASE_URL/health")
expect_status "200" "$CODE" "GET /health connects to database"

# 2. Unauthenticated access must fail with 401
CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/pos")
expect_status "401" "$CODE" "Unauthenticated GET /api/pos rejected with 401"

# 3. Login creator1, creator2, approver1, lead1
for USER in creator1 creator2 approver1 lead1; do
  CODE=$(curl -s -c "$TMP_DIR/${USER}.cookie" -o /dev/null -w "%{http_code}" \
    -X POST "$BASE_URL/api/auth/login" \
    -H "Content-Type: application/json" \
    -d "{\"identifier\":\"${USER}\",\"password\":\"${PASSWORD}\"}")
  expect_status "200" "$CODE" "Login as ${USER}"
done

# 4. creator1 creates a manual PO
RAND_SUFFIX=$((1000 + RANDOM % 8999))
PO_NUM="PO-TEST-${RAND_SUFFIX}"
CODE=$(curl -s -b "$TMP_DIR/creator1.cookie" -o "$TMP_DIR/po1.json" -w "%{http_code}" \
  -X POST "$BASE_URL/api/pos" \
  -H "Content-Type: application/json" \
  -d "{\"po_number\":\"${PO_NUM}\",\"po_date\":\"2026-11-25\",\"vendor_name\":\"Curl Test Vendor\",\"document_total\":12000,\"line_items\":[{\"sku\":\"MC-001\",\"description\":\"Body Wash\",\"quantity\":100,\"unit_price\":120,\"line_total\":12000}]}")
expect_status "201" "$CODE" "creator1 creates DRAFT PO ${PO_NUM}"
PO_ID=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$TMP_DIR/po1.json','utf8')).po.id)")

# 5. creator2 cannot view creator1's PO (404)
CODE=$(curl -s -b "$TMP_DIR/creator2.cookie" -o /dev/null -w "%{http_code}" "$BASE_URL/api/pos/${PO_ID}")
expect_status "404" "$CODE" "creator2 blocked from opening creator1 PO (404)"

# 6. Duplicate PO number rejected by DB unique constraint (409)
CODE=$(curl -s -b "$TMP_DIR/creator2.cookie" -o /dev/null -w "%{http_code}" \
  -X POST "$BASE_URL/api/pos" \
  -H "Content-Type: application/json" \
  -d "{\"po_number\":\"${PO_NUM}\",\"po_date\":\"2026-11-25\",\"vendor_name\":\"Other Vendor\",\"document_total\":1000,\"line_items\":[]}")
expect_status "409" "$CODE" "Duplicate PO number blocked with 409"

# 7. creator1 submits PO
CODE=$(curl -s -b "$TMP_DIR/creator1.cookie" -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/pos/${PO_ID}/submit")
expect_status "200" "$CODE" "creator1 submits DRAFT PO -> SUBMITTED"

# 8. creator1 cannot approve own PO (403)
CODE=$(curl -s -b "$TMP_DIR/creator1.cookie" -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/pos/${PO_ID}/approve")
expect_status "403" "$CODE" "creator1 blocked from approving (403)"

# 9. approver1 cannot reject with empty reason (400)
CODE=$(curl -s -b "$TMP_DIR/approver1.cookie" -o /dev/null -w "%{http_code}" \
  -X POST "$BASE_URL/api/pos/${PO_ID}/reject" \
  -H "Content-Type: application/json" \
  -d '{"reason":"   "}')
expect_status "400" "$CODE" "Empty rejection reason blocked with 400"

# 10. approver1 approves PO -> APPROVED
CODE=$(curl -s -b "$TMP_DIR/approver1.cookie" -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/pos/${PO_ID}/approve")
expect_status "200" "$CODE" "approver1 approves PO -> APPROVED"

# 11. Second approve rejected (409)
CODE=$(curl -s -b "$TMP_DIR/approver1.cookie" -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/pos/${PO_ID}/approve")
expect_status "409" "$CODE" "Double approve blocked with 409"

# 12. lead1 creates & submits a PO, then attempts to self-approve -> 403
PO_NUM_2="PO-LEAD-${RAND_SUFFIX}"
curl -s -b "$TMP_DIR/lead1.cookie" -o "$TMP_DIR/po2.json" \
  -X POST "$BASE_URL/api/pos" \
  -H "Content-Type: application/json" \
  -d "{\"po_number\":\"${PO_NUM_2}\",\"po_date\":\"2026-11-25\",\"vendor_name\":\"Lead Vendor\",\"document_total\":5000,\"line_items\":[{\"sku\":\"HY-203\",\"description\":\"Sunscreen\",\"quantity\":50,\"unit_price\":100,\"line_total\":5000}]}" > /dev/null
PO_ID_2=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$TMP_DIR/po2.json','utf8')).po.id)")
curl -s -b "$TMP_DIR/lead1.cookie" -X POST "$BASE_URL/api/pos/${PO_ID_2}/submit" > /dev/null
CODE=$(curl -s -b "$TMP_DIR/lead1.cookie" -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/pos/${PO_ID_2}/approve")
expect_status "403" "$CODE" "lead1 (Creator+Approver) blocked from self-approving own PO (403)"

echo ""
echo "All server-side checks PASSED!"
