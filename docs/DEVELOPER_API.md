# Portside — Developer API

All endpoints are JSON over HTTPS on your server. Two authentication surfaces:

## 1. Owner session (what the console uses)
```
POST /api/auth/login   {"email":"…","password":"…"}
→ Set-Cookie: __Host-vps_session=…   (HttpOnly, SameSite=Strict)
→ {"csrfToken":"…"}
```
Mutating calls must repeat the token in the `x-csrf-token` header. MFA-enabled accounts confirm via `POST /api/auth/mfa`.

## 2. Scoped API tokens (scripts & integrations)
Mint in **Access → API tokens** with scopes (`status:read`, `storage:write`, `terminal:exec`, …). Tokens are stored only as digests and are revocable.
```
curl -H "Authorization: Bearer $TOKEN" https://YOUR-SERVER/api/workspace/status
POST /api/workspace/storage       {"name":"x.txt","contentB64":"…"}   (storage:write)
POST /api/terminal                {"command":"vps-manager health"}    (terminal:exec)
GET  /api/workspace/storage                                            (storage:read)
```

## Owner endpoint map
- **Applications**: `GET/POST /api/applications`, `POST /api/applications/<slug>/redeploy`, `/lifecycle`, `GET/PUT /api/applications/<slug>/env`, `POST /api/applications/<slug>/github` (returns webhook URL + one-time secret), volumes, backups.
- **Deployments/bundles**: `GET/POST /api/deployments`, `POST /api/deployments/upload` (zip, base64), activate/rollback.
- **Files**: `GET /api/files/roots`, `GET /api/files/list|content|download?root=&path=`, `POST /api/files/upload {root,path,contentB64}`, `POST /api/files/op {action:mkdir|write|rename|copy|delete|extract,path,to,content}`.
- **Databases**: `GET/POST /api/databases` (`{engine,name,remote}`), `POST /api/databases/<id>/password`, `DELETE /api/databases/<id>` — response carries `webtools` links when phpMyAdmin/Adminer/pgAdmin are installed.
- **Email**: `GET /api/mail`, `POST /api/mail/domains`, `/domains/<id>/mailboxes`, `/mailboxes/<id>/password`, `GET/POST /api/mail/mailboxes/<id>/autorespond`, `POST/DELETE /api/mail/forwarders…`, `POST /api/mail/domains/<id>/dkim`.
- **Webmail** (mailbox session): `POST /api/webmail/login|logout|send`, `GET /api/webmail/folders|messages|message`.
- **Domains**: `GET/POST/DELETE /api/domains…` (zones, records, SSL state).
- **Storage**: `GET/POST/DELETE /api/storage`, `POST /api/storage/<id>/links` → public `GET /f/<token>`, `DELETE /api/storage/links/<id>`.
- **Monitoring**: `GET /api/server/status|history|alerts|audit`, `POST /api/server/benchmark`, terminal `POST /api/terminal`.
- **Jobs**: `GET/POST /api/jobs`, `POST /api/jobs/<id>/run`, `DELETE /api/jobs/<id>`.
- **Settings**: `GET/POST /api/settings/platform-name`, `GET/POST /api/settings/notifications`, `PUT /api/settings/dashboard-address`, `GET /api/settings/security`, MFA + recovery under `/api/settings/security/…`.
- **Backups**: `GET/POST /api/backup`, `/api/backup/schedule|verify|prune|offhost`.

## GitHub webhooks
`POST /api/webhooks/github/<slug>` — signature-verified (`x-hub-signature-256`, per-app secret), JSON payloads, triggers a redeploy of the linked repository.

## Guardrails
Scoped tokens; origin-pinned sessions; CSRF on mutations; rate limits on login/recovery/webmail; path canonicalization; size limits; nothing destructive reachable from a read-scoped token. Every privileged action lands in the hash-chained audit log (`GET /api/server/audit`).
