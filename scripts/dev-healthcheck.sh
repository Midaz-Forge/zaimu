#!/bin/sh
# Docker invokes this inside a development service. Only PID 1 is signalled.
# `dev-healthcheck.sh frontend` probes the Vite server; any other arguments name the backend checks to run
# (api, consumers, postgres, rabbitmq, redis; none runs them all).
probe() {
  if [ "${1:-}" = frontend ]; then
    bun -e 'const response = await fetch(`http://127.0.0.1:${process.env.PORT || 5173}/`, { redirect: "error", signal: AbortSignal.timeout(5000) }); await response.body?.cancel(); process.exit(response.ok ? 0 : 1)'
  else
    bun run --cwd backend scripts/dev-healthcheck.ts "$@"
  fi
}

if probe "$@"; then
  echo 0 > /tmp/zaimu-dev-health-failures
  exit 0
fi

started=$(cat /tmp/zaimu-dev-started-at 2>/dev/null || date +%s)
now=$(date +%s)
if [ "$((now - started))" -lt 300 ]; then
  exit 1
fi

failures=$(cat /tmp/zaimu-dev-health-failures 2>/dev/null || echo 0)
failures=$((failures + 1))
echo "$failures" > /tmp/zaimu-dev-health-failures
if [ "$failures" -ge 3 ]; then
  echo 'Health checks failed three times; restarting development container.'
  kill -TERM 1
fi
exit 1
