#!/usr/bin/env bash
# Initial supported profile: dedicated Debian 12/13 or Ubuntu 22.04/24.04/26.04 host, systemd, public IPv4.
set -euo pipefail
umask 077
server_ip='' check_only=0 source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
while (($#)); do
 case "$1" in
  --ip) server_ip="${2:?Missing IP}"; shift 2;;
  --source) source_dir="${2:?Missing release directory}"; shift 2;;
  --check) check_only=1; shift;;
  *) echo 'Usage: install.sh --ip PUBLIC_IPV4 [--source RELEASE_DIRECTORY] [--check]' >&2; exit 1;;
 esac
done
[[ $EUID -eq 0 ]] || { echo 'Run the installer as root.' >&2; exit 1; }
[[ -f /etc/os-release && -d /run/systemd/system ]] || { echo 'A supported systemd Linux host is required.' >&2; exit 1; }
. /etc/os-release
. "$source_dir/installer/platform.sh"
if ! vps_manager_platform_supported "$ID" "$VERSION_ID"; then
 printf 'Detected %s %s. Supported: Debian 12/13, Ubuntu 22.04/24.04/26.04.\n' "$ID" "$VERSION_ID" >&2
 exit 1
fi
command -v python3 >/dev/null || { echo 'Install python3 before running this installer.' >&2; exit 1; }
python3 - "$server_ip" <<'PY'
import ipaddress,sys
try:
 ip=ipaddress.ip_address(sys.argv[1]);assert ip.version==4 and ip.is_global
except (ValueError,AssertionError):raise SystemExit('Provide the public IPv4 address with --ip.')
PY
[[ -f "$source_dir/release.json" && -f "$source_dir/build/index.html" ]] || { echo 'Use the prebuilt server release, not an unbuilt source checkout.' >&2; exit 1; }

# Upgrade compatibility gate: refuse downgrades and releases that need a newer
# platform than the one currently installed. The previous release stays on disk
# untouched when this gate or any later step fails, so recovery is a restart.
current_release=/opt/vps-manager/current/release.json
if [[ -f "$current_release" ]]; then
 current_version=$(python3 -c "import json;print(json.load(open('$current_release'))['version'])")
 new_version=$(python3 -c "import json;print(json.load(open('$source_dir/release.json'))['version'])")
 new_min=$(python3 -c "import json;print(json.load(open('$source_dir/release.json')).get('minPlatform','0.0.0'))")
 python3 - "$current_version" "$new_version" "$new_min" <<'PYGATE' || { echo 'Upgrade refused by the compatibility gate; the installed release is unchanged.' >&2; exit 1; }
import sys,re
def parse(value):
    match=re.fullmatch(r'([0-9]+(?:\.[0-9]+){0,3})(?:-([0-9A-Za-z.]+))?',value)
    if not match: raise SystemExit('unparseable version: '+value)
    core=tuple(int(part) for part in match.group(1).split('.'))
    suffix=match.group(2)
    return core,(suffix.split('.') if suffix else None)
def key_of(value):
    core,suffix=parse(value)
    if suffix is None: return core+(9,),[]
    parts=[]
    for segment in suffix:
        if re.fullmatch(r'[0-9]+',segment): parts.append((0,int(segment)))
        else: parts.append((1,segment))
    return core+(0,),parts
def padded_pair(left,right):
    width=max(len(left),len(right))
    return left+[(0,0)]*(width-len(left)),right+[(0,0)]*(width-len(right))
current_raw,new_raw,min_raw=sys.argv[1],sys.argv[2],sys.argv[3]
current_core,current_pre=key_of(current_raw)
new_core,new_pre=key_of(new_raw)
if (new_core,new_pre)<(current_core,current_pre):
    raise SystemExit('downgrade refused: installed '+current_raw+' is newer than '+new_raw)
min_core,min_pre=key_of(min_raw) if min_raw!='0.0.0' else ((0,),(9,))
if (current_core,current_pre)<(min_core,min_pre):
    raise SystemExit('release '+new_raw+' needs platform >= '+min_raw+'; installed '+current_raw)
