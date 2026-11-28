#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 ]] || { echo 'Run the bootstrap as root.' >&2; exit 1; }
for command in curl sha256sum python3 bash; do command -v "$command" >/dev/null || { echo "Required command: $command" >&2; exit 1; }; done
work_dir="$(mktemp -d)"
trap 'rm -rf -- "$work_dir"' EXIT
archive='vps-manager-0.1.0-alpha.19.tar.gz'
expected_sha='9f5b03cf9627be2ee38d5ca4d09bfae127e6e61950e67762b709e7e1d9301797'
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location "https://github.com/Lulu-ke/vps_manager/releases/download/v0.1.0-alpha.19/$archive" -o "$work_dir/$archive"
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
