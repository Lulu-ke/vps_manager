import {initialize as config} from '$lib/models/config.js';
import {initialize as zip} from '$lib/models/zip-project.js';
import {initialize as sample} from '$lib/models/sample-project.js';
import {initialize as content} from '$lib/models/file-content.js';
import {initialize as files} from '$lib/models/file-manager.js';
import {initialize as database} from '$lib/models/database-model.js';
import {initialize as domains} from '$lib/models/domain-model.js';
import {initialize as platformModel} from '$lib/models/platform-model.js';
import {initialize as projects} from '$lib/models/project-readiness.js';
import {initialize as code} from '$lib/models/code-language.js';
import {initialize as editor} from '$lib/features/file-editor.js';
import {initialize as explorer} from '$lib/features/file-explorer.js';
import {initialize as credentials} from '$lib/models/key-credentials.js';
import {initialize as operations} from '$lib/models/operations-model.js';
import {initialize as installationModel} from '$lib/models/installation-model.js';
import {initialize as installationUI} from '$lib/features/installation-ui.js';
import {initialize as help} from '$lib/models/help-content.js';
import {initialize as surfaces} from '$lib/features/ui-surfaces.js';
import {initialize as ssh} from '$lib/features/ssh-manager.js';
import {initialize as workflows} from '$lib/features/operations-ui.js';
import {initialize as assistant} from '$lib/features/floating-assistant.js';
import {initialize as serverSync} from '$lib/live/server-sync.js';

export async function run(){


 const hostStub = new Proxy({location:{hash:''},takeClaim:()=>null},{get:(t,k)=>k in t?t[k]:()=>{}});
const bindings = {};
 for (const init of [config, zip, sample, content, files, database, domains, platformModel, projects, code, editor, explorer, credentials, operations, installationModel, installationUI, help, surfaces, ssh, workflows, assistant, serverSync]) {
   init(bindings, {...hostStub, serverLive: true});
 }
 // seed() equivalent (minimal demo seed) + the pulled mappings exactly as server-sync writes them
 const state = {
   version: 1, serverName: 'Leaseweb VPS', github: true,
   apps: [{id: 'app-blog', slug: 'blog', name: 'blog', runtime: 'node', framework: 'PHP', buildMode: 'auto', source: 'folder', repo: '', branch: '', domain: 'blog.billucsolutions.co.ke', defaultDomain: 'blog.billucsolutions.co.ke', env: [], nodeVersion: '24.x', rootFolder: '.', serverPath: '/home/portside/projects/blog', startMethod: 'command', startCommand: 'npm start', startupFile: '', archive: null, autoDeploy: false, status: 'Ready', time: 'x', commit: 'Revision abc', hash: 'abc', serverId: 16, port: 4100, runtimeLogs: []},
    {id: 'app-n8n', slug: 'n8n', name: 'n8n', runtime: 'node', framework: 'Docker', buildMode: 'auto', source: 'folder', repo: '', branch: '', domain: 'n8n.apps.portside.host', defaultDomain: 'n8n.apps.portside.host', env: [], nodeVersion: '24.x', rootFolder: '.', serverPath: '/home/portside/projects/n8n', startMethod: 'command', startCommand: 'n8n', startupFile: '', archive: null, autoDeploy: false, status: 'Building', time: 'x', commit: 'Building', hash: '', serverId: 21, port: 4200, runtimeLogs: []}],
   databases: [], media: [], domains: [{id: 'dom-2', serverId: 2, name: 'blog.billucsolutions.co.ke', app: 'blog', ssl: true, destination: 'http://127.0.0.1:4100', kind: 'application'}],
   dns: [], jobs: [{id: 'job-14', serverId: 14, name: 'wiring-check', command: 'echo hi', schedule: '0 2 * * *', timezone: 'UTC', label: 'Every day at 02:00', app: '', enabled: true, last: 'Not run yet', result: '—', nextRun: null}],
   deployments: [{id: 'deploy-blog', appId: 'app-blog', app: 'blog', source: 'folder', archiveName: '', serverPath: '/home/portside/projects/blog', branch: '', commit: 'Revision abc', hash: 'abc1234', status: 'Ready', time: 'x', duration: '—', logs: [], preview: null}],
   activity: [], domainZones: [], access: {keys: [{id: 'key-3', serverId: 3, keyId: 'id_3', username: 'vpsmanager', comment: '', state: 'Deployed', type: 'ssh-ed25519', size: '', fingerprint: 'SHA256:x', publicKey: '', hasPrivateKey: false, authorizationRequested: true, revoked: false}]},
   mail: {enabled: true, domains: [{zoneId: 'dom-9', domainId: 9, name: 'audit-mail.test', address: '@audit-mail.test', mxReviewed: true, dkim: ''}], mailboxes: [{id: 'mailbox-4', serverId: 4, address: 'notify@audit-mail.test', domain: 'audit-mail.test', local: 'notify', quotaMB: 64, usedMB: 0}], aliases: [], messages: [], forwarders: [], queue: [], spam: {engine: 'spamassassin', enabled: false, sensitivity: 'balanced', quarantine: true, allow: [], block: []}},
   storageKeys: [{id: 'token-5', serverId: 5, name: 'audit', permissions: ['storage:read'], revoked: false, token: ''}],
   storageUsage: {used: 1000, quota: 2048 * 1024 * 1024},
   fileManager: {version: 2, root: '/home/portside/projects', entries: [
     {id: 'r', kind: 'folder', name: 'projects', path: '/home/portside/projects', modified: new Date().toISOString()},
     {id: 'f-blog', kind: 'folder', name: 'blog', path: '/home/portside/projects/blog', modified: new Date().toISOString(), server: true},
     {id: 'e1', kind: 'file', name: 'package.json', path: '/home/portside/projects/blog/package.json', size: 100, modified: new Date().toISOString(), server: true}
   ]},
   storageFileManager: {version: 2, root: '/storage', entries: [{id: 's', kind: 'folder', name: 'storage', path: '/storage', modified: new Date().toISOString()}]}
 };
 try {
   bindings.PortsideExplorer.hydrate(state);
   bindings.PortsideFiles.refreshProjects(state.fileManager);
   bindings.PortsideDatabases.hydrate(state);
   for (const domain of state.domains) if (domain.app === 'Media storage') domain.app = 'Stored files';
   bindings.PortsideDomains.hydrate(state);
   bindings.PortsidePlatform.hydrate(state);
   bindings.PlatformOperations.hydrate(state);
   bindings.PlatformInstallation.hydrate(state);
   console.log('HYDRATE CHAIN OK');
 } catch (e) {
   console.log('THROWS:', e.message);
   console.log((e.stack || '').split('\n').slice(1, 5).join('\n'));
 }
 
}