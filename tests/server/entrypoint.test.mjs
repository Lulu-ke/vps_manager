import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,symlinkSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {isDirectExecution} from '../../server/entrypoint.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const parent=resolve(root,'.vps-manager');mkdirSync(parent,{recursive:true});

test('main-module identity resolves canonical, release-link and symlink-preserving paths',()=>{const folder=mkdtempSync(join(parent,'entry-'));try{const link=join(folder,'current');symlinkSync(root,link,'dir');const canonical=resolve(root,'server/control.mjs'),alias=join(link,'server/control.mjs');assert.equal(isDirectExecution(pathToFileURL(canonical),alias),true);assert.equal(isDirectExecution(pathToFileURL(alias),canonical),true);assert.equal(isDirectExecution(pathToFileURL(canonical),resolve(root,'server/agent.mjs')),false);assert.equal(isDirectExecution(pathToFileURL(canonical),''),false);}finally{rmSync(folder,{recursive:true,force:true});}});

for(const service of ['control.mjs','agent.mjs'])test(service+' executes startup through the installed current symlink',()=>{const folder=mkdtempSync(join(parent,'startup-'));try{const link=join(folder,'current');symlinkSync(root,link,'dir');for(const flags of [[],['--preserve-symlinks-main']]){const result=spawnSync(process.execPath,[...flags,join(link,'server',service)],{env:{...process.env,VPS_MANAGER_CONFIG:join(folder,'missing-config.json')},encoding:'utf8',timeout:10000});assert.equal(result.error,undefined);assert.notEqual(result.status,0,'Service must attempt startup, not silently exit successfully.');assert.match(result.stderr,/ENOENT/);assert.match(result.stderr,/missing-config\.json/);}}finally{rmSync(folder,{recursive:true,force:true});}});

test('importing control and agent modules never starts their services',()=>{const folder=mkdtempSync(join(parent,'import-'));try{const source=`await import(${JSON.stringify(pathToFileURL(resolve(root,'server/control.mjs')).href)}); await import(${JSON.stringify(pathToFileURL(resolve(root,'server/agent.mjs')).href)}); console.log('import-only');`;const result=spawnSync(process.execPath,['--input-type=module','-e',source],{env:{...process.env,VPS_MANAGER_CONFIG:join(folder,'missing-config.json')},encoding:'utf8',timeout:10000});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/import-only/);assert.ok(!result.stderr.includes('ENOENT'));}finally{rmSync(folder,{recursive:true,force:true});}});
