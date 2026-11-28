# Continue here

Repository: https://github.com/Lulu-ke/vps_manager. This is the approved SvelteKit console plus the first actual installation/onboarding service. Read `docs/SERVER_SETUP.md` for the current server scope and supported-host installer.

## Current outcome and blocker

The operator supplied GitHub and VPS credentials outside source. GitHub read/write access is verified; workspace SSH still fails with `Network is unreachable`. The user is running commands through their own SSH terminal. Reported host: Ubuntu 26.04.1 LTS, x86_64, kernel 7.0.0-43, 5,920 MiB RAM and a 98.33 GB root filesystem.

Alpha.2 passed preflight and installed nginx, Node 24.22.3, Python 3.14 venv/Certbot 5.4.0, service accounts/configuration and systemd units. Certbot successfully obtained the IP certificate, reporting expiry 2026-12-05. The renewal timer was enabled. Nginx configuration checks passed, but all public API health requests returned 502; no claim link or owner was created.

A local child-process reproduction identified the startup bug: `process.argv[1]` contains `/opt/vps-manager/current/...`, but Node resolves `import.meta.url` to the physical release. The old comparison is false, so both services exit successfully without starting. Alpha.3 resolves both paths through `server/entrypoint.mjs`. Regression tests cover direct/symlink entrypoints and import-only behavior. Installer health failures now print service status and bounded startup journals. No certificate, configuration or state reset is required; rerun the new bootstrap to install the corrected release and reuse the existing certificate.

Actual alpha.3 service/socket health, renewal execution and browser onboarding still need confirmation from the VPS. Do not route SSH through another runner to circumvent this workspace restriction.

The private review site is the previously published UI at https://portside-vps-console.spiritedghat4.chatgpt.site. It has not been changed into the live server installation. The user-owned GitHub repository is the deployment source for the new server release.

Current release: https://github.com/Lulu-ke/vps_manager/releases/tag/v0.1.0-alpha.3. It preserves Ubuntu 26.04 support and fixes control/agent startup through the versioned `current` symlink. The new command is in `docs/SERVER_SETUP.md`. Previous release assets stay unchanged.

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

Agent HMAC tests use loopback transport: Unix-socket binds are prohibited in this workspace. User output verifies OS preflight, package/runtime installation, nginx syntax and IP certificate issuance. Agent/control socket permissions and startup, renewal execution, restart persistence and browser/device layout still need verification after alpha.3. The managed browser preview was unavailable. The 1 GB / 1 vCPU / 10 GB target has not been benchmarked.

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

## Host continuation

1. Obtain the actual host inventory through an authorized SSH-capable environment. Run the release preflight, then install without replacing existing unmanaged services. Preserve SSH access.
2. Verify trusted IP HTTPS and renewal; open the terminal claim URL, let the user create their own administrator, finish IP onboarding, sign out/in, restart services and verify persistence.
3. Implement custom-domain activation, account recovery and optional MFA. Add tested state backups/restores before production workloads.
4. Integrate deployments/files/logs, then other services; add health-gated releases/rollback, volumes, resource enforcement, queues/log retention, audit/permissions/notifications and measured capacity.

No passwords, raw claims, tokens, private keys or live environment values belong in source, fixtures, release assets or documentation. Backups need the matching database and vault key as well as agent/config/certificate state. See `docs/INSTALLATION_FLOW.md`, `contracts/setup.openapi.json` and `PLATFORM_PLAN.md` for remaining contracts and phases.
