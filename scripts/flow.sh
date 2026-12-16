#!/usr/bin/env bash
# Drives the whole journey over HTTP against a running server and prints the result.
# For a human demo; `npm test` is the real gate and needs no running server.
#
#   npm start                       # in one terminal
#   PORT=4173 bash scripts/flow.sh  # in another
set -euo pipefail

PORT="${PORT:-4173}"
BASE="http://localhost:${PORT}"

fail() { printf 'FAILED: %s\n' "$1" >&2; exit 1; }
expect() { # expect <json> <jq-path> <wanted>
  local got
  got=$(printf '%s' "$1" | jq -r "$2")
  [ "$got" = "$3" ] || fail "$2 was '$got', expected '$3'"
}

post() { curl -sS -X POST "$BASE$1" -H 'Content-Type: application/json' -d "${2:-{\}}"; }

curl -sS "$BASE/api/health" > /dev/null || fail "no server on $BASE — run npm start first"

NOTICE_VERSION=$(curl -sS "$BASE/api/consent" | jq -r .noticeVersion)
SESSION=$(post /api/session '{"language":"mr"}' | jq -r .id)
echo "session      $SESSION"

CONSENT=$(post "/api/session/$SESSION/consent" "{\"name\":\"Sunita Pawar\",\"accepted\":true,\"language\":\"mr\",\"noticeVersion\":\"$NOTICE_VERSION\"}")
expect "$CONSENT" .consent.language mr
echo "consent      $(printf '%s' "$CONSENT" | jq -r '.consent.textHash[0:12]')"

WALK=$(post "/api/session/$SESSION/walkthrough" '{"images":[]}')
expect "$WALK" ".register.items | length" 23
expect "$WALK" .register.insurableValuePaise 42129000
echo "register     $(printf '%s' "$WALK" | jq -r '"\(.register.items|length) lines, \(.register.insurableValuePaise) paise insurable"')"

ITEMS=$(printf '%s' "$WALK" | jq -c '[.register.items[] | {id, quantity, unitValueInr: (.unitValuePaise/100)}]')
post "/api/session/$SESSION/register/edit" "{\"items\":$ITEMS}" > /dev/null
AFFIRM=$(printf '%s' "$WALK" | jq -c '[.register.items[].id]')
post "/api/session/$SESSION/register/affirm" "{\"ids\":$AFFIRM,\"mode\":\"bulk\"}" > /dev/null
post "/api/session/$SESSION/register/lock" '{}' > /dev/null

QUOTE=$(post "/api/session/$SESSION/quote" '{"sumInsuredPct":100,"addons":["stock_burglary"],"excessPaise":250000,"liabilityLimitLakh":5}')
expect "$QUOTE" .quote.netPremiumPaise 104517
expect "$QUOTE" .quote.gstPaise 18813
expect "$QUOTE" .quote.grossPremiumPaise 123330
expect "$QUOTE" .quote.monthlyPaise 10278
echo "quote        net $(printf '%s' "$QUOTE" | jq -r .quote.netPremiumPaise) + gst $(printf '%s' "$QUOTE" | jq -r .quote.gstPaise) = $(printf '%s' "$QUOTE" | jq -r .quote.grossPremiumPaise) paise"

post "/api/session/$SESSION/claim/extract" '{"images":[]}' > /dev/null
CLAIM=$(post "/api/session/$SESSION/claim/reconcile" '{}')
expect "$CLAIM" .claim.reconciliation.summary.admissiblePaise 5642800
expect "$CLAIM" .claim.reconciliation.summary.netPayablePaise 5360660
echo "claim        admissible $(printf '%s' "$CLAIM" | jq -r .claim.reconciliation.summary.admissiblePaise), net $(printf '%s' "$CLAIM" | jq -r .claim.reconciliation.summary.netPayablePaise) paise"

APPROVED=$(post "/api/session/$SESSION/claim/approve" '{"by":"Demo claims officer","note":"Checked against register."}')
expect "$APPROVED" .approval.netPayablePaise 5360660
expect "$APPROVED" ".audit | length" 9
echo "approved     $(printf '%s' "$APPROVED" | jq -r .approval.netPayablePaise) paise, $(printf '%s' "$APPROVED" | jq -r '.audit|length') audit entries"

curl -sS "$BASE/api/session/$SESSION/audit" | jq -c .verification
printf '%s' "$SESSION" > /tmp/ds-session-id
echo "pack         $BASE/api/session/$SESSION/pack.md"
