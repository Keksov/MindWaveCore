#!/usr/bin/env bash
# LAD1.1 (load-aware-deadlines): поиск сроков ожидания в продакшен-коде рабочего пространства.
#
#   bash MindWaveCore/docs/load-aware-deadlines/find-deadlines.sh          — все строки «репо/файл:строка:код»
#   bash MindWaveCore/docs/load-aware-deadlines/find-deadlines.sh --check  — файлы, которых нет в описи (код 1)
#
# Запускать можно откуда угодно. Ищет по `git ls-files` каждого репозитория: корневой .gitignore прячет
# продуктовые папки от поиска из корня. `--text` — из-за NUL в spectrogram-session.ts.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../../.." || exit 1

TIMERS='setTimeout\(|setInterval\(|AbortSignal\.timeout|_TIMEOUT|TIMEOUT_|[tT]imeoutMs|[tT]imeout:|idleTimeout|DEADLINE|[dD]eadline|_MS\b *[=:]|_SEC\b *[=:]|WaitFor(Single|Multiple)Object|GetTickCount|\bSleep\(|WaitFor\(|Bun\.sleep|Atomics\.wait|requestIdleCallback|timeout /t'
CLOCKS='now\(\) *[-<>]'
REPOS='GnauralCore HostKitCore BodyMonitorCore MindWaveCore Gnauralcity SpectrumCore SharedPasCore'
SKIP='\.test\.ts$|(^|/)(tests?|examples|uitest|node_modules|dist|public|benchmarks?|docs|translab)/|gnaural-fake-engine|/probe-[^/]*\.ts$'

find_all() {
  local repo
  for repo in $REPOS; do
    (
      cd "$repo" || exit 0
      git ls-files -z -- '*.ts' '*.vue' '*.js' '*.mjs' '*.cjs' '*.pas' '*.pp' '*.lpr' '*.dpr' '*.inc' '*.html' \
        | grep -zvE "$SKIP" \
        | xargs -0 grep -nIHE --text "$TIMERS|$CLOCKS" 2>/dev/null \
        | sed "s#^#$repo/#"
    )
  done
}

if [ "${1:-}" != "--check" ]; then
  find_all
  exit 0
fi

INVENTORY="$HERE/load-aware-deadlines-inventory.md"
missing=0
total=0
while IFS= read -r file; do
  total=$((total + 1))
  if ! grep -qF "$(basename "$file")" "$INVENTORY"; then
    echo "нет в описи: $file"
    missing=$((missing + 1))
  fi
done < <(find_all | cut -d: -f1 | sort -u)
echo "файлов с находками: $total, без описания: $missing"
[ "$total" -gt 0 ] && [ "$missing" -eq 0 ]
