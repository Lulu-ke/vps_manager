#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {openStore} from './store.mjs';
import {ipOrigin} from './control.mjs';
if(process.getuid?.()!==0){console.error('Run this local recovery command as root.');process.exit(1);}
const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));
if(process.argv[2]!=='claim'){console.error('Usage: vps-manager claim');process.exit(1);}
const store=openStore(config.dataDirectory);
try{if(store.owner()){process.stdout.write(`Server already configured. Sign in at ${ipOrigin(config.serverIP)}/\n`);}else{const raw=store.issueClaim();process.stdout.write(`\nOpen this private link within 15 minutes:\n${ipOrigin(config.serverIP)}/#${raw}\n\nThe link is shown once. Creating a new claim replaces the previous one.\n`);}}catch(error){console.error(error.message);process.exitCode=1;}finally{store.close();}
