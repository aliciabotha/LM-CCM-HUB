import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function loadEnv(){
 try{const raw=await readFile(path.join(root,'.env'),'utf8');
  for(let line of raw.split(/\r?\n/)){
   const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
   if(!m)continue;
   const v=m[2].trim().replace(/^["']|["']$/g,'');
   if(!(m[1] in process.env))process.env[m[1]]=v;
  }
 }catch{}
}
