# Continue here

Latest owner direction: finish live monitoring, then recovery/optional MFA. `docs/FIVE_RUN_DELIVERY_PLAN.md` defines the remaining five runs, with all core deployments, File manager, databases and application domains/SSL completed end to end in Run 1. Keep dashboard IP active; `server.billucsolutions.co.ke` is reserved for manual setup by the owner. Sign-out/sign-in is now owner-confirmed.

Active foundation batch: `docs/FOUNDATION_CHECKLIST.md` tracks the user-requested verification, tested backups/restore, recovery/MFA/domains and live metrics. Read it before resuming work; checked local tests and completed VPS operations are recorded separately.

Repository: https://github.com/Lulu-ke/vps_manager. This is the approved SvelteKit console plus the first actual installation/onboarding service. Read `docs/SERVER_SETUP.md` for the current server scope and supported-host installer.

## Verified installation and access limits

On 28 November 2026, the user confirmed that alpha.3 worked: the real administrator creation page opened, they created the administrator, selected server-IP access and reached the homepage at `https://95.211.164.33/`. This is user-confirmed installation and onboarding evidence, not a browser session inspected by this workspace. No administrator identity or credential is recorded here.

The user ran the installer through their own SSH terminal. Since 28 November 2026 the build workspace also has direct SSH access: the user supplied credentials explicitly, and the connection verifies the host key against the ED25519 fingerprint below before authenticating. Reported host: Ubuntu 26.04.1 LTS, x86_64, kernel 7.0.0-43, 5,920 MiB RAM and a 98.33 GB root filesystem.

Host checks completed on 28 November 2026 from that SSH session: the release's own `agentStatus` call authenticated against the installed agent socket and returned live metrics (a deliberately wrong key was rejected), the renewal timer is armed on its four-hour cadence, `certbot renew --dry-run` succeeded against the staging CA with no renewal failures, and a planned `systemctl restart` of the control and agent services preserved the owner, owner session, `ready` state and audit rows with `/api/setup/status` returning `ready` afterwards. Alpha.1's OS rejection was fixed in alpha.2. Alpha.2's silent service exit through the `current` symlink was reproduced and fixed in alpha.3 by resolving main-module paths in `server/entrypoint.mjs`. Alpha.4 added the `vps-manager health` operator command and the automated restart-persistence test. Alpha.8 adds the visible account sign-out (profile → Account → Sign out with real session revocation), encrypted operator backups (`vps-manager backup create|verify|restore|activate`, AES-256-GCM, tamper-rejecting, activation guards that preserve the previous state) and the first static application deployment path (dashboard Deployments panel or `vps-manager app deploy`, served by nginx at `/apps/<slug>/` with atomic release symlink swaps).

The owner has separately confirmed sign-out/sign-in from their browser. Remaining host checks: observing the actual unattended renewal when the certificate approaches expiry (2026-12-05). An operator reboot-persistence check is also still open. Do not infer those checks or full device-layout QA from reaching the homepage. Do not repeat first-owner setup or reset installed state. Do not route SSH through another runner to circumvent this workspace restriction.

Read `docs/SERVER_SETUP.md` for the reproducible install/onboarding runbook, file layout, checks, resolved issues and live/preview boundaries.

The private review site is the previously published UI at https://portside-vps-console.spiritedghat4.chatgpt.site. It has not been changed into the live server installation. The user-owned GitHub repository is the deployment source for the new server release.

Current release: https://github.com/Lulu-ke/vps_manager/releases/tag/v0.1.0-alpha.8. It preserves Ubuntu 26.04 support and adds the account sign-out UI, the operator health command, encrypted backup/restore and static application deployment. Install/upgrade with the command in `docs/SERVER_SETUP.md`; rerunning the installer keeps existing configuration, state and certificates, migrates the config to include `appsDirectory`, adds the nginx `/apps/` location and only moves the `current` symlink. Previous release assets stay unchanged.

The user-provided SSH ED25519 fingerprint is `SHA256:/9/mRoFH6fFmsJQb2VGIiTWn9XbWv8ErSbaMZ9zkCO8`; verify it when establishing an authorized connection.

## Implemented first slice

- `server/control.mjs`: static UI/API service, atomic claim exchange, first owner, real authentication/session rotation, origin/CSRF checks, sign-in/out, pending dashboard address and authenticated agent status.
- `server/store.mjs`: private SQLite metadata, digest-only claims/sessions, Argon2id, rate limits, bounded audit metadata and an AES-256-GCM vault foundation with a separate key. Missing keys fail closed.
- `server/agent.mjs`: separately authenticated status-only agent, protected Unix socket, HMAC timestamp/nonces and replay checks. It is unprivileged and has no shell/Docker/filesystem-mutation operations.
- `server/cli.mjs`: root-authorized local claim issuance; drops to the service user for database access. Issuance stops once an owner exists. Account recovery remains unimplemented.
- `installer/`: dedicated-host preflight/install, private systemd services, nginx, trusted short-lived IP HTTPS and renewal timer/hook. Runtime files stay outside deployment/media roots.
- `src/lib/live/`: actual Svelte setup/sign-in/password/address forms and server/security settings. Auth/session state is in memory and secure cookies, never localStorage flags.

