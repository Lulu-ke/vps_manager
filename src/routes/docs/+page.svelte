<script lang="ts">
 let active=$state('toc');
 const sections=[
  {id:'getting-started',title:'Quickstart: your first application'},
  {id:'applications',title:'Applications & deployments'},
  {id:'files',title:'File manager & editor'},
  {id:'databases',title:'Databases & web tools'},
  {id:'email',title:'Email: domains, mailboxes, webmail'},
  {id:'domains',title:'Domains, subdomains & DNS'},
  {id:'monitoring',title:'Monitoring, alerts & backups'},
  {id:'security',title:'Access, tokens & security'},
  {id:'storage',title:'Storage'},
  {id:'terminal',title:'Terminal & guardrails'},
  {id:'rename',title:'Rename your platform'},
  {id:'api',title:'Developer API reference'},
  {id:'troubleshooting',title:'Troubleshooting'}
 ];
 function jump(id:string){active=id;document.getElementById(id)?.scrollIntoView({behavior:'smooth'});history.replaceState(null,'','#/docs');}
</script>

<div class="page-header"><div><h1>Documentation</h1><p>User manual, walkthroughs and the developer API — everything about running this console.</p></div></div>

<section class="panel" id="docs-toc">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Contents</h2><p class="settings-supporting-copy">Pick a section, or read top to bottom.</p></div></div>
  <div class="review-box">
   {#each sections as section}
    <p><button class="button small" onclick={()=>jump(section.id)}>{section.title}</button></p>
   {/each}
  </div>
 </div>
</section>

<section class="panel" id="getting-started">
 <h2>Quickstart: your first application</h2>
 <p>This console runs your VPS: applications, databases, email, domains, files, storage, monitoring and security, all from the browser. Everything you do here happens on your server — no third-party cloud in the middle.</p>
 <p><strong>1. Sign in.</strong> Open the dashboard address (for example <code>https://YOUR-SERVER-IP</code>) and sign in with the administrator account you created during setup. If you lose the password, the recovery link is issued on the server with <code>sudo vps-manager recover</code>; it is private, single-use and expires in 15 minutes.</p>
 <p><strong>2. Deploy something.</strong> Open <em>Applications → Deploy</em> and choose a source: upload a <strong>zip</strong> of your project, connect a <strong>GitHub</strong> repository, or point at files already on the server through the file manager. Static sites go live immediately; Node, Python and PHP projects get a systemd service, a dedicated port and health checks.</p>
 <p><strong>3. Open your app.</strong> When the build finishes the application turns <em>live</em> and gets an address like <code>https://YOUR-SERVER-IP:8100</code>. Attach a domain later in <em>Domains & DNS</em>.</p>
 <p><strong>4. Keep it safe.</strong> Turn on backups (Settings → Server settings → Backups), enroll MFA (Settings → Security), and add a notification email so alerts reach you.</p>
</section>

<section class="panel" id="applications">
 <h2>Applications & deployments</h2>
 <p>Each application is an isolated systemd service running under its own Linux user, with its own port, logs and optional volumes. Deploys create immutable releases under <code>/var/lib/vps-manager-work/&lt;slug&gt;/releases/</code>; activation flips a symlink, so a bad deploy is one click to roll back.</p>
 <p><strong>Sources.</strong> Zip upload (files are base64-safe and unpacked into the release), GitHub (the console fetches your repository — connect a repo to receive push webhooks for automatic redeploy), or the file manager (deploy files you already placed on the server).</p>
 <p><strong>Environment variables.</strong> Per-app env vars are stored encrypted and injected into the service; edit them without redeploying.</p>
 <p><strong>Health checks.</strong> Every deploy is probed before activation; an unhealthy build never goes live. Static apps are served by nginx directly.</p>
 <p><strong>Preview note.</strong> The application detail tabs (logs view, editor deep-links) are preview-level right now; list-level management, deploys, rollback and deletion are fully live.</p>
</section>

<section class="panel" id="files">
 <h2>File manager & editor</h2>
 <p>The file manager browses real server directories (apps, storage roots). Upload files or a whole <strong>zip</strong> and extract it in place, create folders, rename, download, and delete. The built-in editor opens text files with syntax highlighting, auto-detected language (HTML, CSS, JavaScript, JSON, Python and more — or pick manually), find-in-file, line numbers and unsaved-change protection.</p>
 <p><strong>Deploy from the file manager:</strong> place your project files in a directory, then create the application from those files — no upload needed. This is the fastest path for small fixes.</p>
</section>

<section class="panel" id="databases">
 <h2>Databases & web tools</h2>
 <p>Create MySQL/MariaDB and PostgreSQL databases with a dedicated, single-database user. The password is shown once and stored encrypted; rotate it any time. Deleting a database drops the database <em>and</em> its user.</p>
 <p><strong>Remote connections.</strong> Remote access is opt-in per database (MySQL/MariaDB): the checkbox creates the user for any host and switches MariaDB to listen on all interfaces. Use a strong password, and prefer SSH tunnels for daily work — close port 3306 again when you do not need it. PostgreSQL stays local-only by default for safety.</p>
 <p><strong>Web tools.</strong> When phpMyAdmin or Adminer are installed on the server, direct links appear in Databases → Admin tools. Adminer manages both MySQL and PostgreSQL. Keep those ports restricted; they are powerful by design.</p>
 <p><strong>Query runner.</strong> The database-tools page runs SQL against a chosen database from the browser for quick checks.</p>
</section>

<section class="panel" id="email">
 <h2>Email: domains, mailboxes, webmail</h2>
 <p><strong>Enable mail.</strong> Self-hosted mail (SMTP + IMAP via postfix/dovecot) ships as an optional bundle on the server. Outbound delivery to the internet additionally depends on your provider allowing port 25, reverse DNS (PTR) for the IP, and published DNS records.</p>
 <p><strong>Domains & mailboxes.</strong> Add a mail domain, confirm you reviewed its MX records, then create mailboxes with quotas. Each domain gets generated DKIM keys plus ready-to-publish SPF/DKIM/DMARC records shown in the panel.</p>
 <p><strong>Webmail.</strong> Open a mailbox in webmail to read, send and organize mail; sessions are scoped to that mailbox only. Forwarders route addresses elsewhere with loop detection.</p>
 <p><strong>Autoresponders.</strong> Every mailbox can carry a vacation-style autoresponder: enable it, write the subject and message, and anyone who emails the mailbox gets one reply per sender per day until you turn it off.</p>
</section>

<section class="panel" id="domains">
 <h2>Domains, subdomains & DNS</h2>
 <p>Connect a domain, choose how its DNS is served, and attach subdomains to applications. The panel shows exactly which records to publish (A/AAAA/CNAME, MX if you use mail, DKIM/SPF/DMARC), and SSL certificates are requested automatically once records resolve to this server.</p>
 <p><strong>Nameservers.</strong> Today the console manages records for domains pointed at this server (external or hosted DNS); running your own bind9 nameservers is on the roadmap. Until then, keep your registrar's nameservers and publish the shown records there.</p>
 <p><strong>Custom dashboard address.</strong> In Settings → Server settings you can move the console from the raw IP to a hostname — the certificate follows automatically.</p>
</section>

<section class="panel" id="monitoring">
 <h2>Monitoring, alerts & backups</h2>
 <p>Monitoring samples CPU, memory, disk and load every few seconds, keeps history, benchmarks disk hashing, and records service states. Alerts fire on rules: disk ≥ 90%, a service failing, or no successful backup in three days.</p>
 <p><strong>Email alerts.</strong> Set a notification email in Settings → Server settings; critical alerts are then mailed to you through this server's own mail system, at most once per hour per rule.</p>
 <p><strong>Backups.</strong> Schedule encrypted backups of the console state, applications, mail volumes and storage; copy them off-host to any SSH destination; verify and restore from the same page. The audit chain records every action.</p>
</section>

<section class="panel" id="security">
 <h2>Access, tokens & security</h2>
 <p><strong>Sessions.</strong> Owner sessions are HttpOnly, SameSite=Strict, origin-pinned and CSRF-protected. Review and revoke active sessions in Settings → Security; every privileged action lands in the tamper-evident audit chain (Activity).</p>
 <p><strong>MFA & recovery.</strong> Enroll TOTP multi-factor from Settings → Security; store the recovery codes. Recovery links are issued on the server only (<code>sudo vps-manager recover</code>) and revoke all sessions on use.</p>
 <p><strong>SSH keys & API tokens.</strong> Add your public keys (deployed to the server automatically) and mint scoped API tokens for the workspace API — the developer surface is in the API section below.</p>
</section>

<section class="panel" id="storage">
 <h2>Storage</h2>
 <p>Storage holds objects under the server quota with optional expiry, content types and share links. Upload from the browser or the API, list, download, and delete. Usage against the quota is shown on the page and mirrored in Monitoring.</p>
</section>

<section class="panel" id="terminal">
 <h2>Terminal & guardrails</h2>
 <p>The workspace terminal executes a deliberately narrow allow-list: health checks, unit status and journal tails, disk usage, nginx config tests and backup checks. Arbitrary shell commands are rejected by design — full root shells are what SSH is for. Scheduled cron jobs run their own commands as applications do, with timeouts and recorded output.</p>
 <p><strong>Other guardrails.</strong> Path traversal in the file manager is blocked and canonicalized; SQL, shell and mail-header injection are parameterized or escaped; bundles and uploads have size limits; login, recovery and webmail endpoints are rate-limited; secrets never appear in logs or API responses.</p>
</section>

<section class="panel" id="rename">
 <h2>Rename your platform</h2>
 <p>The console name (default “Portside”) is a single value stored on the server. Change it in Settings → Server settings → Platform name: the sidebar, footer, alert emails and API responses pick it up immediately — no restart, no rebuild.</p>
</section>

<section class="panel" id="api">
 <h2>Developer API reference</h2>
 <p>Two authentication surfaces exist: your <strong>owner session</strong> (what the console itself uses) and <strong>scoped API tokens</strong> (for scripts and integrations). All endpoints are JSON over HTTPS on your server.</p>
 <p><strong>Session auth.</strong> <code>POST /api/auth/login</code> with <code>&#123;"email":"…","password":"…"&#125;</code> sets an HttpOnly session cookie and returns a CSRF token; mutating calls must repeat it in the <code>x-csrf-token</code> header. MFA-enabled accounts confirm with <code>POST /api/auth/mfa</code>.</p>
 <p><strong>Token auth (workspace API).</strong> Create a token in Access → API tokens with scopes such as <code>status:read</code>, <code>storage:write</code>, <code>terminal:exec</code>, then call:</p>
 <div class="review-box">
  <p><code>GET /api/workspace/status</code> — server vitals · header <code>Authorization: Bearer &lt;token&gt;</code></p>
  <p><code>GET /api/workspace/storage</code> — storage usage · <code>storage:read</code></p>
  <p><code>POST /api/storage</code> — upload an object (name, contentB64) · <code>storage:write</code></p>
  <p><code>POST /api/terminal</code> — run an allow-listed command · <code>terminal:exec</code></p>
 </div>
 <p><strong>Owner endpoints (session cookie + CSRF).</strong> Applications: <code>GET/POST /api/applications</code>, <code>POST /api/applications/&lt;slug&gt;/redeploy</code>, <code>POST /api/applications/&lt;slug&gt;/lifecycle</code>. Databases: <code>GET/POST/DELETE /api/databases</code> (+ <code>remote:true</code>). Mail: <code>GET /api/mail</code>, <code>POST /api/mail/domains</code>, <code>/api/mail/domains/&lt;id&gt;/mailboxes</code>, <code>POST /api/mail/mailboxes/&lt;id&gt;/autorespond</code>. Files: <code>GET /api/files/roots|list</code>, <code>POST /api/files/op</code> (mkdir/rename/delete/extract), <code>POST /api/files/content</code>. Storage: <code>GET/POST/DELETE /api/storage</code>. Jobs: <code>GET/POST /api/jobs</code>, <code>DELETE /api/jobs/&lt;id&gt;</code>. Monitoring: <code>GET /api/server/status|history|alerts|audit</code>, <code>POST /api/server/benchmark</code>. Settings: <code>GET/POST /api/settings/platform-name</code>, <code>/api/settings/notifications</code>, <code>/api/settings/ai</code> (GET/POST), <code>/api/settings/ai/test</code>, <code>/api/ai/chat</code>, <code>/api/settings/security…</code>, <code>PUT /api/settings/dashboard-address</code>. Backups: <code>GET/POST /api/backup</code>, <code>/api/backup/schedule|verify|prune|offhost</code>.</p>
 <p><strong>GitHub webhooks.</strong> Connect a repo to an app; the console returns a per-app webhook URL (<code>/api/webhooks/github/&lt;slug&gt;</code>) and a one-time secret. Create the webhook in GitHub with JSON content type; pushes are signature-verified (x-hub-signature-256) and trigger a redeploy.</p>
 <p><strong>Guardrails.</strong> Tokens are scoped and revocable, stored only as digests; requests without the session origin are refused; every mutating call is rate-limited; nothing destructive is possible from a read-scoped token.</p>
 <p><strong>Example.</strong> <code>curl -H "Authorization: Bearer $TOKEN" https://YOUR-SERVER/api/workspace/status</code></p>
</section>

<section class="panel" id="troubleshooting">
 <h2>Troubleshooting</h2>
 <p><strong>Cannot sign in.</strong> Check the dashboard URL uses HTTPS; issue a recovery link on the server (<code>sudo vps-manager recover</code>).</p>
 <p><strong>App 404s on its port.</strong> The release may have failed its health check — open Applications, check the deploy status, and roll back if needed.</p>
 <p><strong>Mail not leaving the server.</strong> Outbound mail needs provider port-25 policy, PTR/rDNS and published SPF/DKIM/DMARC; the Email page shows the exact records.</p>
 <p><strong>Disk alerts.</strong> Clean old application releases and storage objects, then run a benchmark-free backup prune in Settings → Backups.</p>
 <p><strong>Something looks like sample data.</strong> Preview-level tools say so; if a page ever shows demo content while you are signed in, reload — you may have an expired session.</p>
</section>
