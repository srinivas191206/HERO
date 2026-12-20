#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/usr/local/bin:$PATH:/opt/homebrew/bin"

RESET="\033[0m"
BOLD="\033[1m"
CYAN="\033[36m"
GREEN="\033[32m"
YELLOW="\033[33m"
RED="\033[31m"
MAGENTA="\033[35m"

echo -e "${BOLD}${MAGENTA}============================================================${RESET}"
echo -e "${BOLD}${CYAN}  HERO - Offline Local Command Node Launcher (macOS)${RESET}"
echo -e "${BOLD}${MAGENTA}============================================================${RESET}"
echo

if ! command -v node >/dev/null 2>&1; then
  echo -e "${BOLD}${RED}[ERROR]${RESET} Node.js is not installed or not in PATH."
  read -r -p "Press Enter to close..."
  exit 1
fi

if [ ! -f "backend/dist/index.js" ] || [ ! -f "frontend/out/index.html" ] || [ ! -f "scripts/run-offline.js" ]; then
  echo -e "${BOLD}${RED}[ERROR]${RESET} Missing backend/dist/index.js, frontend/out/index.html, or scripts/run-offline.js"
  read -r -p "Press Enter to close..."
  exit 1
fi

echo -e "${BOLD}${YELLOW}[1/4] Clearing any existing processes on ports 5001 and 3005...${RESET}"
PIDS=$(lsof -t -i :5001 -i :3005 2>/dev/null | sort -u)
if [ -n "$PIDS" ]; then
  for PID in $PIDS; do
    echo -e "${YELLOW}  -> Killing PID ${PID}...${RESET}"
    kill "$PID" 2>/dev/null || true
  done
  sleep 1
  # Force kill any stubborn process still holding the ports
  REMAINING=$(lsof -t -i :5001 -i :3005 2>/dev/null | sort -u)
  if [ -n "$REMAINING" ]; then
    for PID in $REMAINING; do
      echo -e "${RED}  -> Force-killing PID ${PID}...${RESET}"
      kill -9 "$PID" 2>/dev/null || true
    done
    sleep 1
  fi
  echo -e "${GREEN}  -> Ports 5001 and 3005 cleared.${RESET}"
else
  echo -e "${GREEN}  -> Ports 5001 and 3005 are already free.${RESET}"
fi
echo

echo -e "${BOLD}${CYAN}[2/4] Starting Backend (:5001) and Web Portal (:3005)...${RESET}"
echo -e "${BOLD}${GREEN}[3/4] Opening browser when ready and streaming all logs here.${RESET}"
echo -e "${BOLD}${MAGENTA}[4/4] Launching Electron HERO Command Center desktop app...${RESET}"
echo

node scripts/run-offline.js --open --electron

echo
echo -e "${YELLOW}[HERO] Server stopped.${RESET}"
read -r -p "Press Enter to close..."
