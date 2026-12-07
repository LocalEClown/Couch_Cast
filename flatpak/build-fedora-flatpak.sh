#!/usr/bin/env bash
set -euo pipefail

# CouchCast — Fedora Linux Flatpak Build & Install Script
# Tested on Fedora Workstation 41+, Silverblue, Kinoite, and Bazzite.
# Run from the project root directory.

if [[ ! -f flatpak/org.couchcast.TwitchTV.yml ]]; then
  echo "Error: Run this script from the CouchCast project root (missing flatpak/org.couchcast.TwitchTV.yml)." >&2
  exit 1
fi

echo "==> 1. Ensuring Flatpak and flatpak-builder are installed on Fedora"
if command -v rpm-ostree >/dev/null 2>&1; then
  echo "Detected immutable Fedora Atomic Desktop (Silverblue/Kinoite)."
  echo "Ensure flatpak-builder is installed in a toolbox or via rpm-ostree."
else
  sudo dnf install -y flatpak flatpak-builder
fi

echo "==> 2. Adding Flathub remote (user scope)"
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo

echo "==> 3. Building & installing org.couchcast.TwitchTV Flatpak (builds Vite dist/ inside Freedesktop Node 22 SDK)"
flatpak-builder \
  --force-clean \
  --user \
  --install-deps-from=flathub \
  --install \
  build-dir \
  flatpak/org.couchcast.TwitchTV.yml

echo "==> Done! Launch CouchCast from your app launcher or via:"
echo "    flatpak run org.couchcast.TwitchTV"
