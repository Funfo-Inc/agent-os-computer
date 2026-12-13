#!/usr/bin/env bash
# The local edition's clock. In the cloud the web host fires the timed jobs;
# here this loop does, once a minute, for the jobs that matter on one machine.
# Started by local/up.sh and stopped by local/down.sh.
set -uo pipefail

WEB_PORT="${LOCAL_WEB_PORT:-3100}"
BASE="http://127.0.0.1:${WEB_PORT}/api/internal/cron"
: "${CRON_SECRET:?CRON_SECRET must be set}"

fire() {
  # Quiet on success. A failure is one line in the log, and the next tick retries.
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 120 -H "Authorization: Bearer ${CRON_SECRET}" "${BASE}/$1" || echo "000")"
  if [ "$code" != "200" ]; then echo "$(date '+%Y-%m-%d %H:%M:%S') $1 -> $code"; fi
}

fire_local() {
  # A job only a local edition has: POST under /api/local.
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 300 -X POST -H "Authorization: Bearer ${CRON_SECRET}" "http://127.0.0.1:${WEB_PORT}/api/local/$1" || echo "000")"
  if [ "$code" != "200" ]; then echo "$(date '+%Y-%m-%d %H:%M:%S') local/$1 -> $code"; fi
}

minute=0
while true; do
  # Every minute: replies owed in groups and discussions, and tasks that are due.
  fire group-turns
  fire tasks-run-due
  # Every 5 minutes: runs that stopped without finishing, and deletions in progress.
  if [ $((minute % 5)) -eq 2 ]; then fire stale-run-sweep; fi
  if [ $((minute % 5)) -eq 3 ]; then fire data-deletion; fi
  # Every 30 minutes: files in transit. (Old run logs are deleted by the agent
  # computer itself after 5 days, since 0.287.0.)
  if [ $((minute % 30)) -eq 5 ]; then fire workspace-file-relay-sweep; fi
  # Every hour: updates to pre-built agents.
  if [ $((minute % 60)) -eq 0 ]; then fire specialist-auto-update; fi
  # Every 3 hours, first at half an hour in: move trace days older than the
  # retention window out of the live store into day files in the file store.
  # Without it the live store only grows, until trace pages run out of memory.
  # Not once a day: a Mac is not on at any fixed hour, and the job does
  # nothing when no day is old enough.
  if [ $((minute % 180)) -eq 30 ]; then fire observability-archive-sweep; fi
  # Every hour: keep what the two archive jobs wrote to this machine's disk
  # inside its size limit, oldest days first (LOCAL_ARCHIVE_MAX_BYTES).
  if [ $((minute % 60)) -eq 45 ]; then fire_local archive-trim; fi
  minute=$(((minute + 1) % 1440))
  sleep 60
done
