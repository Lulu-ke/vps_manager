# VPS installation and onboarding

On 28 November 2026, the user confirmed that **v0.1.0-alpha.3** installed successfully, opened the real administrator creation page, accepted the new administrator, saved server-IP access and reached the homepage. Later the same day, an SSH-capable workspace (host key verified against the recorded fingerprint) confirmed agent authentication with a wrong-key rejection, renewal-timer armament, a successful staging dry-run of certificate renewal, and control/agent restart persistence with the owner, sessions, settings and audit rows intact.

This confirms the initial HTTPS, claim, administrator and IP onboarding path. A separate browser sign-out/sign-in cycle and the actual unattended renewal (due 2026-12-05) are still to be observed on the host.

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

In the VPS shell, download the immutable alpha.8 bootstrap and run it:

```sh
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
  https://raw.githubusercontent.com/Lulu-ke/vps_manager/v0.1.0-alpha.8/installer/bootstrap.sh \
  -o /root/vps-manager-install.sh &&
bash /root/vps-manager-install.sh --ip 95.211.164.33
```

Replace the IP for another server. To run preflight only, add `--check` to the second command. The bootstrap still downloads/verifies its archive and uses temporary extraction, but preflight-only mode does not install packages or change persistent server configuration.

The [published release](https://github.com/Lulu-ke/vps_manager/releases/tag/v0.1.0-alpha.8) and bootstrap were downloaded and verified against the built files. The bootstrap pins this archive SHA-256:

```text
89c4e91a73f65e7d565d8e87d26ea1b37c2e6faa52045061a648b47459fb50ab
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
4. Open the homepage. Future access uses the ordinary dashboard URL and your account. **Settings → Security** provides sign-out; MFA enrollment and account recovery are still pending implementation.

If a claim expires before an owner exists, run `sudo vps-manager claim` in the VPS terminal for a replacement. This invalidates previous claims. Once an administrator exists, ordinary claim issuance is disabled and cannot replace that account.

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

Next verification should include sign-out/sign-in and a planned service restart/reboot followed by sign-in. Record these results separately; reaching the homepage does not establish them. Diagnostics are available with `systemctl status` and `journalctl` for `vps-manager.service` and `vps-manager-agent.service`.

## Backups and application deployment

The control database and its matching vault key are the private state. Alpha.8 provides operator commands:

```sh
vps-manager backup create --output /root/control-state.vpsbak --passphrase-file /root/backup.passphrase
vps-manager backup verify /root/control-state.vpsbak --passphrase-file /root/backup.passphrase
vps-manager backup restore /root/control-state.vpsbak --into /var/lib/vps-manager-restored --passphrase-file /root/backup.passphrase
vps-manager backup activate --from /var/lib/vps-manager-restored
systemctl restart vps-manager.service vps-manager-agent.service
```

The package is AES-256-GCM sealed with a scrypt-derived key and contains a consistent SQLite snapshot (`VACUUM INTO` from a read-only connection), the matching vault key and the instance configuration. Wrong passphrases and tampered packages fail closed. Restore goes into an empty, isolated directory; activation moves the previous live state to a timestamped sibling instead of deleting it and fixes ownership. Keep an off-host copy of both the package and the passphrase; neither can be reconstructed on the server.

Static application deployment (alpha.8): a bundle is a folder with `index.html`; nginx serves it at `https://<server-ip>/apps/<slug>/` straight from `/var/lib/vps-manager-apps`. Deploy from the dashboard's Deployments page or from the terminal:

```sh
vps-manager app deploy --dir /srv/my-site --name my-site
vps-manager app list
```

Bundles are limited to 8 MB and 400 files, reject traversal/hidden paths, and keep every release as history with an atomic `current` symlink swap. Running applications with processes and databases remain preview work.

## Resolved installation issues

- **Alpha.1 rejected Ubuntu 26.04:** its OS allowlist covered only earlier profiles. Alpha.2 added 26.04/point-release acceptance with tests that retain rejection of unreviewed releases.
- **Alpha.2 reached HTTPS but returned 502:** the main-module comparison used the `current` symlink path while Node resolved the module URL to its physical release. Both services exited without starting. Alpha.3 resolves both paths and adds startup/import regression tests. The user then confirmed successful onboarding.

Use the alpha.8 bootstrap for this installation. Already-created certificates and configuration are retained during the correction; no state reset was performed.

## Live and preview boundaries

Live: trusted IP HTTPS, claim exchange, first administrator, server-side authentication/session handling, IP onboarding and dashboard-address preferences. Alpha.8 adds the visible account sign-out (profile → Account → Sign out), the `vps-manager health` operator command, encrypted backup/verify/restore with activation guards, and static application deployment under `/apps/`. The authenticated status-agent endpoint is implemented; successful restore and unattended renewal still await host observation.

The other workspace tools remain explicitly labelled previews: databases, application DNS/SSL, mail, cron execution, server filesystem access, terminal and AI integrations are not connected. Static-bundle deployment to `/apps/<slug>/` is live; Git-based and process-based application deployment is still preview. Browser-local ZIP/file/editing and RSA operations continue to work without executing uploaded project code. Custom dashboard-domain activation, MFA and account recovery are not available yet.

## Development

```sh
npm ci
npm run check
npm test
npm run build:server
npm run package:release
```

Default `dev`/`build` retain the approved demo; `build:server` enables the real auth gate and settings. The Node control service serves the static build and API without a Svelte SSR process. Runtime dependencies are Node built-ins, including SQLite and Argon2.

Alpha.3 passed all 11 server/installer tests, including symlink entrypoints, API security/persistence, encrypted storage and agent replay protection. Alpha.8 extends the suite to 20 server tests: control-service restart persistence, the operator health command, encrypted backup/verify/restore with tamper rejection, and bundle install/listing through the control API. Native Svelte tests exercise the real account/address/login forms, the visible account sign-out and a real folder deployment through the API. Agent-protocol tests use loopback because this workspace prohibits Unix-socket binds. Full device/browser layout QA and the minimum-resource benchmark remain outstanding.
