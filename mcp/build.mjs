import { build } from 'esbuild';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('.',import.meta.url));
const result=await build({absWorkingDir:root,entryPoints:['server.mjs'],outfile:'build/server.cjs',
  platform:'node',format:'cjs',target:'node22',bundle:true,metafile:true,legalComments:'eof'});
const notices=[];
const packages=new Set();
for(const input of Object.keys(result.metafile.inputs)){
  const match=/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/.exec(input);
  if(match)packages.add(match[1]);
}
for(const directory of [...packages].sort()){
  const dir=path.join(root,directory);
  const pkg=JSON.parse(await readFile(path.join(dir,'package.json'),'utf8'));
  const files=(await readdir(dir)).filter(n=>/^(licen[cs]e|copying|notice)(\b|[.-])/i.test(n));
  if(!files.length)throw new Error('Missing license for '+pkg.name);
  for(const file of files)notices.push(pkg.name+' '+pkg.version+' — '+file+'\n'+await readFile(path.join(dir,file),'utf8'));
}
await writeFile(path.join(root,'build/THIRD-PARTY-LICENSES.txt'),notices.join('\n\n'));