Native account/address forms preserve the approved onboarding layout. Default demo builds remain unchanged. `npm run build:server` enables the real gate. The live build retains explicit preview labels for all unconnected workspace tools and uses separate browser-local preview storage. It shows the authenticated owner identity without treating that display state as authority.

Custom dashboard domains are saved as pending requests. IP remains the sole active origin; automatic domain verification/provisioning is not implemented. MFA enrollment is unavailable. Application deployment, databases, DNS/SSL, mail, cron execution, terminal and AI integrations remain previews. Browser file bytes, ZIPs, editing and RSA operations still work locally, without executing project code.

## Develop and verify

Use Node.js 24.22.3 (24.7+ native Argon2 is required), npm and OpenSSL.

```sh
npm ci
npm run dev
npm run check
npm test
npm run build:server
npm run package:release
```

`npm test` includes frozen reference workflows, OpenSSL interoperability, compiled native Svelte page/form parity and real API negative/security/persistence tests. The native live forms are exercised through the real API with an in-memory cookie jar. All pass; Svelte check has zero errors/warnings and the server build succeeds.

Agent HMAC tests use loopback transport: Unix-socket binds are prohibited in this workspace. User output and confirmation verify OS preflight, package/runtime installation, nginx syntax, IP certificate issuance and end-to-end administrator/IP onboarding. A separate agent-status response, renewal execution, restart persistence and full browser/device layout QA still need verification. The managed browser preview was unavailable. The 1 GB / 1 vCPU / 10 GB target has not been benchmarked.

`npm run package:source` refreshes the portable source ZIP. `scripts/package-release.py` creates the prebuilt server release from `build/`, `server/` and `installer/`, with a file integrity manifest; source ZIPs and the standalone prototype are excluded. `installer/bootstrap.sh` verifies an exact archive SHA-256 before extraction. The bootstrap is excluded from its own archive to avoid circular hashes. If changing release code, create a new release/version/hash and update the bootstrap rather than silently replacing a published artifact. Releases are checksummed; separate cryptographic release signing is not implemented.

## Preserved interface source

| Area | Source |
| --- | --- |
| Claim bootstrap, shell and route lifecycle | `src/app.html`, `src/routes/+layout.svelte`, `src/lib/components/AppShell.svelte` |
| Filesystem page routes | `src/routes/**/+page.svelte` |
| Existing preview adapters/store | `src/lib/runtime/` |
| Native compiled views | `src/lib/components/` |
| Existing feature rules/controllers | `src/lib/models/`, `src/lib/features/` |
| Approved typography/layout | `src/lib/styles.css` |
| Branding | `src/lib/models/config.js`, live root-managed instance configuration |
| Separate-tab database tools | `DatabaseTool.svelte`; actual administration services are not installed |
| Frozen approved reference | `prototype/` |
| Positional-prop expression map | `scripts/migration/component-map.json` |

The original markup/styles, compact listings, collapsible navigation, contextual help, 50/50 deployment preview, focused mailbox view and all reference workflows remain. SvelteKit hash routes preserve old deep links; claims are captured/removed before routing. `Value.svelte` renders compiled component descriptors, arrays and text. Raw markup is restricted to trusted static icons and escaped syntax tokens. Controllers/models retain the tested JavaScript rules; layout/runtime/routes use TypeScript.

Edit current source directly. The one-time migration utility overwrites extracted controllers/components and is not a normal build step. Original same-origin demo storage IDs remain unchanged; the live installation isolates preview state. Never migrate browser-demo flags, claims, credentials or API tokens into production authentication.

## Next implementation order

1. ~~Verify sign-out/sign-in, control/agent health, renewal timer and session/owner persistence across a planned service restart/reboot through an authorized SSH-capable environment.~~ Agent status (with wrong-key rejection), renewal-timer state, staging dry-run renewal and service-restart persistence are confirmed (2026-11-28). Still open: the sign-out/sign-in cycle from the administrator's browser and a planned host reboot.
2. ~~Add consistent backups and a tested restore of control state and the matching vault key.~~ Implemented in alpha.8 (`server/backup.mjs` + CLI); host-side create/verify/restore and the off-host copy are the remaining operator steps. Next: account recovery and optional MFA.
3. Connect real server measurements/service health to the dashboard and implement custom dashboard-domain DNS/HTTPS activation while retaining IP access.
4. Build the first actual deployment path: ZIP or existing folder → constrained container build → health check → temporary application URL, runtime/deployment logs and lifecycle controls. Add GitHub/webhook auto-deployment after that works.
5. Continue database/file/storage integration, releases/rollback/volumes, resource enforcement, queues/log retention and audit/permissions/notifications. Benchmark the 1 GB target separately from the larger working VPS.

No passwords, raw claims, tokens, private keys or live environment values belong in source, fixtures, release assets or documentation. Backups need the matching database and vault key as well as agent/config/certificate state. See `docs/INSTALLATION_FLOW.md`, `contracts/setup.openapi.json` and `PLATFORM_PLAN.md` for remaining contracts and phases.
