#!/usr/bin/env bash

# Rebuild the disposable local database through the verified hosted head 106,
# then apply the reviewed 110 and 111 stages. Versions 107–109 are deliberately
# absent retired local-only history, so this rehearsal proves both the intended
# omission and the exact 106 → 110 → 111 boundary. Then rehearse the remaining
# local candidate migrations and run the current schema/access test suite.
# The default mode is read-only; execution requires an exact local-reset acknowledgement.

set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REQUIRED_ACKNOWLEDGEMENT="I_UNDERSTAND_THIS_RESETS_LOCAL_SUPABASE"
LOCAL_PROJECT_ID="Need_This_Done"
LOCAL_DB_CONTAINER="supabase_db_$LOCAL_PROJECT_ID"
LOCAL_GATEWAY_CONTAINER="supabase_kong_$LOCAL_PROJECT_ID"
mode="preflight"

if [ "${1:-}" = "--execute" ] && [ "$#" -eq 1 ]; then
  mode="execute"
elif [ "$#" -ne 0 ] && ! { [ "${1:-}" = "--preflight" ] && [ "$#" -eq 1 ]; }; then
  echo "Usage: $0 [--preflight|--execute]" >&2
  exit 2
fi

cd "$PROJECT_ROOT"
node scripts/verify-hosted-migration-stages.mjs

if [ "$mode" = "preflight" ]; then
  echo "Hosted-like rehearsal preflight passed: manifest permits hosted head 106, omits only 107–109, and stages 110 then 111."
  echo "No database was reset or migrated."
  exit 0
fi

if [ "${ALLOW_HOSTED_LIKE_REHEARSAL:-}" != "$REQUIRED_ACKNOWLEDGEMENT" ]; then
  echo "Execution requires this exact acknowledgement:" >&2
  echo "ALLOW_HOSTED_LIKE_REHEARSAL=$REQUIRED_ACKNOWLEDGEMENT" >&2
  exit 1
fi

active_url="$(awk -F= '$1 == "NEXT_PUBLIC_SUPABASE_URL" { sub(/^[^=]*=/, ""); gsub(/^\"|\"$/, ""); print; exit }' .env.local)"
if [ "$active_url" != "http://127.0.0.1:54321" ]; then
  echo "Refusing rehearsal: the active application environment is not local Supabase." >&2
  exit 1
fi

if pgrep -f 'next dev|next start|npm run dev|npm run start' >/dev/null 2>&1; then
  echo "Refusing rehearsal while a Next.js application server is running." >&2
  exit 1
fi

if command -v docker >/dev/null 2>&1; then
  DOCKER_BIN="$(command -v docker)"
elif [ -x /Applications/Docker.app/Contents/Resources/bin/docker ]; then
  DOCKER_BIN=/Applications/Docker.app/Contents/Resources/bin/docker
else
  echo "Docker CLI is unavailable." >&2
  exit 1
fi

config_project_id="$(awk -F '"' '/^project_id[[:space:]]*=/ { print $2; exit }' supabase/config.toml)"
if [ "$config_project_id" != "$LOCAL_PROJECT_ID" ]; then
  echo "Refusing rehearsal: unexpected local Supabase project ID." >&2
  exit 1
fi

if ! container_state="$("$DOCKER_BIN" inspect --format '{{.State.Running}}:{{index .Config.Labels "com.supabase.cli.project"}}' "$LOCAL_DB_CONTAINER" 2>/dev/null)" ||
  [ "$container_state" != "true:$LOCAL_PROJECT_ID" ]; then
  echo "Expected disposable local database container is unavailable: $LOCAL_DB_CONTAINER" >&2
  exit 1
fi

run_local_sql() {
  "$DOCKER_BIN" exec "$LOCAL_DB_CONTAINER" \
    psql --username postgres --dbname postgres --set ON_ERROR_STOP=on -qAt -c "$1"
}

