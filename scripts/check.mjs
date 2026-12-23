import {readdir,readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import path from 'node:path';const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
for(const f of await readdir(path.join(root,'src')))if(f.endsWith('.js'))execFileSync(process.execPath,['--check',path.join(root,'src',f)],{stdio:'inherit'});
const links=await readFile(path.join(root,'src','link-health-data.js'),'utf8');if(!links.includes('Fictional sample'))throw Error('Unexpected link seed');
console.log('Syntax and data fixture checks passed.');
