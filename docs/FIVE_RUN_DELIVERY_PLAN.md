# Five runs to complete the platform

Owner direction, 28 November 2026: finish live monitoring, then account recovery and optional MFA in the current foundation batch. After that, complete the remaining platform in the five runs below. Preserve the approved UI and implement the underlying services and tests. A working prototype action does not count as a completed integration.

## Starting point and fixed choices

- Baseline: alpha.8, commit `cab92f2`; health/restart checks, staging renewal rehearsal, encrypted backup/isolated restore/off-host verification and first static HTTPS app are recorded in the repository. The owner has now separately confirmed sign-out/sign-in works.
- Dashboard stays on `https://95.211.164.33/`. Future hostname: `server.billucsolutions.co.ke`. The owner wants to configure that manually while observing. Do not activate it, edit DNS, request its certificate or switch origins automatically.
- Existing administrator, vault, backups, configuration and `/apps/first-app/` must survive upgrades. Static deployment at `/apps/` is an initial proof, not the finished hosting engine.
- No hosted control-plane/storage/mail dependency. GitHub is the explicitly requested source integration; public CAs provide browser trust. Libraries/self-hosted services are allowed; keep secrets on the server.
- The 1 vCPU / 1 GB RAM / 10 GB target applies to a measured core workload. Optional mail/filtering/AI services need their own resource budgets. Do not promise that every service can run together on that minimum host.

## Completion rules for every run

1. Read `AGENTS.md`, `HANDOFF.md`, `FOUNDATION_CHECKLIST.md` and this plan; pull current source and preserve others' changes.
2. Complete vertical paths through native UI, authenticated API, durable state, constrained agent/services and public result. Remove preview labels only for the paths actually integrated.
3. Test normal operation, denied actions, invalid input, concurrent changes, service failures, restart persistence and restoration of affected data. Use real services for integration tests; mocked success alone cannot close a run.
4. Build/package an immutable version, apply it without resetting the owner and run smoke checks on the target VPS. Record a staging/fixture result separately from a real production-domain result.
5. Commit source, evidence and handoff checkpoints. Record exact commit/release, commands, results, pending operator actions and the next step before context ends. A run may resume from its checkpoints; do not label unfinished work complete because a session ends.

## Run 1 — Complete core hosting end to end

This run includes all core deployment sources AND the file/database/domain layers they depend on. Do not split off an unfinished core workflow and call deployment complete.

### Application and source workflows

- [ ] Real application registry replaces browser-only seed resources across Applications, Overview, Deployments, Logs, Environment, Domains and Settings.
- [ ] ZIP upload: bytes land on the VPS, limits/integrity/path validation run, roots/monorepos are identified, source is extracted safely and an immutable revision is selected.
- [ ] GitHub integration: secure account/repository connection, private/public repo access, branch/root selection, least-privilege encrypted credentials, signed webhook validation, delivery deduplication and automatic deploys on the configured branch.
- [ ] Existing-folder deployment from File manager uses the actual server folder and source revision, with accurate missing/unverified/build-time evidence.
- [ ] Node.js, Next.js, static frontends, Python, PHP and Docker recipes execute through supported build/runtime paths. Unsupported layouts explain what is needed; no uploaded code executes inside the control API.
- [ ] Isolated queued builds, runtime/version/build/start overrides, environment/secret handling, port discovery, non-root application containers, health checks, resource limits and cancellation.
- [ ] Atomic promotion, version/history, failure recovery and rollback keep the last healthy release live. Persistent application volumes survive a redeploy/restart.
- [ ] Real start/stop/restart/redeploy/delete, central runtime/deployment streaming logs, useful failure messages and redaction. Preview capture is a bounded job against the actual deployed site; label user-uploaded screenshots accurately.
- [ ] Temporary app URLs, optional primary/custom app domains, proxy routing and automatic HTTPS work for real deployments.
- [ ] Establish separate application/control origins before serving untrusted application JavaScript. The initial same-origin `/apps/` proof must not become a way to read the owner's control API or obtain administrator cookies. Do not use an unrequested third-party wildcard-domain provider.

### File manager, databases and domains

- [ ] Full server File manager: scoped roots, upload/download, view/edit in dedicated tabs, language detection, create/rename/move/copy/delete, folders, path editing, extraction/archive creation, multi-select and bulk actions. Handle conflicts, symlinks, traversal, limits and connected application paths correctly.
- [ ] MySQL and PostgreSQL provisioning, persistent engine data, real database/user lifecycle, database-scoped access, all requested MySQL custom privileges, appropriate PostgreSQL ownership/grants and application connection bindings.
- [ ] Private database networking by default; SSH tunnel and explicit IP/CIDR-limited TLS remote access with actual firewall enforcement. Verify allowed and denied clients.
- [ ] Actual self-hosted phpMyAdmin/pgAdmin open in new tabs with protected authentication and no credentials in URLs; never expose an unauthenticated administration service.
- [ ] Domain/subdomain CRUD, destinations, existing-DNS instructions, managed authoritative DNS/registrar delegation, record validation/conflicts, HTTPS issuance/renewal and custom certificates where supported.
- [ ] DNS management preserves unrelated records, especially mail. Nameserver instructions reflect configured servers, not placeholder names or invented redundant infrastructure.
- [ ] Keep the dashboard IP active and leave the reserved dashboard hostname for the owner's manual configuration. Application-domain setup remains an explicit application/domain workflow.

