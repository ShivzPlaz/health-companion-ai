#!/usr/bin/env bash
set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "========================================="
echo "   Starting Health Companion AI Stack   "
echo "========================================="

# Clean shutdown function
cleanup() {
    echo ""
    echo "Stopping all services..."
    if [ -n "$BACKEND_PID" ]; then
        kill "$BACKEND_PID" 2>/dev/null || true
    fi
    exit 0
}

trap cleanup SIGINT SIGTERM EXIT

# Start backend
echo "▶ Starting Backend (FastAPI on http://localhost:8000)..."
cd "$PROJECT_DIR/backend"
"$PROJECT_DIR/backend/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!

# Give backend a moment to initialize
sleep 1

# Start frontend
echo "▶ Starting Frontend (Vite on http://localhost:8080)..."
cd "$PROJECT_DIR"
npm run dev

