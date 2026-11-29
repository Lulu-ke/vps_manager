# Portside — User Manual

Portside is the console for your VPS: applications, databases, email, domains, files, storage, monitoring, backups and security — all from the browser, all on your own server.

## Signing in
Open the dashboard address (default `https://YOUR-SERVER-IP`). Sign in with the administrator account created during setup. Forgot the password? Issue a private, single-use recovery link on the server with `sudo vps-manager recover` — it expires in 15 minutes and revokes all other sessions when used.

## The platform name
The console name (default “Portside”) lives in one place on the server. Change it in **Settings → Server settings → Platform name**: the sidebar, footer, alert emails and API responses pick it up immediately. No restart.

## Applications
Each application is an isolated systemd service: its own Linux user, port, logs and optional volumes. Deploys create immutable releases and flip a symlink, so a bad deploy is one click to roll back.

- **Sources**: zip upload, a GitHub repository (connect a repo to get push-webhook redeploys), or files already on the server.
- **Environment variables** are stored encrypted and injected into the service.
- **Health checks** probe every deploy before activation; unhealthy builds never go live.

## File manager & editor
Browse real server directories (applications, storage). Upload files (including zips), extract archives in place, create folders, rename, download and delete. The editor opens text files with syntax highlighting, auto-detected language (HTML, CSS, JavaScript, JSON, Python, …) or a manual override, find-in-file, line numbers and unsaved-change protection.

## Databases & web tools
Create MySQL/MariaDB or PostgreSQL databases with a dedicated single-database user; the password is shown once and stored encrypted; rotate it any time; deleting a database drops its user too.

- **Remote access** (MySQL) is opt-in per database: it creates the user for any host and makes MariaDB listen on all interfaces. Use strong passwords and prefer SSH tunnels.
- **Admin tools**: when phpMyAdmin or Adminer are installed on the server, direct links appear in Databases → Admin tools. Adminer handles both MySQL and PostgreSQL.
- **Query runner**: run SQL from the browser on a chosen database.

## Email
Self-hosted SMTP + IMAP (postfix/dovecot) ships as an optional bundle. Add a mail domain (with generated DKIM keys and ready-to-publish SPF/DKIM/DMARC records), create mailboxes with quotas, use webmail (mailbox-scoped sessions), forwarders with loop detection, and per-mailbox **autoresponders** that reply once per sender per day. Outbound delivery to the internet also depends on provider port-25 policy, PTR/rDNS and published DNS records.

## Domains & DNS
Connect a zone, publish the shown records at your DNS host, attach subdomains to applications, and SSL is requested automatically once DNS resolves. Custom console hostname: Settings → Server settings → Dashboard address.

## Monitoring, alerts & backups
Metrics sampled continuously (CPU, memory, disk, load), disk benchmarks, service states. Alerts fire on disk ≥ 90%, failing services, or stale backups — and can be **emailed to you** through the server’s own mail system (Settings → Server settings → Email notifications; at most once per hour per rule). Backups: schedules, encryption, off-host copies, verify + restore, all recorded in the tamper-evident audit chain.

## Access & security
Owner sessions are HttpOnly, SameSite=Strict, origin-pinned, CSRF-protected. TOTP MFA with recovery codes. SSH keys and **scoped API tokens** (see the API reference). Rate limits on login, recovery and webmail. Path traversal, SQL, shell and mail-header injection are blocked; uploads and bundles have size limits.

## Storage
Objects under the server quota with optional expiry and share links (`/f/<token>`), upload from the browser or the API.

## Terminal & guardrails
The workspace terminal runs a narrow allow-list only: health checks, unit status, journal tails, disk usage, nginx config tests, backup checks. Cron jobs run their own commands with timeouts and recorded output.
