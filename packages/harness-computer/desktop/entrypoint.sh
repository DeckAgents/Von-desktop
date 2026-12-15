#!/usr/bin/env bash
set -euo pipefail

GEOMETRY="${DECK_GEOMETRY:-1280x800}"
export DISPLAY=:1

Xvfb :1 -screen 0 "${GEOMETRY}x24" -nolisten tcp &
for _ in $(seq 1 40); do
  xdpyinfo -display :1 >/dev/null 2>&1 && break
  sleep 0.25
done

dbus-daemon --system --fork >/dev/null 2>&1 || true
xfce4-session >/tmp/xfce.log 2>&1 &

x11vnc -display :1 -forever -shared -nopw -rfbport 5900 -noxdamage >/tmp/x11vnc.log 2>&1 &

exec websockify --web=/usr/share/novnc 6080 localhost:5900