verify_history() {
  local expected="$1" actual
  actual="$(run_local_sql 'select version from supabase_migrations.schema_migrations order by version collate "C"')" || return 1
  if [ "$actual" != "$expected" ]; then
    echo "Release rehearsal migration history did not match the expected local history." >&2
    diff -u <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") || true
    return 1
  fi
}

seed_local_buckets_with_retry() {
  local workdir="$1" log="$2" attempt gateway_state
  for attempt in 1 2 3 4 5 6; do
    if NO_COLOR=1 supabase seed buckets --local --workdir "$workdir" --yes </dev/null >"$log" 2>&1; then
      cat "$log"
      return 0
    fi
    cat "$log" >&2
    grep -Fxq 'Error status 502: An invalid response was received from the upstream server' "$log" || return 1
    if [ "$attempt" -eq 3 ]; then
      # The API gateway may retain a stale upstream connection after Storage
      # restarts. Restart only this running, labeled disposable local gateway.
      gateway_state="$("$DOCKER_BIN" inspect --format '{{.State.Running}}:{{index .Config.Labels "com.supabase.cli.project"}}' "$LOCAL_GATEWAY_CONTAINER")" || return 1
      if [ "$gateway_state" != "true:$LOCAL_PROJECT_ID" ]; then
        echo "Refusing recovery: the expected disposable local API gateway is unavailable." >&2
        return 1
      fi
      echo "Restarting the disposable local API gateway after repeated Storage 502 responses."
      "$DOCKER_BIN" restart "$LOCAL_GATEWAY_CONTAINER" >/dev/null || return 1
    fi
    if [ "$attempt" -lt 6 ]; then
      sleep 3
    fi
  done
  echo "Disposable local Storage did not regain readiness after reset." >&2
  return 1
}

reset_and_verify_local() {
  local workdir="$1" expected="$2" log="$rehearsal_root/local-reset.log" status
  if NO_COLOR=1 supabase db reset --local --workdir "$workdir" --no-seed >"$log" 2>&1; then
    cat "$log"
  else
    status=$?
    cat "$log" >&2
    # In the pinned CLI, DB setup finishes before restart; the last reset
    # operation calls the same bucket seeder as the standalone local command.
    # Do not accept a restart error, unrelated error or mismatched history.
    grep -Fxq 'Restarting containers...' "$log" &&
      grep -Fxq 'Error status 502: An invalid response was received from the upstream server' "$log" || return "$status"
    verify_history "$expected" || return "$status"
    echo "Verified local migration history; retrying the failed local Storage seeding phase."
    seed_local_buckets_with_retry "$workdir" "$rehearsal_root/local-storage.log" || return "$status"
  fi
  verify_history "$expected"
}

rehearsal_root="$(mktemp -d /tmp/needthisdone-hosted-106.XXXXXX)"
cleanup_required=false
restore_local_state() {
  local restore_status=0
  if $cleanup_required; then
    echo "Restoring the fixture-free disposable local Supabase state at the repository head."
    reset_and_verify_local "$PROJECT_ROOT" "$expected_history" || restore_status=$?
  fi
  if [[ "$rehearsal_root" == /tmp/needthisdone-hosted-106.* ]]; then
    rm -rf -- "$rehearsal_root"
  fi
  return "$restore_status"
}
trap restore_local_state EXIT

mkdir -p "$rehearsal_root/supabase/migrations" "$rehearsal_root/supabase/.temp"
cp supabase/config.toml "$rehearsal_root/supabase/config.toml"
# A fresh unlinked stack uses the pinned CLI's local defaults. Its linked image
# version caches may be absent; only mirror existing regular files.
for version_file in postgres-version rest-version storage-version gotrue-version; do
  source_version="supabase/.temp/$version_file"
  if [ -L "$source_version" ] || { [ -e "$source_version" ] && [ ! -f "$source_version" ]; }; then
    echo "Refusing unexpected version cache file: $source_version" >&2
    exit 1
  fi
  if [ -f "$source_version" ]; then
    cp "$source_version" "$rehearsal_root/supabase/.temp/$version_file"
  fi
