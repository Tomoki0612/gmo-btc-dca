#!/bin/sh
# Run from the dedicated checkout on the Umbrel host, never the PC checkout.
set -eu
cd "$(dirname "$0")"
umask 077
compose() { docker compose -p tsumibit-trial -f trial.yaml "$@"; }
case "${1:-}" in
  start)
    if [ "$(id -u)" != 1000 ]; then
      echo "UID 1000 の一般ユーザーで実行してください。" >&2
      exit 1
    fi
    test ! -L trial-data || exit 1
    mkdir -p trial-data
    test -w trial-data || exit 1
    compose up --build -d --wait --wait-timeout 120
    curl -fsS --max-time 5 http://127.0.0.1:18792/health | grep -q '"trial":true'
    test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:18792/api/settings)" = 401
    echo "試算専用の起動と未認証リクエストの拒否を確認しました。"
    ;;
  init)
    test -t 0 && test -t 1 || { echo "対話端末が必要です" >&2; exit 1; }
    compose exec web python -m app.admin init
    ;;
  status) compose ps ;;
  stop) compose stop ;;
  *) echo "使用方法: sh umbrel/trial.sh start|init|status|stop"; exit 2 ;;
esac
