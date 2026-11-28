import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const helper=fileURLToPath(new URL('../../installer/platform.sh',import.meta.url));
function supported(os,version){return spawnSync('bash',['-c','source "$1"; vps_manager_platform_supported "$2" "$3"','--',helper,os,version],{encoding:'utf8'});}
test('installer accepts Ubuntu 26.04 and its point releases while retaining earlier LTS/Debian profiles',()=>{for(const [os,version]of [['ubuntu','22.04'],['ubuntu','24.04'],['ubuntu','26.04'],['ubuntu','26.04.1'],['debian','12'],['debian','13']])assert.equal(supported(os,version).status,0,os+' '+version);});
test('installer continues to reject unreviewed releases, derivatives and malformed version identifiers',()=>{for(const [os,version]of [['ubuntu','20.04'],['ubuntu','25.10'],['ubuntu','26.10'],['ubuntu','27.04'],['debian','11'],['debian','14'],['linuxmint','26.04'],['ubuntu','26.04-anything'],['ubuntu','26.04; true'],['ubuntu','']])assert.notEqual(supported(os,version).status,0,os+' '+version);});
test('installer, platform helper and bootstrap retain valid shell syntax',()=>{for(const file of ['install.sh','platform.sh','bootstrap.sh']){const result=spawnSync('bash',['-n',fileURLToPath(new URL('../../installer/'+file,import.meta.url))],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);}});
test('nginx apps location keeps nginx variables escaped for the unquoted installer heredoc',async()=>{
 const {readFile}=await import('node:fs/promises');
 const script=await readFile(fileURLToPath(new URL('../../installer/install.sh',import.meta.url)),'utf8');
 const block=script.match(/location ~ \^\/apps\/[\s\S]*?\n \}/);
 assert.ok(block,'the /apps/ location block must exist');
 assert.match(block[0],/\\\$app_slug\/current\\\$app_path/,'nginx variables must reach the config escaped');
 assert.ok(!block[0].includes('/var/lib/vps-manager-apps/$app_slug'),'an unescaped $app_slug aborts the installer under set -u');
});
