#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {openStore} from './store.mjs';
import {ipOrigin} from './control.mjs';
if(process.getuid?.()!==0){console.error('Run this local recovery command as root.');process.exit(1);}
const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));
if(process.argv[2]!=='claim'){console.error('Usage: vps-manager claim');process.exit(1);}
const account=readFileSync('/etc/passwd','utf8').split('\n').map(line=>line.split(':')).find(parts=>parts[0]==='vpsmanager');
if(!account)throw new Error('The service account is missing. Run the installer first.');
process.setgroups([Number(account[3])]);process.setgid(Number(account[3]));process.setuid(Number(account[2]));
const store=openStore(config.dataDirectory);
try{if(store.owner()){process.stdout.write(`Server already configured. Sign in at ${ipOrigin(config.serverIP)}/\n`);}else{const raw=store.issueClaim();process.stdout.write(`\nOpen this private link within 15 minutes:\n${ipOrigin(config.serverIP)}/#${raw}\n\nThe link is shown once. Creating a new claim replaces the previous one.\n`);}}catch(error){console.error(error.message);process.exitCode=1;}finally{store.close();}
