import http from 'node:http';import {readFile,stat} from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');import {loadEnv} from './env.mjs';await loadEnv();
const serve=path.join(root,process.argv.includes('--dist')?'dist':'src');
const port=Number(process.env.PORT||5173);const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
let url=process.env.VITE_SUPABASE_URL||'https://dftxdcbjdbapxehgemlj.supabase.co',key=process.env.VITE_SUPABASE_PUBLISHABLE_KEY||process.env.VITE_SUPABASE_ANON_KEY||'';
function isSafeClientKey(value){if(value.startsWith('sb_publishable_'))return true;try{return JSON.parse(Buffer.from(value.split('.')[1],'base64url')).role==='anon'}catch{return false}}
if(key&&!isSafeClientKey(key))throw Error('Only a Supabase publishable key or anon key is allowed.');
http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost');if(u.pathname==='/supabase-config.js'&&!process.argv.includes('--dist')){res.writeHead(200,{'Content-Type':mime['.js'],'Cache-Control':'no-store'});return res.end('export const config = '+JSON.stringify({url,key})+';')}
 let file=path.resolve(serve,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));if(!file.startsWith(serve+path.sep))throw Error('Invalid path');if(!(await stat(file)).isFile())throw Error('Not a file');res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(await readFile(file));}catch{res.writeHead(404);res.end('Not found')}}).listen(port,'0.0.0.0',()=>console.log('CCM Hub listening on '+port));
