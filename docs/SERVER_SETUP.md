# VPS installation and onboarding

On 28 November 2026, the user confirmed that **v0.1.0-alpha.3** installed successfully, opened the real administrator creation page, accepted the new administrator, saved server-IP access and reached the homepage. Later the same day, an SSH-capable workspace (host key verified against the recorded fingerprint) confirmed agent authentication with a wrong-key rejection, renewal-timer armament, a successful staging dry-run of certificate renewal, and control/agent restart persistence with the owner, sessions, settings and audit rows intact.

Alpha.8 later passed an on-host encrypted backup/verify/isolated-restore roundtrip, independently verified off-host copy, and a first static HTTPS app (`first-app`, nested CSS and no-slash redirect). The owner confirms browser sign-out/sign-in works. Actual unattended renewal (certificate expiry reported as 2026-12-05) and a full host reboot remain unobserved. Alpha.9 adds monitoring/recovery/MFA and is packaged separately; this current environment cannot reach SSH to install it.

## Verified installation

| Item | Observed result |
| --- | --- |
| Release | `v0.1.0-alpha.3` |
| Host | Ubuntu 26.04.1 LTS, x86_64, kernel 7.0.0-43 |
| Preflight | 5,920 MiB RAM; 94,345 MiB free on the installation filesystem |
| Runtime | Dedicated Node.js 24.22.3 |
| Proxy | nginx 1.28.3; configuration validation passed |
| Certificate client | Certbot 5.4.0 in a Python 3.14 virtual environment |
| IP certificate | Issued successfully; the supplied Certbot output reported expiry on 2026-12-05 |
| Onboarding | Administrator created; server IP selected; homepage reached (user confirmed) |
| Dashboard | `https://95.211.164.33/` |

No administrator identity, password, raw claim, session credential or private key is recorded here.

## Prepare a host

The installer accepts dedicated Debian 12/13 and Ubuntu 22.04/24.04/26.04 hosts with systemd on x86_64 or arm64. The completed installation above used Ubuntu 26.04.1 x86_64; acceptance of other profiles does not establish a full host test for each one.

Have root SSH access, Python 3, curl and a public IPv4 address. Inbound ports 80 and 443 must be reachable for the certificate challenge and dashboard. Existing unmanaged nginx installations or listeners on those ports cause a fresh installation to stop for an explicit proxy integration. The installer preserves SSH settings and existing firewall policy.

The requested 1 vCPU / 1 GB RAM / 10 GB storage profile is still a benchmark target. The successful host has more memory and storage and does not establish that minimum workload capacity.

## Run the installer

Connect from your terminal. On Windows, this command works in PowerShell:

```sh
ssh root@95.211.164.33
```

Confirm the host key using a trusted fingerprint when connecting for the first time. Enter the SSH password interactively or use your authorized SSH key.

In the VPS shell, download the immutable alpha.9 bootstrap and run it:

```sh
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
  https://raw.githubusercontent.com/Lulu-ke/vps_manager/v0.1.0-alpha.21/installer/bootstrap.sh \
  -o /root/vps-manager-install.sh &&
bash /root/vps-manager-install.sh --ip 95.211.164.33
```

Replace the IP for another server. To run preflight only, add `--check` to the second command. The bootstrap still downloads/verifies its archive and uses temporary extraction, but preflight-only mode does not install packages or change persistent server configuration.