print('compatible')
PYGATE
fi
release_id="$(python3 - "$source_dir" <<'PY'
import pathlib,hashlib,json,sys,re
root=pathlib.Path(sys.argv[1]).resolve();manifest=json.loads((root/'release.json').read_text())
assert manifest['mode']=='server' and re.fullmatch(r'[0-9A-Za-z._-]{1,64}',manifest['version'])
for name,expected in manifest['files'].items():
 path=root/name
 assert not path.is_symlink() and path.resolve().is_relative_to(root)
 assert hashlib.sha256(path.read_bytes()).hexdigest()==expected, 'Release integrity failed: '+name
print(manifest['version'])
PY
)"
case "$(uname -m)" in x86_64) node_arch=x64;; aarch64|arm64) node_arch=arm64;; *) echo 'Supported architectures: x86_64 and arm64.' >&2; exit 1;; esac
memory_kb="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
((memory_kb >= 900000)) || { echo 'This initial profile needs at least 1 GB RAM.' >&2; exit 1; }
free_kb="$(df -Pk /opt | awk 'END{print $4}')"
((free_kb >= 1048576)) || { echo 'Keep at least 1 GB free on the installation filesystem.' >&2; exit 1; }
if [[ ! -f /etc/vps-manager/installed ]]; then
 if python3 - <<'PYPORTS'
from pathlib import Path
for file in ['/proc/net/tcp','/proc/net/tcp6']:
 if not Path(file).exists():continue
 for line in Path(file).read_text().splitlines()[1:]:
  parts=line.split()
  if parts[3]=='0A' and int(parts[1].split(':')[1],16) in (80,443):raise SystemExit(0)
raise SystemExit(1)
PYPORTS
 then echo 'Ports 80/443 are in use. Existing services were preserved; use a dedicated host or prepare an explicit proxy integration.' >&2; exit 1; fi
 if dpkg-query -W -f='${Status}' nginx 2>/dev/null | grep -q 'install ok installed'; then echo 'An existing nginx installation needs an explicit proxy integration. No configuration was changed.' >&2; exit 1; fi
fi
printf 'Preflight passed: %s %s, %s, %s MiB RAM, %s MiB free.\n' "$ID" "$VERSION_ID" "$node_arch" "$((memory_kb/1024))" "$((free_kb/1024))"
((check_only==0)) || exit 0
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl xz-utils nginx python3-venv unzip
install -d -m 0755 /opt/vps-manager /opt/vps-manager/releases /etc/vps-manager /var/lib/vps-manager-acme
if [[ ! -x /opt/vps-manager/node/bin/node ]]; then
 node_version=24.22.3
 node_archive="node-v${node_version}-linux-${node_arch}.tar.xz"
 download_dir="$(mktemp -d)"
 trap 'rm -rf -- "$download_dir"' EXIT
 curl --proto '=https' --tlsv1.2 -fsSL "https://nodejs.org/dist/v${node_version}/${node_archive}" -o "$download_dir/$node_archive"
 curl --proto '=https' --tlsv1.2 -fsSL "https://nodejs.org/dist/v${node_version}/SHASUMS256.txt" -o "$download_dir/SHASUMS256.txt"
 (cd "$download_dir" && grep -E "  ${node_archive}$" SHASUMS256.txt | sha256sum -c -)
 tar -xJf "$download_dir/$node_archive" -C /opt/vps-manager
 ln -sfn "/opt/vps-manager/node-v${node_version}-linux-${node_arch}" /opt/vps-manager/node
