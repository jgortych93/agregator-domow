#!/bin/sh
# Buduje i uruchamia aplikację: http://localhost:8787
cd "$(dirname "$0")" || exit 1
PATH="$HOME/.local/opt/node/bin:$PATH"
[ -d node_modules ] || npm ci || exit 1
npm run build && exec npm start