done

candidate_versions=()
baseline_versions=()
pre_visit_migrations=()
reviewed_visit_migrations=()
post_visit_migrations=()
for migration in supabase/migrations/*.sql; do
  filename="$(basename "$migration")"
  version="${filename%%_*}"
  if [ ! -f "$migration" ] || [ -L "$migration" ] ||
    ! [[ "$version" =~ ^[0-9]{1,14}$ ]] || [ "$version" = "$filename" ]; then
    echo "Unexpected migration file: $filename" >&2
    exit 1
  fi
  if ! git ls-files --error-unmatch -- "$migration" >/dev/null 2>&1; then
    echo "Refusing an untracked migration in the release rehearsal: $filename" >&2
    exit 1
  fi
  case "$version" in
    107|108|109)
      echo "Retired local-only migration is present in the release candidate: $filename" >&2
      exit 1
      ;;
  esac
  candidate_versions+=("$version")
  if [ "$version" -le 106 ]; then
    baseline_versions+=("$version")
    cp "$migration" "$rehearsal_root/supabase/migrations/$filename"
  elif [ "$version" -gt 111 ] && [ "$version" -lt 118 ]; then
    pre_visit_migrations+=("$migration")
  elif [ "$version" -ge 118 ] && [ "$version" -le 122 ]; then
    reviewed_visit_migrations+=("$migration")
  elif [ "$version" -gt 122 ]; then
    post_visit_migrations+=("$migration")
  fi
done

baseline_history="$(printf '%s\n' "${baseline_versions[@]}" | LC_ALL=C sort)"
expected_history="$(printf '%s\n' "${candidate_versions[@]}" | LC_ALL=C sort)"
echo "Resetting disposable local Supabase to the hosted-like migration head 106."
cleanup_required=true
reset_and_verify_local "$rehearsal_root" "$baseline_history"

baseline_head="$(run_local_sql "select max(version) from supabase_migrations.schema_migrations")"
if [ "$baseline_head" != "106" ]; then
  echo "Hosted-like baseline did not stop at 106; found ${baseline_head:-none}." >&2
  exit 1
fi

for version in 110 111; do
  migration="$(find supabase/migrations -maxdepth 1 -type f -name "${version}_*.sql" -print -quit)"
  if [ -z "$migration" ] || [ -L "$migration" ]; then
    echo "Reviewed migration ${version} is missing or symlinked." >&2
    exit 1
  fi
  cp "$migration" "$rehearsal_root/supabase/migrations/"
  echo "Applying reviewed migration ${version} from the hosted-like 106 baseline."
  supabase migration up --local --workdir "$rehearsal_root"
  actual_head="$(run_local_sql "select max(version) from supabase_migrations.schema_migrations")"
  if [ "$actual_head" != "$version" ]; then
    echo "Migration ${version} did not become the local head; found ${actual_head:-none}." >&2
    exit 1
  fi
done

retired_count="$(run_local_sql "select count(*) from supabase_migrations.schema_migrations where version in ('107', '108', '109')")"
applied_versions="$(run_local_sql "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations where version in ('110', '111')")"
if [ "$retired_count" != "0" ] || [ "$applied_versions" != "110,111" ]; then
  echo "Migration-history proof failed: retired_count=${retired_count:-0}, reviewed_versions=${applied_versions:-none}." >&2
  exit 1
fi

echo "Historical boundary verified: 106 → 110 → 111 (107–109 absent)."

# Prove preservation at the exact visit boundary, not after the broad update.
cp "${pre_visit_migrations[@]}" "$rehearsal_root/supabase/migrations/"
supabase migration up --local --workdir "$rehearsal_root"
if [ "$(run_local_sql 'select max(version) from supabase_migrations.schema_migrations')" != "117" ]; then
  echo "Expected the disposable pre-visit schema at migration 117." >&2
  exit 1
fi
if [ "${#reviewed_visit_migrations[@]}" -ne 5 ]; then
  echo "Expected exactly five reviewed local visit migrations." >&2
  exit 1
fi

# Seed pre-existing records with no schedule: one legacy project and one request.
legacy_fixture='cf113574-1ae0-4e99-aaa0-2c60a8cf42b5'
visit_fixture='72aa4694-2094-4b07-9e04-9dae54b4c835'
run_local_sql "insert into public.projects (id, service, name, email, message, intake_context) values
  ('$legacy_fixture', 'website', 'Fictional legacy project', 'legacy@example.invalid', 'Keep this old record', '{}'),
  ('$visit_fixture', 'visit-request', 'Fictional old visit', 'visit@example.invalid', 'Keep this unscheduled request', '{\"kind\":\"visit_request\"}');"
preservation_before="$(run_local_sql "$(cat scripts/calmer-verify-project-preservation.sql)")"
cp "${reviewed_visit_migrations[@]}" "$rehearsal_root/supabase/migrations/"
supabase migration up --local --workdir "$rehearsal_root"
preservation_after="$(run_local_sql "$(cat scripts/calmer-verify-project-preservation.sql)")"
if [ -z "$preservation_before" ] || [ "$preservation_before" != "$preservation_after" ]; then
  echo "Existing project count, timezone or values changed in reviewed local visit migrations." >&2
  exit 1
fi
visit_versions="$(run_local_sql "select string_agg(version, ',' order by version)
  from supabase_migrations.schema_migrations where version in ('118','119','120','121','122')")"
unscheduled="$(run_local_sql "select count(*) from public.projects where id in ('$legacy_fixture', '$visit_fixture')
  and visit_scheduled_start is null and visit_scheduled_end is null and visit_claim_digest is null
  and visit_claim_expires_at is null and visit_change_request is null and visit_route_check is null")"
if [ "$visit_versions" != "118,119,120,121,122" ] || [ "$unscheduled" != "2" ] ||
  [ "$(run_local_sql 'select count(*) from visit_internal.daily_capacity')" != "0" ]; then
  echo "Reviewed local visit migrations did not preserve both fixtures as unscheduled and unclaimed." >&2
  exit 1
fi
echo "Disposable visit boundary verified: 118–122 preserved both fictional records; no booking or claim was backfilled."
run_local_sql "delete from public.projects where id in ('$legacy_fixture', '$visit_fixture')"

if [ "${#post_visit_migrations[@]}" -gt 0 ]; then
  cp "${post_visit_migrations[@]}" "$rehearsal_root/supabase/migrations/"
  echo "Applying remaining repository migrations to the disposable local stack."
  supabase migration up --local --workdir "$rehearsal_root"
fi
verify_history "$expected_history"

# Reuse the same read-only metadata gate an operator can run before hosted
# rollout. The local job must cover operational claim and the browser denial
# added after the original reviewed schedule/claim column batch.
echo "Checking CALMER operational visit schema and grants at the disposable head."
calmer_readiness="$(run_local_sql "$(cat scripts/calmer-hosted-visit-readiness.sql)")"
if [ -z "$calmer_readiness" ] || grep -qv '|t$' <<< "$calmer_readiness"; then
  printf '%s\n' "$calmer_readiness" >&2
  echo "CALMER operational visit database prerequisites did not pass." >&2
  exit 1
fi

echo "Running the real schema, RLS, grant, and provider-workflow database gate at the repository head."
npm run verify:database

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  verified_head="$(run_local_sql "select max(version) from supabase_migrations.schema_migrations")"
  if ! [[ "$verified_head" =~ ^[0-9]+$ ]]; then
    echo "Rehearsal did not produce a valid database head." >&2
    exit 1
  fi
  printf 'verified_baseline=%s\nverified_head=%s\n' "$baseline_head" "$verified_head" >> "$GITHUB_OUTPUT"
fi

echo "Hosted-like disposable-local migration rehearsal passed: 106 → 110 → 111 (107–109 absent), then the current repository head."
