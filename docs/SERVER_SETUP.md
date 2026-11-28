# Initial server release

This release adds an actual Node.js control API and a constrained status agent to the preserved Svelte interface. Direct workspace SSH is blocked; the user ran alpha.2 from their own terminal. Packages and a trusted IP certificate were installed, but the final API health check returned 502. Alpha.3 fixes a locally reproduced symlink-related startup bug. GitHub read/write access was verified separately. The operator credentials are not part of this repository or release.

## What is implemented

- Same-origin HTTPS setup UI, one-time claim exchange and server-enforced first-owner creation.
- Argon2id password hashes; persistent SQLite metadata, digest-only claim/session records and atomic setup transactions.
- Secure, HttpOnly, host-only, SameSite=Strict session cookies. CSRF/origin checks, rate limits, idle/absolute expiry, session rotation, sign-in and sign-out.
- Restricted setup sessions that resume on refresh. Ordinary claim issuance stops once an owner exists.
- Dashboard IP selection and persisted custom-domain requests. IP remains the only active origin in this release; DNS/HTTPS activation is pending and labelled accordingly.
- AES-256-GCM secret-storage foundation with a separate 0600 master key. No operator credential import or public secret-retrieval API.
- Independently authenticated local agent protocol, nonce/replay protection and a status-only operation. No root shell, Docker access or application execution endpoint.
- Dedicated-host installer for Debian 12/13 and Ubuntu 22.04/24.04/26.04 on x86_64/arm64, preflight, private service accounts, systemd limits, nginx, verified Node archive, pinned Certbot and short-lived IP certificate renewal.
- A claim URL is printed only after normal trusted HTTPS validation succeeds. There is no insecure-certificate bypass.

Everything else in the workspace remains labelled preview functionality. Browser file/cryptographic operations still work locally; application deployment, databases, mail, DNS, cron execution and terminals are not connected to the VPS. The live build isolates its preview storage key from the approved demo and uses the actual owner identity in the profile. MFA enrollment remains unavailable in this initial slice.

## Install and onboard

The published alpha is [v0.1.0-alpha.3](https://github.com/Lulu-ke/vps_manager/releases/tag/v0.1.0-alpha.3). Its remote archive and immutable bootstrap were downloaded again and verified against the locally built files.

After connecting to the VPS as root, download this exact bootstrap and run it:

```sh
curl --fail --silent --show-error --location \
  https://raw.githubusercontent.com/Lulu-ke/vps_manager/v0.1.0-alpha.3/installer/bootstrap.sh \
  -o /root/vps-manager-install.sh
bash /root/vps-manager-install.sh --ip 95.211.164.33
```

For preflight only, add `--check` to the second command. The installer performs the same preflight before an actual install. The bootstrap verifies a fixed SHA-256 for the prebuilt release before extraction. These releases are checksum-verified; a separate release-signing system is not implemented.

Run it as root on a dedicated supported host, supplying `--ip PUBLIC_IPV4`. `--check` downloads/verifies the release and runs preflight without installing packages or changing persistent server configuration. Python 3 must already be available.

The preflight stops for unsupported hosts, occupied ports 80/443 or an existing unmanaged nginx installation. It does not replace an existing hosting stack or enable/change the firewall. Public inbound 80 and 443 must be reachable for ACME and the dashboard. SSH settings and credentials are not modified.

After installation, open the private HTTPS claim URL printed in the terminal, create your own administrator/password and choose IP access or a pending dashboard domain. Do not paste the raw link into logs/issues. A replacement link can be issued with `sudo vps-manager claim` only while the server is unowned; this replaces previous claims. Once owned, that command only prints the ordinary sign-in URL. Account recovery is not implemented.

A failed ACME request leaves the installation resumable. Resolve the reported reachability/challenge problem and rerun the same installer. Do not bypass browser certificate warnings. The user confirmed Ubuntu 26.04.1 LTS on x86_64. Alpha.2 installed packages, obtained the IP certificate and enabled units, but services exited before listening because their main-module check did not resolve the current-release symlink. Alpha.3 fixes this and adds bounded health-failure diagnostics. Rerun the new bootstrap to select the corrected release while reusing configuration, state and the existing certificate. Healthy services and completed browser onboarding still need verification.

## Layout

| Path | Purpose |
| --- | --- |
| `/opt/vps-manager/releases/<version>` | Versioned read-only application files and prebuilt static UI |
| `/opt/vps-manager/current` | Selected release |
| `/opt/vps-manager/node` | Dedicated pinned Node runtime; system Node remains unchanged |
| `/etc/vps-manager/config.json` | Root-managed non-secret configuration |
| `/etc/vps-manager/agent.key` | Local agent authentication key |
| `/var/lib/vps-manager/control.sqlite` | Private persistent control database |
| `/var/lib/vps-manager/vault.key` | Separate private encryption key; required for restore |
| `/run/vps-manager/control.sock` | Control API socket available to nginx |
| `/run/vps-manager-agent/agent.sock` | Agent socket available to the control service |
| `/etc/letsencrypt/live/vps-manager-ip` | IP certificate and private key |

The control service runs as `vpsmanager`, the agent as `vpsagent`. The initial agent is unprivileged and exposes only `server.status`. Browser requests cannot reach arbitrary agent functions. The control service has no network socket: nginx supplies fixed HTTPS/origin context over a protected Unix socket. A future privileged agent needs a new, explicit permission/operation design.

`vps-manager-renew.timer` checks renewal every four hours. Certbot's deployment hook validates/reloads nginx after successful renewal. Check the timer, certificate expiry and failures on the real host; dashboard expiry alerts are not implemented yet.

The private SQLite database, matching vault key, agent key, instance configuration and certificate configuration require a consistent protected backup. Automated backup/restore and upgrade rollback are later phases; copying release files alone does not back up server state. Do not delete or regenerate a missing master key; restore its matching backup. The service fails closed when an existing database is missing its key.

## Development and checks

```sh
npm ci
npm run check
npm test
npm run build:server
npm run package:release
```

Default `npm run dev` / `npm run build` retain the original demo mode. `build:server` enables the authenticated gate and real settings. The API is not a SvelteKit server route or an SSR process; it serves the static build and `/api` from `server/control.mjs`. Runtime dependencies are Node built-ins, including `node:sqlite` and native Argon2.

Tests cover real HTTP setup/auth/settings operations, negative security cases, persistence, vault encryption, HMAC/replay checks, and native Svelte forms through the actual API with an in-memory cookie jar. Agent protocol tests use loopback transport because this workspace prohibits Unix-socket binds. Actual socket permissions, systemd/nginx, IP certificate issuance/renewal, OS preflight and browser/device layout remain host/browser verification work. The 1 vCPU / 1 GB / 10 GB target has not been benchmarked. API and agent memory limits are 192 MiB and 96 MiB, not a complete VPS capacity measurement.

## Next tasks

1. Inspect the actual host, run preflight, install, verify trusted IP HTTPS and renewal, finish onboarding and verify restart persistence.
2. Implement custom-domain DNS/HTTPS activation and account recovery/MFA before advertising those capabilities as live.
3. Integrate deployments/files/logs and then the remaining services in bounded slices. Add backups and tested restore, health-gated releases/rollback, resource enforcement and audit/failure notifications.
