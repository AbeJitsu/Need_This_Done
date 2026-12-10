#!/usr/bin/env bash
# A single provider-free journey per lane. Preserve the test's exit status.
set -euo pipefail

case "${1:-}" in
  integration) lane=integration; label='Booking integration'; command=(./node_modules/.bin/vitest run --config vitest.unit.config.ts __tests__/api/operational-visit-handoffs.test.ts) ;;
  guest-links) lane=guest-links; label='Guest arrival link integration'; command=(./node_modules/.bin/vitest run --config vitest.unit.config.ts __tests__/api/operational-visit-arrival-issuance.test.ts --testNamePattern 'opens the exact issued fake arrival fragment') ;;
  browser) lane=browser; label='Fictional browser journey'; command=(node demo/check-calmer-browser-journey.mjs) ;;
  *) printf 'Usage: %s {integration|guest-links|browser}\n' "${0##*/}" >&2; exit 64 ;;
esac
if (( $# != 1 )); then
  printf 'Usage: %s {integration|guest-links|browser}\n' "${0##*/}" >&2
  exit 64
fi

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
artifact_dir="$root/artifacts/calmer-$lane"
mkdir -p -- "$artifact_dir"
log="$artifact_dir/journey.log"

# Prevent deployed credentials and runner secrets from reaching a test.
# Keep Playwright's normal home cache or a deliberately specified cache.
offline_env=(
  env -i "HOME=$HOME" "PATH=$PATH" CI=true NO_COLOR=1 TERM=dumb
  OFFLINE_ASSEMBLY_PROOF=true STRIPE_INVOICE_PROVIDER=disabled
  TRANSACTIONAL_RESEND_PROVIDER=disabled SKIP_EMAILS=true
  "CALMER_ARTIFACT_DIR=$artifact_dir"
)
if [[ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]]; then
  offline_env+=("PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH")
fi
if [[ "$lane" == browser && -n "${CALMER_DEMO_CHROMIUM:-}" ]]; then
  offline_env+=("CALMER_DEMO_CHROMIUM=$CALMER_DEMO_CHROMIUM")
fi

cd -- "$root/app"
set +e
"${offline_env[@]}" "${command[@]}" 2>&1 | tee -- "$log"
statuses=("${PIPESTATUS[@]}")
set -e
status="${statuses[0]}"
if (( status == 0 && statuses[1] != 0 )); then status="${statuses[1]}"; fi

# Names in the fixtures are fixed, but never relay arbitrary lines (for
# example, a thrown payload) into the workflow command or Markdown summary.
checkpoint="$(sed -nE 's/^([[:space:]]*(Error: )?)?CALMER first failed checkpoint: ([[:alnum:]][[:alnum:] .,_()?-]{0,119})[[:space:]]*$/\3/p' "$log" | sed -n '1p')"
if (( status == 0 )); then
  result='Passed all named checkpoints.'
elif [[ -n "$checkpoint" ]]; then
  result="First failed checkpoint: $checkpoint. Later checkpoints were not reached."
  printf '::error title=CALMER %s::%s\n' "$lane" "$result"
else
  result="No named checkpoint was reported (bootstrap or harness error; exit $status). Check the saved log. No journey result was verified."
  printf '::error title=CALMER %s::%s\n' "$lane" "$result"
fi

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    printf '## %s\n\n%s\n\n' "$label" "$result"
    printf 'Logs and any fictional browser failure screenshot: artifact `calmer-%s`.\n\n' "$lane"
    printf 'Fictional fixture only. No deployed database, mail delivery or payment provider is verified.\n'
  } >> "$GITHUB_STEP_SUMMARY" || true
fi
exit "$status"
