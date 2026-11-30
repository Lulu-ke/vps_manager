#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 ]] || { echo 'Run the bootstrap as root.' >&2; exit 1; }
for command in curl sha256sum python3 bash; do command -v "$command" >/dev/null || { echo "Required command: $command" >&2; exit 1; }; done
work_dir="$(mktemp -d)"
trap 'rm -rf -- "$work_dir"' EXIT
archive='vps-manager-0.1.0-alpha.101.tar.gz'
expected_sha='347f146c2477b84d5de8ffea432eb554f273af29ac2d8e416e25a93d0a06315d'
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location "https://github.com/Lulu-ke/vps_manager/releases/download/v0.1.0-alpha.101/$archive" -o "$work_dir/$archive"
printf '%s  %s\n' "$expected_sha" "$work_dir/$archive" | sha256sum -c -
python3 - "$work_dir/$archive" "$work_dir/unpacked" <<'PYEXTRACT'
import pathlib,tarfile,sys
root=pathlib.Path(sys.argv[2]);root.mkdir()
with tarfile.open(sys.argv[1],'r:gz') as bundle:
 for member in bundle.getmembers():
  path=root/member.name
  assert not member.name.startswith('/') and path.resolve().is_relative_to(root.resolve())
  assert member.isfile() or member.isdir(), 'Release contains unsupported links or devices.'
 bundle.extractall(root)
PYEXTRACT
bash "$work_dir/unpacked/installer/install.sh" "$@"
