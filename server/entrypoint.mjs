import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/** Resolve both paths: Node resolves module URLs through release symlinks. */
export function isDirectExecution(moduleURL,entry=process.argv[1]){
 if(!entry)return false;
 try{return realpathSync(fileURLToPath(moduleURL))===realpathSync(entry);}catch{return false;}
}