fi
/opt/vps-manager/node/bin/node -e "if(Number(process.versions.node.split('.')[0])!==24 || typeof require('node:crypto').argon2!=='function')process.exit(1)"
getent group vpsmanager >/dev/null || groupadd --system vpsmanager
id vpsmanager >/dev/null 2>&1 || useradd --system --gid vpsmanager --no-create-home --home-dir /var/lib/vps-manager --shell /usr/sbin/nologin vpsmanager
id vpsagent >/dev/null 2>&1 || useradd --system --gid vpsmanager --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin vpsagent
# The workload service reads and repairs maildirs (vacation sweeps, webmail
# listings); give the service account membership in the vmail group when the
# mail bundle is installed.
if getent group vmail >/dev/null; then usermod -aG vmail vpsmanager 2>/dev/null || true; fi
install -d -m 0700 -o vpsmanager -g vpsmanager /var/lib/vps-manager
install -d -m 2750 -o vpsmanager -g www-data /var/lib/vps-manager-apps
if [[ ! -f /etc/vps-manager/agent.key ]]; then /opt/vps-manager/node/bin/node -e "require('node:fs').writeFileSync('/etc/vps-manager/agent.key',require('node:crypto').randomBytes(32),{flag:'wx',mode:0o640})"; fi
chown root:vpsmanager /etc/vps-manager/agent.key
chmod 0640 /etc/vps-manager/agent.key
if [[ ! -f /etc/vps-manager/workload.key ]]; then /opt/vps-manager/node/bin/node -e "require('node:fs').writeFileSync('/etc/vps-manager/workload.key',require('node:crypto').randomBytes(32),{flag:'wx',mode:0o600})"; fi
chown root:vpsmanager /etc/vps-manager/workload.key
chmod 0640 /etc/vps-manager/workload.key
install -d -m 0751 -o root -g root /var/lib/vps-manager-work
python3 - "$server_ip" <<'PY'
import json,sys,pathlib,os
p=pathlib.Path('/etc/vps-manager/config.json')
desired={'name':'Portside','serverIP':sys.argv[1],'dataDirectory':'/var/lib/vps-manager','staticDirectory':'/opt/vps-manager/current/build','controlSocket':'/run/vps-manager/control.sock','agentSocket':'/run/vps-manager-agent/agent.sock','agentKey':'/etc/vps-manager/agent.key','workloadSocket':'/run/vps-manager-workload/workload.sock','workloadKey':'/etc/vps-manager/workload.key','workDirectory':'/var/lib/vps-manager-work','appsDirectory':'/var/lib/vps-manager-apps'}
if p.exists():
 old=json.loads(p.read_text());assert old['serverIP']==sys.argv[1], 'Changing the installed IP needs a separate migration.'
 if any(old.get(k)!=v for k,v in desired.items() if k!='serverIP'):
  merged={**old,**{k:v for k,v in desired.items() if k not in old or k!='serverIP'}}
  staged=p.with_suffix('.new');staged.write_text(json.dumps(merged,indent=2)+'\n');os.chmod(staged,0o640);os.replace(staged,p)
else:
 staged=p.with_suffix('.new');staged.write_text(json.dumps(desired,indent=2)+'\n');os.chmod(staged,0o640);os.replace(staged,p)
PY
chown root:vpsmanager /etc/vps-manager/config.json
release_path="/opt/vps-manager/releases/$release_id"
if [[ ! -d "$release_path" ]]; then
 rm -rf -- "$release_path.staging"
 install -d -m 0755 "$release_path.staging"
 cp -a "$source_dir/." "$release_path.staging/"
 chmod -R a+rX "$release_path.staging"
 mv -T "$release_path.staging" "$release_path"
