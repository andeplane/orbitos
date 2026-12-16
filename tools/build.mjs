import {build} from 'esbuild'
import {readFileSync,writeFileSync} from 'node:fs'
await build({entryPoints:['src/main.tsx'],bundle:true,format:'esm',outfile:'web/app.mjs',minify:true,target:'es2022',plugins:[
  {name:'web-assets',setup(ctx){
    ctx.onResolve({filter:/^\.\.\/web\//},({path})=>({external:true,path:path.replace('../web/','./')}))
  }}
]})
await build({entryPoints:['src/style.css'],bundle:true,minify:true,external:['*.svg'],outfile:'web/style.css'})
writeFileSync('web/LICENSE.react',['react','react-dom','scheduler'].map(name=>name+'\n'+readFileSync('node_modules/'+name+'/LICENSE','utf8')).join('\n'))
const packages=Object.keys(JSON.parse(readFileSync('package-lock.json','utf8')).packages)
const notices=[]
for(const pkg of packages){
  if(!pkg||pkg.includes('esbuild')||pkg.includes('typescript')||pkg.includes('playwright')||pkg.includes('@types/'))continue
  for(const name of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE-MIT']){
    try{notices.push(pkg+'\n'+readFileSync(pkg+'/'+name,'utf8'));break}catch{}
  }
}
writeFileSync('web/LICENSE.dependencies',notices.join('\n\n'))
