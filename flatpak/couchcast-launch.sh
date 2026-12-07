#!/usr/bin/env bash
set -euo pipefail

# Hardware-accelerated 10-foot TV launch wrapper for Fedora Workstation, Silverblue, and Kinoite.
# Enables Wayland Ozone, VA-API 1080p60 H.264/HEVC decoding, and fullscreen kiosk layout.

EXTRA_ARGS=(
  "--ozone-platform-hint=auto"
  "--enable-features=UseOzonePlatform,VaapiVideoDecodeLinuxGL,VaapiIgnoreDriverChecks,CanvasOopRasterization"
  "--disable-features=UseChromeOSDirectVideoDecoder"
  "--enable-gpu-rasterization"
  "--enable-zero-copy"
  "--ignore-gpu-blocklist"
  "--autoplay-policy=no-user-gesture-required"
  "--start-fullscreen"
)

if [[ "${XDG_SESSION_TYPE:-}" == "wayland" ]]; then
  EXTRA_ARGS+=("--ozone-platform=wayland")
fi

exec zypak-wrapper /app/main/electron /app/couchcast/electron-main.mjs "${EXTRA_ARGS[@]}" "$@"