fi
ln -sfn "$release_path" /opt/vps-manager/current.new
mv -Tf /opt/vps-manager/current.new /opt/vps-manager/current
install -m 0644 "$source_dir/installer/control.service" /etc/systemd/system/vps-manager.service
install -m 0644 "$source_dir/installer/agent.service" /etc/systemd/system/vps-manager-agent.service
install -m 0644 "$source_dir/installer/workload.service" /etc/systemd/system/vps-manager-workload.service
install -d -o vpsmanager -g vpsmanager -m 0700 /var/backups/vps-manager
install -d -m 0770 -o root -g vpsmanager /srv/vps-manager-storage 2>/dev/null || true
chgrp -R vpsmanager /srv/vps-manager-storage 2>/dev/null || true
find /srv/vps-manager-storage -type d -exec chmod g+rwx {} + 2>/dev/null || true
find /srv/vps-manager-storage -type f -exec chmod g+rw {} + 2>/dev/null || true
if [[ ! -d /home/vpsmanager/.ssh ]]; then install -d -o vpsmanager -g vpsmanager -m 0700 /home/vpsmanager/.ssh; fi
install -m 0644 "$source_dir/installer/renew.service" /etc/systemd/system/vps-manager-renew.service
install -m 0644 "$source_dir/installer/renew.timer" /etc/systemd/system/vps-manager-renew.timer
chmod 0755 "$release_path/installer/reload-tls.sh"
cat > /usr/local/bin/vps-manager <<'CLI'
#!/usr/bin/env bash
exec /opt/vps-manager/node/bin/node /opt/vps-manager/current/server/cli.mjs "$@"
CLI
chmod 0755 /usr/local/bin/vps-manager
# Only the fresh nginx default installed above is removed; existing hosts are rejected in preflight.
if [[ ! -f /etc/vps-manager/installed ]]; then rm -f /etc/nginx/sites-enabled/default; fi
if [[ ! -f /etc/nginx/sites-available/vps-manager ]]; then
cat > /etc/nginx/sites-available/vps-manager.new <<NGINX
server {
 listen 80 default_server;
 server_name $server_ip;
 if (\$host != $server_ip) { return 444; }
 access_log off;
 location ^~ /.well-known/acme-challenge/ { root /var/lib/vps-manager-acme; default_type text/plain; }
 location / { return 301 https://$server_ip\$request_uri; }
}
NGINX
mv -f /etc/nginx/sites-available/vps-manager.new /etc/nginx/sites-available/vps-manager
fi
ln -sfn /etc/nginx/sites-available/vps-manager /etc/nginx/sites-enabled/vps-manager
nginx -t
systemctl enable --now nginx
systemctl reload nginx
# Mark our managed configuration before certificate issuance so an interrupted first install is resumable.
install -m 0600 /dev/null /etc/vps-manager/installed
if [[ ! -x /opt/vps-manager/certbot/bin/certbot ]]; then
 python3 -m venv /opt/vps-manager/certbot
 /opt/vps-manager/certbot/bin/pip install --disable-pip-version-check 'certbot==5.4.0' 'certbot-nginx==5.4.0'
fi
if ! /opt/vps-manager/certbot/bin/certbot plugins 2>/dev/null | grep -q '\* nginx'; then
 /opt/vps-manager/certbot/bin/pip install --disable-pip-version-check 'certbot-nginx'
fi
/opt/vps-manager/certbot/bin/certbot certonly --non-interactive --agree-tos --register-unsafely-without-email --preferred-profile shortlived --webroot --webroot-path /var/lib/vps-manager-acme --ip-address "$server_ip" --cert-name vps-manager-ip --keep-until-expiring
cat > /etc/nginx/sites-available/vps-manager.new <<NGINX
server {
 listen 80 default_server;
 server_name $server_ip;
 if (\$host != $server_ip) { return 444; }
 access_log off;
 location ^~ /.well-known/acme-challenge/ { root /var/lib/vps-manager-acme; default_type text/plain; }
 location / { return 301 https://$server_ip\$request_uri; }
}
NGINX
cat >> /etc/nginx/sites-available/vps-manager.new <<NGINX
server {
 listen 443 ssl default_server;
 server_name $server_ip;
 if (\$host != $server_ip) { return 444; }
 ssl_certificate /etc/letsencrypt/live/vps-manager-ip/fullchain.pem;
 ssl_certificate_key /etc/letsencrypt/live/vps-manager-ip/privkey.pem;
 ssl_protocols TLSv1.2 TLSv1.3;
 access_log off;
 client_max_body_size 16k;
 add_header Strict-Transport-Security "max-age=86400" always;
 location ~ ^/apps/(?<app_slug>[^/]+)(?<app_path>/.*)?$ {
  alias /var/lib/vps-manager-apps/\$app_slug/current\$app_path;
  index index.html;
 }
 location ^~ /api/ {
  client_max_body_size 32m;
  proxy_pass http://unix:/run/vps-manager/control.sock;
  proxy_set_header Host $server_ip;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_read_timeout 60s;
 }
 location / {
  proxy_pass http://unix:/run/vps-manager/control.sock;
  proxy_set_header Host $server_ip;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_read_timeout 20s;
 }
}
NGINX
mv -f /etc/nginx/sites-available/vps-manager.new /etc/nginx/sites-available/vps-manager
systemctl daemon-reload
systemctl enable --now vps-manager-agent.service vps-manager-workload.service vps-manager.service vps-manager-renew.timer
systemctl restart vps-manager-agent.service vps-manager-workload.service vps-manager.service
nginx -t
systemctl reload nginx
# No claim is issued until the public URL passes normal CA and hostname validation.
if ! curl --proto '=https' --tlsv1.2 --fail --silent --show-error --retry 5 --retry-delay 2 "https://$server_ip/api/setup/status" >/dev/null; then
 echo 'Control service health check failed. Service status and startup logs follow:' >&2
 systemctl --no-pager --full status vps-manager-agent.service vps-manager-workload.service vps-manager.service >&2 || true
 journalctl --no-pager -u vps-manager-agent.service -u vps-manager-workload.service -u vps-manager.service -n 40 >&2 || true
 exit 1
fi
vps-manager claim
printf '\nInstalled %s. Monitoring and Security are connected; process/database/mail tools remain previews.\n' "$release_id"
# Lean-RAM database profile when the engines are present (small-VPS default).
if command -v mariadbd >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -q mariadb; then
 cat > /etc/mysql/mariadb.conf.d/60-portside-lean.cnf <<'CNF'
# Portside lean profile: small VPS, low RAM target, durability preserved.
[mysqld]
innodb_buffer_pool_size = 64M
innodb_log_buffer_size = 8M
key_buffer_size = 8M
max_connections = 30
performance_schema = OFF
skip_name_resolve = ON
tmp_table_size = 16M
max_heap_table_size = 16M
CNF
 systemctl restart mariadb 2>/dev/null || true
fi
if command -v postgres >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -q "^postgresql"; then
 PGVER=$(ls /etc/postgresql 2>/dev/null | head -1)
 if [ -n "$PGVER" ]; then
  mkdir -p "/etc/postgresql/$PGVER/main/conf.d"
  cat > "/etc/postgresql/$PGVER/main/conf.d/99-portside-lean.conf" <<'PGCONF'
# Portside lean profile
shared_buffers = 32MB
max_connections = 20
effective_cache_size = 128MB
work_mem = 2MB
maintenance_work_mem = 32MB
wal_buffers = 4MB
autovacuum_max_workers = 2
PGCONF
  systemctl restart "postgresql@$PGVER-main" 2>/dev/null || systemctl restart postgresql 2>/dev/null || true
 fi
fi

# Optional mail bundle: self-hosted SMTP/IMAP (postfix+dovecot). Only installed
# when MAIL_BUNDLE=1 is exported; the dashboard works without it and reports
# send functionality as unconfigured.
if [[ "${MAIL_BUNDLE:-0}" == "1" ]]; then
 export DEBIAN_FRONTEND=noninteractive
 apt-get -y install postfix dovecot-imapd dovecot-sieve >/tmp/vps-manager-mail-apt.log 2>&1 || { tail -5 /tmp/vps-manager-mail-apt.log >&2; }
 install -d -m 0750 -o vmail -g vmail /var/vmail 2>/dev/null || { useradd --system --uid 5000 --user-group --home-dir /var/vmail --shell /usr/sbin/nologin vmail || true; install -d -m 0750 -o vmail -g vmail /var/vmail; }
 # The workload service reads and repairs maildirs (vacation sweeps, webmail
 # listings), so it needs the vmail group now that the mail store exists.
 usermod -aG vmail vpsmanager 2>/dev/null || true
 cat > /etc/vps-manager/mail.env <<MILENV
# SMTP submission used by the dashboard webmail (postfix on localhost).
# Outbound delivery to the internet additionally depends on provider policy
# (port 25), PTR/rDNS for the IP and domain reputation.
MAIL_ENABLED=1
MILENV
 chmod 0640 /etc/vps-manager/mail.env
 postconf -e "virtual_mailbox_domains=/etc/vps-manager/mail-domains" 2>/dev/null || true
 postconf -e "virtual_mailbox_base=/var/vmail" 2>/dev/null || true
 postconf -e "virtual_mailbox_maps=hash:/etc/vps-manager/mail-maps" 2>/dev/null || true
 touch /etc/vps-manager/mail-aliases
 postmap /etc/vps-manager/mail-aliases 2>/dev/null || true
 chmod 0644 /etc/vps-manager/mail-aliases /etc/vps-manager/mail-aliases.db 2>/dev/null || true
 postconf -e "virtual_alias_maps=hash:/etc/vps-manager/mail-aliases" 2>/dev/null || true
 postconf -e "virtual_uid_maps=static:5000" 2>/dev/null || true
 postconf -e "virtual_gid_maps=static:5000" 2>/dev/null || true
 postconf -e "mynetworks=127.0.0.0/8 [::1]/128" 2>/dev/null || true
 postconf -e "home_mailbox=" 2>/dev/null || true
 postconf -e "virtual_transport=virtual" 2>/dev/null || true
 grep -q "^dovecot" /etc/postfix/master.cf 2>/dev/null || cat >> /etc/postfix/master.cf <<'MCF'
dovecot   unix  -       n       n       -       -       pipe
  flags=DRhu user=vmail:vmail argv=/usr/lib/dovecot/dovecot-lda -f ${sender} -d ${recipient}
MCF
 chmod 0644 /etc/vps-manager/mail-maps /etc/vps-manager/mail-maps.db 2>/dev/null || true
 touch /etc/vps-manager/mail-domains /etc/vps-manager/mail-maps
 postmap /etc/vps-manager/mail-maps 2>/dev/null || true
 cat > /tmp/99-vm-24.conf <<DOVECONF
dovecot_config_version = 2.4.0
passdb passwd-file {
  driver = passwd-file
  default_password_scheme = SHA512-CRYPT
  passwd_file_path = /etc/dovecot/vmail.passwd
}
userdb passwd-file {
  driver = passwd-file
  passwd_file_path = /etc/dovecot/vmail.passwd
  fields {
    uid:default = vmail
    gid:default = vmail
    home:default = /var/vmail/%{domain}/%{user}
  }
}
mail_driver = maildir
mail_path = /var/vmail/%{domain}/%{user}
first_valid_uid = 5000
last_valid_uid = 5000
protocol lda {
  mail_plugins = sieve
}
protocol lmtp {
  mail_plugins = sieve
}
DOVECONF
 cat > /tmp/99-vm-23.conf <<DOVECONF
passdb {
  driver = passwd-file
  args = scheme=SHA512-CRYPT username_format=%u /etc/dovecot/vmail.passwd
}
userdb {
  driver = static
  args = uid=vmail gid=vmail home=/var/vmail/%d/%n
}
mail_location = maildir:/var/vmail/%d/%n
first_valid_uid = 5000
last_valid_uid = 5000
DOVECONF
 install -m 0644 /tmp/99-vm-24.conf /etc/dovecot/conf.d/99-vps-manager.conf
 if ! doveconf -n >/dev/null 2>&1; then install -m 0644 /tmp/99-vm-23.conf /etc/dovecot/conf.d/99-vps-manager.conf; fi
 rm -f /tmp/99-vm-24.conf /tmp/99-vm-23.conf
 touch /etc/dovecot/vmail.passwd
 chmod 0644 /etc/dovecot/conf.d/99-vps-manager.conf
 chgrp dovecot /etc/dovecot/vmail.passwd
 chmod 0640 /etc/dovecot/vmail.passwd
 systemctl enable --now dovecot.service >/dev/null 2>&1 || true
 systemctl reload postfix.service >/dev/null 2>&1 || systemctl restart postfix.service >/dev/null 2>&1 || true
fi
