import {cp,mkdir,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
import {loadEnv} from './env.mjs';await loadEnv();
const out=path.join(root,'dist');
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});await cp(path.join(root,'src'),out,{recursive:true});
let url=process.env.VITE_SUPABASE_URL||'https://dftxdcbjdbapxehgemlj.supabase.co',key=process.env.VITE_SUPABASE_PUBLISHABLE_KEY||process.env.VITE_SUPABASE_ANON_KEY||'';
const production=/^(1|true|yes)$/i.test(String(process.env.PRODUCTION_MODE||''));
function isSafeClientKey(value){if(value.startsWith('sb_publishable_'))return true;try{return JSON.parse(Buffer.from(value.split('.')[1],'base64url')).role==='anon'}catch{return false}}
if(key&&!isSafeClientKey(key))throw Error('Only a Supabase publishable key or anon key is allowed in browser configuration.');
await writeFile(path.join(out,'supabase-config.js'),'export const config = '+JSON.stringify({url,key,production})+';\n');
console.log('Built dist/; only browser-safe configuration included.');
