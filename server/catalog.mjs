/**
 * One-click application catalog. Each entry deploys through the normal
 * pipeline (github tarball build → systemd unit with PORT env → health
 * check). RAM notes are honest measured targets on a small VPS.
 */
const MANIFESTS=[
 {
  id:'n8n',
  name:'n8n',
  description:'Workflow automation (visual editor, 400+ integrations). Local SQLite database — no external database needed. First visit walks you through creating the admin account.',
  framework:'node',
  repo:'Lulu-ke/catalog-n8n',
  branch:'main',
  database:null,
  buildCmd:null,
  startCmd:null,
  env:[
   {key:'N8N_PORT',valueFrom:'port'},
   {key:'N8N_HOST',value:'127.0.0.1'},
   {key:'N8N_USER_FOLDER',valueFrom:'userFolder'},
   {key:'GENERIC_TIMEZONE',value:'UTC'},
   {key:'N8N_RUNNERS_ENABLED',value:'false'},
   {key:'NODE_OPTIONS',value:'--max-old-space-size=1024'}
  ],
  healthPath:'/',
  memoryMax:'1G',
  ramNote:'≈ 600–900 MB RAM'
 },
 {
  id:'umami',
  name:'Umami Analytics',
  description:'Privacy-focused web analytics. Provisions a dedicated PostgreSQL database automatically. First login: admin / umami — change it immediately.',
  framework:'node',
  repo:'Lulu-ke/catalog-umami',
  branch:'main',
  database:{engine:'postgresql'},
  buildCmd:'git clone --depth 1 https://github.com/mikecao/umami.git app && cd app && npm install --no-audit --no-fund && npm run build-postgres',
  startCmd:'node app/server.js',
  env:[
   {key:'NODE_ENV',value:'production'},
   {key:'HOSTNAME',value:'127.0.0.1'},
   {key:'NODE_OPTIONS',value:'--max-old-space-size=320'}
  ],
  envFromDatabase:'DATABASE_URL',
  healthPath:'/api/heartbeat',
  ramNote:'≈ 300–450 MB RAM + PostgreSQL'
 },
 {
  id:'wordpress',
  name:'WordPress',
  description:'The classic CMS on PHP’s built-in server with a dedicated MySQL database — a very lean footprint. The WordPress installer walks you through the final setup; for heavy traffic move to php-fpm later.',
  framework:'php',
  repo:'Lulu-ke/catalog-wordpress',
  branch:'main',
  database:{engine:'mysql'},
  buildCmd:'curl -fsSL https://wordpress.org/latest.tar.gz | tar -xz --strip-components=1',
  startCmd:null,
  env:[
   {key:'WORDPRESS_DB_HOST',value:'127.0.0.1'}
  ],
  envFromDatabase:'wordpress',
  healthPath:'/',
  ramNote:'≈ 40–80 MB RAM + MySQL'
 },
 {
  id:'uptime-kuma',
  name:'Uptime Kuma',
  description:'Self-hosted uptime monitoring with public status pages. Local SQLite — pairs well with the console’s alert emails.',
  framework:'node',
  repo:'Lulu-ke/catalog-uptime-kuma',
  branch:'main',
  database:null,
  buildCmd:'git clone --depth 1 https://github.com/louislam/uptime-kuma.git app && cd app && npm ci --omit=dev',
  startCmd:'node app/server/server.js',
  env:[
   {key:'UPTIME_KUMA_HOST',value:'127.0.0.1'},
   {key:'NODE_OPTIONS',value:'--max-old-space-size=256'}
  ],
  healthPath:'/',
  ramNote:'≈ 120–200 MB RAM'
 }
];

const catalogIndex=new Map(MANIFESTS.map(entry=>[entry.id,entry]));

export function catalogList(){return MANIFESTS.map(({id,name,description,framework,database,healthPath,ramNote,memoryMax})=>({id,name,description,framework,database,healthPath,ramNote,memoryMax}));}
export function catalogEntry(id){return catalogIndex.get(String(id||'').toLowerCase())||null;}
