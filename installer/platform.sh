#!/usr/bin/env bash
# Shared, side-effect-free OS classification for the installer and its regression tests.
vps_manager_platform_supported() {
 local distro="${1:-}" version="${2:-}"
 case "$distro" in
  ubuntu) [[ "$version" =~ ^(22\.04|24\.04|26\.04)(\.[0-9]+)?$ ]] ;;
  debian) [[ "$version" =~ ^(12|13)(\.[0-9]+)?$ ]] ;;
  *) return 1 ;;
 esac
}