### Run 1 acceptance

Deploy the supported fixture matrix from ZIP, GitHub and File manager; verify real HTTP behavior, Next.js SSR/API/assets, backend startup, database reads/writes/grant denials, environment updates and branch-specific push deployment. Exercise a failed build, failed health check, duplicate webhook, conflicting file edit, extraction attack, denied filesystem/database access, secret redaction, rollback and service restart. Verify an owned application hostname with real DNS and trusted HTTPS, plus private database isolation and protected new-tab administration tools. The owner's actual domain/DNS access is a prerequisite for the corresponding live checks. Evidence must distinguish those checks from local test zones and CA staging.

## Run 2 — Protected storage, schedules and access

- [ ] Stored files use actual isolated server storage with folders and quotas, separate from application sources and private platform/SSH/certificate state.
- [ ] Scoped API access, expiring/revocable token links, private documents/images, range/download behavior and application SDK/API examples. Raw tokens shown once; enforce expiry, scope and revocation server-side.
- [ ] Real scheduled jobs in application containers, human schedule/timezone builder, next-run calculation, overlap handling, timeout/retry/cancel, run history and bounded logs.
- [ ] SSH key create/upload/paste, authorization/revocation and ownership/permission handling; sensitive exports remain protected. File manager Home views reflect authorized server files.
- [ ] Authenticated scoped terminal/PTY with origin/session checks, revocation and no implicit root shell from an API token.
- [ ] Scoped workspace API/integrations and reviewed assistant functions invoke the same authorized APIs. AI remains optional; ordinary workflows work without a model.

Acceptance: store/retrieve through an authorized app, reject expired/revoked/cross-scope access, prove storage survives restarts; execute jobs across supported runtimes/timezones and failure cases; verify SSH/terminal scope and revocation using actual services. Test uploads cannot reach private keys or control state.

## Run 3 — Domain email and custom webmail

- [ ] Optional self-hosted SMTP/IMAP, per-domain mailboxes/passwords/quotas, real sending/receiving, global mailbox listing and focused domain mailbox settings.
- [ ] Custom webmail folders/messages/compose/reply/drafts/attachments/search through authenticated mailbox-scoped services.
- [ ] Forwarders and loop prevention, spam filtering/quarantine, queue/failure views, DKIM signing/rotation, SPF/DMARC guidance, TLS and domain-specific delivery checks.
- [ ] Check provider SMTP restrictions and PTR/rDNS control. Show actual external-DNS instructions and require explicit review before altering existing MX records.
- [ ] Mail backup/restore and a separately measured optional-service budget. Do not claim guaranteed inbox placement from DNS checks alone.

Acceptance: external inbound/outbound messages with inspected authentication headers, correct mailbox isolation, rejected unauthorized relay, forwarder-loop/spam/quarantine tests, quota enforcement, restart persistence and a restored mailbox. Record deliverability prerequisites still controlled by the VPS provider/registrar.

## Run 4 — Operations, resilience and resource enforcement (delivered alpha.13, commit e940be8)

- [x] Extend the tested control-plane backup foundation to real app volumes, SQL engines, stored files, DNS and mail, with automated schedules/retention and a user-controlled off-host destination.
- [x] Restore into a clean environment and compare application/database/file/mail results; test wrong keys, corrupt archives, partial failure, available disk and failed restores without replacing healthy state.
- [x] Complete update/upgrade rollback and recovery paths across platform and application versions, schema migrations and compatibility checks.
- [x] Build queue fairness, memory/CPU/disk enforcement, log rotation/retention, disk/certificate/backup alerts and failure notifications.
- [x] Real monitoring history, service restart/failure visibility and capacity measurements. Benchmark the defined minimum-host core workload and document safe concurrency and optional-service limits.
- [x] Durable audit history, roles/permissions, API-token scopes and session/recovery controls across every integrated service.

Acceptance: kill/restart services, fill a bounded test disk/volume, exceed workload budgets, interrupt an upgrade/backup/deploy and recover. Prove the tested backup restores useful workloads, limits are enforced and alerts contain useful evidence without secrets.

## Run 5 — Release qualification and final onboarding (delivered alpha.13, commit e940be8; see HANDOFF.md for pending external items)

- [x] Clean-host install and upgrade matrix for advertised OS/architectures, trusted HTTPS/renewal, claim expiry/replay/concurrency, owner preservation, sign-in/recovery/MFA and manual dashboard-domain setup.
- [x] Browser tests at phone/tablet/desktop widths for complete user journeys, keyboard/touch, dialogs, long names, compact tables, tooltips, accessibility and consistency with the approved interface.
- [x] Full real-service integration/security suite covering Runs 1–4, dependency/update review, origin isolation, least privilege, backup recovery and no-secret logging/export checks.
- [x] Reproducible release artifacts/checksums/signing policy, upgrade/recovery notes, clear capability/limit labels, operator and developer runbooks and a final handoff index.
- [x] Reinstall/recover on a clean test host using only published instructions and retained backups, then install the qualified version on the user's VPS with explicit evidence.

Acceptance: publish a release only after the advertised production journeys pass. The manual dashboard hostname remains the owner's action unless they later authorize activation. Anything blocked by external credentials, DNS, provider policy or hardware is recorded as pending, not silently marked complete.