The [published release](https://github.com/Lulu-ke/vps_manager/releases/tag/v0.1.0-alpha.21) and bootstrap were downloaded and verified against the built files. The bootstrap pins this archive SHA-256:

```text
d8714358a08f58feb9a7234445710e0795d83f4f6cebfd82a4cebe2a53dd1c65
```

Releases are checksum-verified; a separate release-signing system is not implemented. Previous release assets stay unchanged.

## What the installer does

1. Verifies the archive and file manifest, OS, architecture, public IP, memory, disk and fresh-host port conflicts.
2. Installs nginx and Python venv support, then downloads/checks a dedicated Node runtime without replacing system Node.
3. Creates the `vpsmanager` and `vpsagent` service accounts, protected configuration, an agent authentication key and a versioned release under `/opt/vps-manager`.
4. Configures nginx for the HTTP certificate challenge and obtains a trusted short-lived IP certificate using Certbot.
5. Enables the control service, status-only agent and four-hour renewal timer; validates and reloads nginx.
6. Checks the public HTTPS setup API using normal certificate/hostname validation. If it fails, prints service status and bounded startup logs.
7. Prints a one-time claim link only after the HTTPS health check succeeds. On an already-owned server, the local claim command prints the ordinary sign-in URL instead.

Rerunning the installer reuses existing instance configuration, private state and a certificate that is not due for renewal. Selecting a new version updates the `current` symlink; application-code changes must be released under a new version. Automated rollback is not implemented yet.

## Complete onboarding

1. Open the private HTTPS claim link printed in the terminal within 15 minutes. Keep the raw link out of issues, source, logs and shared screenshots.
2. Create the administrator with your name, email, password and confirmation. Passwords are hashed on the VPS; the browser removes the claim fragment before exchanging it.
3. Choose **Use the server IP**, as verified in the completed installation. A custom domain can be requested, but activation remains pending DNS/HTTPS provisioning in this release.
4. Open the homepage. Future access uses the ordinary dashboard URL and your account. **Settings → Security** provides sign-out; alpha.9 also provides optional authenticator enrollment and recovery codes. Keep MFA off until you choose to enroll and confirm a code.

If a claim expires before an owner exists, run `sudo vps-manager claim` in the VPS terminal for a replacement. This invalidates previous claims. Once an administrator exists, ordinary claim issuance is disabled and cannot replace that account.

## Alpha.9 monitoring and account security

Open **Monitoring** to see the authenticated agent's measured CPU, available memory, root disk, uptime/load and fixed platform service states. Refresh is every five seconds while visible; history is bounded to this visit. A missing CPU interval displays as unknown, and agent failures retain explicitly stale measurements instead of substituting demo values.

In **Settings → Security**, enter your current password and choose **Set up authenticator**. Scan the locally generated QR or copy the manual setup key into your authenticator, then confirm its six-digit code. Enrollment is optional and does not change your account until confirmation. Save the ten one-use recovery codes; the server stores only their digests. Enabling/disabling MFA and replacing codes rotate the current session and revoke other sessions. Disabling/regeneration require your current password and a fresh factor. Password-only sign-in cannot access owner tools while MFA is enabled.

For a lost password, run this **on the VPS as root**:

```sh
sudo vps-manager recover
```

Open the private fragment link it prints within 15 minutes. The link works once, creates only a ten-minute password-reset session and preserves the existing owner. After setting a new password, all old sessions are revoked and normal sign-in is required. Existing MFA stays required. If both the authenticator and recovery codes are lost, use `sudo vps-manager recover --reset-mfa` to explicitly authorize clearing MFA during recovery; enroll again afterwards. Creating another recovery link invalidates the previous one. Do not put these links in logs, issues or shared screenshots.

The requested future dashboard hostname is `server.billucsolutions.co.ke`. **Keep server-IP access active**: the owner wants to configure the hostname manually while observing. Alpha.9 does not change DNS, request its certificate or switch origins.

This workspace's direct SSH probe currently returns `Network is unreachable`, so the alpha.9 upgrade is an operator step. Earlier host checks remain valid evidence. After the upgrade, run `vps-manager health`, confirm the setup status remains `ready`, then review Monitoring/Security. Do not recreate the owner or generate a recovery link merely to verify an upgrade.

## Installed layout

| Path | Purpose |
| --- | --- |
| `/opt/vps-manager/releases/<version>` | Read-only application files and prebuilt static UI |
| `/opt/vps-manager/current` | Selected release |
| `/opt/vps-manager/node` | Dedicated Node runtime |
| `/etc/vps-manager/config.json` | Root-managed instance configuration |
| `/etc/vps-manager/agent.key` | Local agent authentication key |
| `/var/lib/vps-manager/control.sqlite` | Private persistent metadata, owner and sessions |
| `/var/lib/vps-manager/vault.key` | Separate private encryption key, required for restore |
| `/run/vps-manager/control.sock` | Control API socket available to nginx |
| `/run/vps-manager-agent/agent.sock` | Agent socket available to the control service |
| `/etc/letsencrypt/live/vps-manager-ip` | IP certificate and private key |
| `/var/lib/vps-manager-apps/<slug>/releases` | Deployed static application bundles; `<slug>/current` selects the live release |

The control service runs as `vpsmanager`; the agent runs as `vpsagent`. Both use protected Unix sockets. The initial agent is unprivileged, independently authenticated and exposes only `server.status`; Docker, shell and filesystem mutations need their own constrained implementation.

## Operator checks

These read-only checks can be run from the VPS terminal:

```sh
vps-manager health
systemctl is-active vps-manager.service vps-manager-agent.service nginx.service
systemctl list-timers --all vps-manager-renew.timer
curl --fail --silent --show-error https://95.211.164.33/api/setup/status
openssl x509 -in /etc/letsencrypt/live/vps-manager-ip/fullchain.pem -noout -dates
```

`vps-manager health` (alpha.4+) is the recommended single check: it prints the installed release, service-socket presence, a real authenticated agent request, owner/`ready`/session counts from a read-only database connection, vault-key presence, certificate expiry and renewal-timer state. It never prints keys, digests, session or vault material, and exits non-zero when a warning is present.

After onboarding, the setup API should report `state: ready`. The renewal timer checks every four hours, and its successful deploy hook validates/reloads nginx. Timer enablement was observed; a later renewal and expiry alerts have not been verified. Certificate expiry alerts are not implemented in the dashboard.

Sign-out/sign-in and planned control/agent restarts are confirmed separately. Next host checks: upgrade to alpha.9, open measured Monitoring/Security, and a planned full reboot followed by sign-in. Record actual unattended renewal separately from the successful staging dry-run. Diagnostics are available with `systemctl status` and `journalctl` for `vps-manager.service` and `vps-manager-agent.service`.

## Backups and application deployment

The control database and its matching vault key are the private state. Alpha.8 provides operator commands:

```sh
vps-manager backup create --output /root/control-state.vpsbak --passphrase-file /root/backup.passphrase
vps-manager backup verify /root/control-state.vpsbak --passphrase-file /root/backup.passphrase
vps-manager backup restore /root/control-state.vpsbak --into /var/lib/vps-manager-restored --passphrase-file /root/backup.passphrase
systemctl stop vps-manager.service
vps-manager backup activate --from /var/lib/vps-manager-restored
systemctl start vps-manager.service
```

The package is AES-256-GCM sealed with a scrypt-derived key and contains a consistent SQLite snapshot (`VACUUM INTO` from a read-only connection), the matching vault key and the instance configuration. Wrong passphrases and tampered packages fail closed. Restore goes into an empty, isolated directory; activation moves the previous live state to a timestamped sibling instead of deleting it and fixes ownership. Alpha.9 refuses activation unless the control service is stopped; it revokes restored sessions, claims, recovery links and pending MFA enrollment while retaining confirmed MFA. Sign in afresh afterwards. Restoring an older snapshot also restores its MFA recovery-code set: replace those codes after restoration using your current password and a valid factor. Keep an off-host copy of both the package and the passphrase; neither can be reconstructed on the server.

Static application deployment (alpha.8): a bundle is a folder with `index.html`; nginx serves it at `https://<server-ip>/apps/<slug>/` straight from `/var/lib/vps-manager-apps`. Deploy from the dashboard's Deployments page or from the terminal:

```sh
vps-manager app deploy --dir /srv/my-site --name my-site
vps-manager app list
```

Bundles are limited to 8 MB and 400 files, reject traversal/hidden paths, and keep every release as history with an atomic `current` symlink swap. Running applications with processes and databases remain preview work.

## Resolved installation issues

- **Alpha.1 rejected Ubuntu 26.04:** its OS allowlist covered only earlier profiles. Alpha.2 added 26.04/point-release acceptance with tests that retain rejection of unreviewed releases.
- **Alpha.2 reached HTTPS but returned 502:** the main-module comparison used the `current` symlink path while Node resolved the module URL to its physical release. Both services exited without starting. Alpha.3 resolves both paths and adds startup/import regression tests. The user then confirmed successful onboarding.

Use the alpha.9 bootstrap for the next upgrade; alpha.8 is the last host-observed release. Already-created certificates and configuration are retained during the correction; no state reset was performed.

## Live and preview boundaries

Observed on the host through alpha.8: trusted IP HTTPS, claim/admin/IP onboarding, real sign-in/out, authenticated agent, health CLI, encrypted backup/verify/isolated restore and first static HTTPS app. Staging renewal rehearsal and service restarts passed. Actual unattended renewal remains unobserved. Alpha.9 implements measured Monitoring and optional MFA/recovery; host installation/observation is still pending.

The other workspace tools remain explicitly labelled previews: databases, application DNS/SSL, mail, cron execution, server filesystem access, terminal and AI integrations are not connected. Static-bundle deployment to `/apps/<slug>/` is live; Git-based and process-based application deployment is still preview. Browser-local ZIP/file/editing and RSA operations continue to work without executing uploaded project code. Custom dashboard-domain activation remains pending. Alpha.9 adds optional MFA and root-authorized recovery; it does not activate any hostname.

## Development

```sh
npm ci
npm run check
npm test
npm run build:server
npm run package:release
```

Default `dev`/`build` retain the approved demo; `build:server` enables the real auth gate and settings. The Node control service serves the static build and API without a Svelte SSR process. Runtime dependencies are Node built-ins, including SQLite and Argon2.

Alpha.9 passes `npm test`, including reference workflows, OpenSSL credential interoperability, normalized parity across 42 native prototype screens, native setup/login/MFA/recovery/static-deploy/monitoring tests through the real API, and 31 server tests. The latter cover migration from alpha.8, restart/reopen persistence, one-use/expiry/replay/concurrency, MFA throttles, restricted-session denials, Origin/CSRF, backup activation and agent failures. `npm run check` reports zero errors/warnings. Agent protocol tests use loopback transport; automated results do not substitute for on-host/device verification. Full browser layout QA and the minimum-resource benchmark remain outstanding.
