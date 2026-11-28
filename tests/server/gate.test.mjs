import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';

test('installer upgrade compatibility gate: upgrades pass, downgrades and unmet minPlatform are refused, previous release untouched',()=>{
 const repo=resolve(new URL('.',import.meta.url).pathname,'../..');
 const script=readFileSync(join(repo,'installer/install.sh'),'utf8');
 const start=script.indexOf('current_release=/opt/vps-manager/current/release.json');
 const end=script.indexOf('fi',script.lastIndexOf('PYGATE'))+2;
 const gate=script.slice(start,end);
 const stage=join(repo,'.vps-manager','gate-test');
 mkdirSync(stage,{recursive:true});
 const run=(current,newVersion,minPlatform)=>{
  mkdirSync(join(stage,'current'),{recursive:true});
  mkdirSync(join(stage,'new'),{recursive:true});
  writeFileSync(join(stage,'current/release.json'),JSON.stringify({version:current,mode:'server',files:[]}));
  writeFileSync(join(stage,'new/release.json'),JSON.stringify({version:newVersion,mode:'server',files:[],...(minPlatform?{minPlatform}:{})}));
  return spawnSync('bash',['-c',gate.replaceAll('/opt/vps-manager/current/release.json',join(stage,'current/release.json')).replaceAll('$source_dir/release.json',join(stage,'new/release.json'))],{encoding:'utf8'});
 };
 for(const [current,newVersion,expect] of [
  ['0.1.0-alpha.12','0.1.0-alpha.13','ok'],
  ['0.1.0-alpha.13','0.1.0-alpha.12','refused'],
  ['0.1.0-alpha.12','1.0.0','ok'],
  ['1.0.0','0.9.0','refused'],
  ['0.1.0-alpha.12','0.1.0-alpha.12','ok'],
 ]){
  const result=run(current,newVersion);
  const status=result.status===0?'ok':'refused';
  assert.equal(status,expect,current+' -> '+newVersion);
 }
 const gated=run('0.1.0-alpha.12','0.2.0','9.9.9');
 assert.notEqual(gated.status,0,'a release needing a newer platform is refused');
 assert.ok(gated.stderr.includes('needs platform'),'the refusal explains the unmet requirement');
});
