import { api } from '$lib/live/client';

// Server bridge for the live console: the prototype UI stays untouched, the data
// comes from the real control API. Every helper translates between the demo-path
// space the views render ('/home/portside/projects', '/storage') and the real
// file roots ('apps' -> work directory, 'storage' -> persistent storage).
export function initialize(consoleBindings, host = {}) {
 const live = !!host.serverLive;
 const DEMO_ROOT = consoleBindings.PlatformConfig.projectRoot;
 const STORAGE_ROOT = '/storage';
 let serverApps = [];
 const rootId = section => section === 'storage' ? 'storage' : section === 'home' ? 'home' : 'apps';
 const demoRoot = section => section === 'storage' ? STORAGE_ROOT : section === 'home' ? '/home/vpsmanager' : DEMO_ROOT;
 const rel = (section, path) => {
  const clean = String(path || '').replace(/\/+$/, '');
  const base = demoRoot(section);
  if (clean === base) return '.';
  if (!clean.startsWith(base + '/')) throw new Error('Choose a folder inside ' + base + '.');
  return clean.slice(base.length + 1);
 };
 const fromRel = (section, value) => {
  const clean = String(value || '.').replace(/^\/+/, '').replace(/\/+$/, '');
  return clean === '.' || clean === '' ? demoRoot(section) : demoRoot(section) + '/' + clean;
 };
 const jobLabel = job => {
  try {
   const expression = String(job.schedule || '');
   const parts = expression.split(/\s+/);
   if (parts.length === 5 && parts[2] === '*' && parts[4] === '*' && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) return 'Every day at ' + String(Number(parts[1])).padStart(2, '0') + ':' + String(Number(parts[0])).padStart(2, '0');
   if (parts.length === 5 && /^\d+$/.test(parts[2]) && parts[4] === '*') return 'Monthly on day ' + Number(parts[2]);
   return 'Custom schedule';
  } catch { return 'Custom schedule'; }
 };
 const engineName = value => String(value).toLowerCase() === 'postgres' || String(value).toLowerCase() === 'postgresql' ? 'PostgreSQL' : 'MySQL';
 const idFor = (prefix, serverId) => prefix + '-' + serverId;
 const serverIdOf = value => {
  const match = String(value || '').match(/-(\d+)$/);
  return match ? Number(match[1]) : null;
 };
 async function listDir(section, path) {
  const result = await api('/api/files/list?root=' + encodeURIComponent(rootId(section)) + '&path=' + encodeURIComponent(rel(section, path)));
  const base = rel(section, path);
  const prefix = base && base !== '.' ? base + '/' : '';
  return (result.entries || []).map(entry => ({
   name: entry.name,
   kind: entry.dir || entry.isDirectory || entry.kind === 'dir' || entry.kind === 'folder' ? 'folder' : 'file',
   size: entry.size || 0,
   modified: entry.modified ? new Date(entry.modified).toISOString() : new Date().toISOString(),
   path: fromRel(section, prefix + entry.name),
   server: true
  }));
 }
 function buildStore(section, listings) {
  const root = demoRoot(section);
  const entries = [{
   id: 'folder-' + root.replaceAll('/', '-'),
   kind: 'folder',
   name: root.split('/').pop() || root,
   path: root,
   modified: new Date().toISOString(),
   server: true
  }];
  const seen = new Map(entries.map(entry => [entry.path, entry]));
  const ensureFolders = path => {
   const clean = String(path || '').replace(/\/+$/, '');
   if (seen.has(clean) || !clean.startsWith(root + '/')) return;
   ensureFolders(clean.slice(0, clean.lastIndexOf('/')) || root);
   const entry = {
    id: 'folder-' + clean.replaceAll('/', '-'),
    kind: 'folder',
    name: clean.slice(clean.lastIndexOf('/') + 1),
    path: clean,
    modified: new Date().toISOString(),
    server: true
   };
   seen.set(clean, entry);
   entries.push(entry);
  };
  for (const item of listings) {
   if (item.kind === 'folder') ensureFolders(item.path);
   else entries.push(item);
  }
  return { version: 2, root, entries };
 }
 async function pullFiles(state) {
  const sections = [];
  for (const [section, key] of [['projects', 'fileManager'], ['storage', 'storageFileManager']]) {
   try {
    const root = demoRoot(section);
    const top = await listDir(section, root);
    const listings = [...top];
    for (const entry of top.filter(item => item.kind === 'folder').slice(0, 40)) {
     try { listings.push(...(await listDir(section, entry.path))); } catch { /* folder may vanish */ }
    }
    state[key] = buildStore(section, listings.map(item => ({ ...item, path: item.path })));
    sections.push(section);
   } catch { /* files API not ready */ }
  }
  return sections;
 }
 consoleBindings.ServerSync = Object.freeze({
  live: () => live,
  demoRoot,
  sectionRoot: rootId,
  rel,
  fromRel,
  serverApps: () => serverApps,
  slugForApp: name => {
   const found = serverApps.find(app => app.name === name || app.slug === name);
   return found ? found.slug : null;
  },
  // ---------- hydration ----------
  async pull(state) {
   if (!live) return state;
   state.onboarding = { ...(state.onboarding || {}), completed: true };
   const jobs = [];
   const tasks = [];
   tasks.push(api('/api/applications').then(result => {
    const rows = Array.isArray(result) ? result : result.applications || [];
    serverApps = rows.map(app => ({ slug: app.slug, name: app.name || app.slug, status: app.status }));
   }).catch(() => { serverApps = []; }));
   tasks.push(api('/api/databases').then(result => {
    state.databases = (result.databases || []).map(row => ({
     id: idFor('db', row.id),
     serverId: row.id,
     name: row.name,
     database: row.name,
     engine: engineName(row.engine),
     serviceId: engineName(row.engine) === 'MySQL' ? 'mysql' : 'postgres',
     port: engineName(row.engine) === 'MySQL' ? 3306 : 5432,
     app: '',
     size: '—',
     passwordSet: row.passwordSet,
     usersMigrated: true
    }));
    state.databaseUsers = (result.databases || []).map(row => ({
     id: idFor('dbuser', row.id),
     serverId: row.id,
     name: row.user,
     serviceId: engineName(row.engine) === 'MySQL' ? 'mysql' : 'postgres',
     password: row.passwordSet ? 'Stored on the server' : 'Not set',
     grants: [{
      databaseId: idFor('db', row.id),
      role: 'writer',
      privileges: engineName(row.engine) === 'MySQL' ? ['select', 'insert', 'update', 'delete'] : ['select', 'insert', 'update', 'delete', 'sequences']
     }]
    }));
   }).catch(() => {}));
   tasks.push(api('/api/jobs').then(result => {
    state.jobs = (result.jobs || []).map(row => ({
     id: idFor('job', row.id),
     serverId: row.id,
     name: row.name,
     command: row.command,
     schedule: row.schedule,
     timezone: row.timezone || 'UTC',
     label: jobLabel(row),
     app: row.appSlug || '',
     enabled: !!row.enabled,
     last: row.lastRun ? new Date(row.lastRun).toLocaleString() : 'Not run yet',
     result: row.lastStatus || '—',
     nextRun: row.nextRun || null
    }));
   }).catch(() => {}));
   tasks.push(api('/api/sshkeys').then(result => {
    state.access = state.access || { keys: [] };
    state.access.keys = (result.keys || []).map(row => ({
     id: idFor('key', row.id),
     serverId: row.id,
     keyId: row.label || ('id_' + row.id),
     username: 'vpsmanager',
     comment: row.label || '',
     state: row.revokedAt ? 'Revoked' : row.deployed ? 'Deployed' : 'Uploaded',
     type: String(row.fingerprint || '').includes(':') ? 'ssh-ed25519' : 'ssh-rsa',
     size: '',
     fingerprint: row.fingerprint || '',
     publicKey: '',
     hasPrivateKey: false,
     authorizationRequested: !!row.deployed,
     revoked: !!row.revokedAt,
     createdAt: row.createdAt
    }));
   }).catch(() => {}));
   tasks.push(api('/api/storage').then(result => {
    const objects = result.objects || [];
    state.storageUsage = { used: result.usage || 0, quota: result.quota || 0 };
    state.storageFileManager = buildStore('storage', objects.map(row => ({
     name: row.name,
     kind: 'file',
     size: row.size || 0,
     modified: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
     server: true,
     storageId: row.id,
     mime: row.contentType || 'application/octet-stream',
     path: STORAGE_ROOT + '/' + row.name
    })));
    state.media = objects.map(row => ({
     id: idFor('media', row.id),
     storageId: row.id,
     name: row.name,
     size: row.size >= 1048576 ? (row.size / 1048576).toFixed(1) + ' MB' : row.size >= 1024 ? (row.size / 1024).toFixed(1) + ' KB' : row.size + ' B',
     type: (row.name.split('.').pop() || 'FILE').toUpperCase(),
     mime: row.contentType || 'application/octet-stream',
     path: STORAGE_ROOT + '/' + row.name
    }));
   }).catch(() => {}));
   tasks.push(api('/api/apitokens').then(result => {
    state.storageKeys = (result.tokens || []).map(row => ({
     id: idFor('token', row.id),
     serverId: row.id,
     name: row.name,
     permissions: row.scopes || [],
     revoked: !!row.revokedAt,
     token: ''
    }));
   }).catch(() => {}));
   tasks.push(api('/api/applications').then(result => {
    const rows = Array.isArray(result) ? result : result.applications || [];
    const frameworkLabels = { node: 'Node.js', next: 'Next.js', python: 'Python', php: 'PHP', docker: 'Docker', static: 'Static site' };
    state.apps = rows.map(row => {
     const rawHost = String(row.origin || '').replace(/^https?:\/\//, '').split(':')[0] || '';
     const hostname = rawHost && /^\d{1,3}(\.\d{1,3}){3}$/.test(rawHost) ? row.slug + '.apps.server.billucsolutions.co.ke' : (rawHost || row.slug + '.apps.server.billucsolutions.co.ke');
     return {
      id: idFor('app', row.slug),
      slug: row.slug,
      name: row.slug,
      runtime: row.kind === 'static' ? 'static' : 'node',
      framework: frameworkLabels[row.framework] || row.framework || 'Node.js',
      buildMode: 'auto',
      source: 'folder',
      repo: '',
      branch: '',
      domain: hostname,
      defaultDomain: hostname,
      env: [],
      nodeVersion: '24.x',
      rootFolder: '.',
      serverPath: DEMO_ROOT + '/' + row.slug,
      startMethod: 'command',
      startCommand: 'npm start',
      startupFile: '',
      archive: null,
      autoDeploy: false,
      status: row.currentRevision ? 'Ready' : 'Building',
      time: row.created_at ? new Date(row.created_at).toLocaleString() : '—',
      commit: row.currentRevision ? 'Revision ' + row.currentRevision : 'Awaiting first build',
      hash: row.currentRevision || '',
      serverId: row.id,
      port: row.port,
      runtimeLogs: []
     };
    });
   }).catch(() => {}));
   tasks.push(api('/api/applications').then(result => {
    const rows2 = Array.isArray(result) ? result : result.applications || [];
    state.deployments = rows2.map(row => ({
     id: idFor('deploy', row.slug),
     appId: idFor('app', row.slug),
     app: row.slug,
     source: 'folder',
     archiveName: '',
     serverPath: DEMO_ROOT + '/' + row.slug,
     branch: '',
     commit: row.currentRevision ? 'Revision ' + row.currentRevision : 'Awaiting first build',
     hash: String(row.currentRevision || '').slice(-7) || '—',
     status: row.currentRevision ? 'Ready' : 'Building',
     time: row.created_at ? new Date(row.created_at).toLocaleString() : '—',
     duration: '—',
     logs: [],
     preview: null
    }));
   }).catch(() => {}));
   tasks.push(api('/api/domains').then(result => {
    state.domains = (result.domains || []).map(row => ({
     id: idFor('dom', row.id),
     serverId: row.id,
     name: row.hostname,
     app: row.slug,
     ssl: !!row.https,
     destination: row.destination,
     kind: row.kind
    }));
   }).catch(() => {}));
   tasks.push(api('/api/mail').then(result => {
    const previous = state.mail && state.mail.spam ? state.mail.spam : { engine: 'spamassassin', enabled: false, sensitivity: 'balanced', quarantine: true, allow: [], block: [] };
    state.mail = {
     enabled: (result.domains || []).length > 0,
     domains: (result.domains || []).map(row => ({
      zoneId: idFor('dom', row.id),
      domainId: row.id,
      name: row.domain,
      address: '@' + row.domain,
      mxReviewed: !!row.mxReviewed,
      dkim: row.dkimSelector || ''
     })),
     mailboxes: (result.mailboxes || []).map(row => ({
      id: idFor('mailbox', row.id),
      serverId: row.id,
      address: row.local + '@' + row.domain,
      domain: row.domain,
      local: row.local,
      quotaMB: row.quotaMb || 512,
      usedMB: 0
     })),
     aliases: [],
     messages: [],
     forwarders: (result.forwarders || []).map(row => ({
      id: idFor('forwarder', row.id),
      serverId: row.id,
      source: row.source + '@' + row.domain,
      destination: row.destination
     })),
     queue: result.queue || [],
     spam: previous
    };
   }).catch(() => {}));
   await Promise.allSettled(tasks);
   await pullFiles(state).catch(() => {});
   return state;
  },
  // ---------- file operations ----------
  files: {
   listDir,
   async mkdir(section, dirPath, name) {
    return api('/api/files/op', 'POST', { root: rootId(section), action: 'mkdir', path: rel(section, dirPath) + '/' + name });
   },
   async createFile(section, dirPath, name, contentText) {
    await api('/api/files/op', 'POST', { root: rootId(section), action: 'write', path: rel(section, dirPath) + '/' + name, content: String(contentText || '') });
    return { ok: true };
   },
   async writeFile(section, path, contentText) {
    return api('/api/files/op', 'POST', { root: rootId(section), action: 'write', path: rel(section, path), content: String(contentText || '') });
   },
   async readFile(section, path) {
    return api('/api/files/content?root=' + encodeURIComponent(rootId(section)) + '&path=' + encodeURIComponent(rel(section, path)));
   },
   async upload(section, path, file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return api('/api/files/upload', 'POST', { root: rootId(section), path: rel(section, path) + '/' + file.name, contentB64: btoa(binary) });
   },
   async op(section, action, path, to) {
    return api('/api/files/op', 'POST', {
     root: rootId(section),
     action,
     path: rel(section, path),
     ...(to ? { to: rel(section, to) } : {})
    });
   }
  },
  // ---------- databases ----------
  databases: {
   async create(values) {
    return api('/api/databases', 'POST', {
     engine: values.engine === 'PostgreSQL' ? 'postgres' : 'mysql',
     name: values.name,
     username: values.username,
     password: values.password
    });
   },
   async remove(serverId) {
    return api('/api/databases/' + serverId, 'DELETE', {});
   },
   async password(serverId, password) {
    return api('/api/databases/' + serverId + '/password', 'POST', { password });
   }
  },
  // ---------- cron jobs ----------
  jobs: {
   async create(values) {
    return api('/api/jobs', 'POST', {
     name: values.name,
     command: values.command,
     schedule: values.schedule,
     timezone: values.timezone || 'UTC',
     ...(values.appSlug ? { appSlug: values.appSlug } : {})
    });
   },
   async update(serverId, values) {
    return api('/api/jobs/' + serverId, 'PUT', {
     ...(values.schedule ? { schedule: values.schedule } : {}),
     ...(values.command ? { command: values.command } : {}),
     ...(values.timezone ? { timezone: values.timezone } : {}),
     ...(values.enabled === undefined ? {} : { enabled: !!values.enabled })
    });
   },
   async remove(serverId) {
    return api('/api/jobs/' + serverId, 'DELETE', {});
   },
   async run(serverId) {
    return api('/api/jobs/' + serverId + '/run', 'POST', {});
   }
  },
  // ---------- ssh keys ----------
  ssh: {
   async create(label, publicKey) {
    return api('/api/sshkeys', 'POST', { label: label || 'SSH key', publicKey });
   },
   async remove(serverId) {
    return api('/api/sshkeys/' + serverId, 'DELETE', {});
   }
  },
  // ---------- storage ----------
  storage: {
   async upload(name, file, contentType) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return api('/api/storage', 'POST', { name, contentB64: btoa(binary), contentType: contentType || file.type || 'application/octet-stream' });
   },
   async share(storageId, expiresIn) {
    return api('/api/storage/' + storageId + '/links', 'POST', { expiresIn: expiresIn || null });
   },
   async remove(storageId) {
    return api('/api/storage/' + storageId, 'DELETE', {});
   }
  },
  tokens: {
   async create(name, scopes) {
    return api('/api/apitokens', 'POST', { name, scopes: scopes || ['storage:read'] });
   },
   async revoke(serverId) {
    return api('/api/apitokens/' + serverId, 'DELETE', {});
   }
  },
  // ---------- applications ----------
  applications: {
   async deployFolder(values) {
    return api('/api/applications/folder', 'POST', {
     slug: values.name,
     path: rel('projects', values.path),
     env: values.env || []
    });
   },
   async deployZip(values) {
    return api('/api/applications', 'POST', {
     slug: values.name,
     framework: values.framework || 'node',
     files: values.files,
     env: values.env || []
    });
   },
   async redeploy(values) {
    return api('/api/applications/' + encodeURIComponent(values.slug) + '/redeploy', 'POST', {
     path: rel('projects', values.path),
     env: values.env || []
    });
   },
   async status(slug) {
    const rows = await api('/api/applications');
    const list = Array.isArray(rows) ? rows : rows.applications || [];
    return list.find(row => row.slug === slug) || null;
   }
  },
  // ---------- monitoring ----------
  monitoring: {
   async refresh() {
    try {
     const sample = await api('/api/server/status');
     return {
      error: '',
      connected: sample.connected !== false,
      cpu: Number.isFinite(sample.cpuUsagePercent) ? sample.cpuUsagePercent : null,
      memoryUsedMB: Number.isFinite(sample.memoryTotal) && Number.isFinite(sample.memoryAvailable) ? Math.max(0, (sample.memoryTotal - sample.memoryAvailable) / 1048576) : null,
      memoryTotalMB: Number.isFinite(sample.memoryTotal) ? sample.memoryTotal / 1048576 : null,
      diskUsedMB: Number.isFinite(sample.diskTotal) && Number.isFinite(sample.diskAvailable) ? Math.max(0, (sample.diskTotal - sample.diskAvailable) / 1048576) : null,
      diskTotalMB: Number.isFinite(sample.diskTotal) ? sample.diskTotal / 1048576 : null,
      services: sample.services || [],
      sampledAt: sample.sampledAt || new Date().toISOString()
     };
    } catch (error) {
     return { error: error.message || 'The server agent is unreachable.', connected: false, sampledAt: new Date().toISOString() };
    }
   }
  }
 });
}
