#!/bin/sh
# Start serwera dla aplikacji na macOS. Numer procesu trafia do pliku, żeby dało się go zatrzymać.
cd "$(dirname "$0")/../.." || exit 1
PATH="$HOME/.local/opt/node/bin:$PATH"
echo $$ > "${DATA_DIR:-data}/server.pid"
[ -d node_modules ] || npm ci || exit 1
npm run build || exit 1
# exec: serwer przejmuje numer procesu tego skryptu
exec node --disable-warning=ExperimentalWarning apps/server/src/main.ts
