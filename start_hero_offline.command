#!/bin/bash
cd "$(dirname "$0")" || exit 1
echo "============================================================"
echo "  HERO - Offline Local Command Node Launcher (macOS)"
echo "============================================================"

if [ ! -f "backend/dist/index.js" ] || [ ! -f "frontend/out/index.html" ]; then
  echo "[ERROR] Missing backend/dist/index.js or frontend/out/index.html"
  exit 1
fi

lsof -t -i :5001 -i :3005 2>/dev/null | xargs kill 2>/dev/null || true
sleep 1

(cd backend && node dist/index.js) &
BACKEND_PID=$!
node scripts/serve-offline.js &
WEB_PID=$!

trap 'kill $BACKEND_PID $WEB_PID 2>/dev/null' EXIT INT TERM
sleep 2
LAN_IP=$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || echo "127.0.0.1")
echo "Web Portal: http://127.0.0.1:3005/login (LAN: http://${LAN_IP}:3005/login)"
echo "Backend API: http://${LAN_IP}:5001"
open "http://127.0.0.1:3005/login"
wait
