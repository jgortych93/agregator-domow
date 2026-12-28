#!/bin/sh
# Serwer MCP (stdio) dla dowolnego klienta. Aplikacja musi działać: ./start.sh
# Klienci okienkowi mają ubogi PATH, więc dopisujemy zwykłe miejsca Node.js. Na stdout idzie tylko protokół.
PATH="$HOME/.local/opt/node/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"
exec node "$(dirname "$0")/apps/mcp/src/main.ts"
