const fs=require('fs'),path=require('path'),assert=require('assert/strict'),os=require('os')
const {native,apiSync,blob,safe}=new Function('require','const module={};'+fs.readFileSync(path.join(__dirname,'main.js'),'utf8')+'\nreturn {native,apiSync,blob,safe}')(x=>x==='obsidian'?{Plugin:class{},PluginSettingTab:class{}}:require(x))
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'config-test-'))
const git=(dir,...args)=>require('child_process').execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:'pipe'})
async function run(){
 for(const p of ['workspace.json','../app.json','plugins/a/data.json','plugins/git-config-sync/main.js','themes/../theme.css'])assert(!safe(p))
 git(tmp,'init','--bare','-b','main','origin')
 const a=tmp+'/a',b=tmp+'/b'
 function clone(name){git(tmp,'clone','origin',name);git(tmp+'/'+name,'config','user.name','test');git(tmp+'/'+name,'config','user.email','test@example.invalid')}
 clone('a');fs.writeFileSync(a+'/app.json','{}');git(a,'add','.');git(a,'commit','-m','init');git(a,'push','origin','main');clone('b')
 fs.writeFileSync(a+'/appearance.json','{"x":1}');fs.writeFileSync(a+'/workspace.json','{}')
 await native(a);await native(b);assert(!fs.existsSync(b+'/workspace.json'));assert.equal(fs.readFileSync(b+'/appearance.json','utf8'),'{"x":1}')
 fs.writeFileSync(b+'/app.json','{"y":2}');await native(b);await native(a)
 fs.writeFileSync(b+'/app.json','{"y":3}');await native(b);fs.writeFileSync(a+'/app.json','{"y":4}');await assert.rejects(native(a),/两端/);assert.equal(fs.readFileSync(a+'/app.json','utf8'),'{"y":4}')
 fs.writeFileSync(a+'/app.json','{"y":2}');await native(a)
 fs.writeFileSync(a+'/hotkeys.json','{}');fs.renameSync(tmp+'/origin',tmp+'/offline');await assert.rejects(native(a));fs.renameSync(tmp+'/offline',tmp+'/origin');await native(a);await native(b);assert(fs.existsSync(b+'/hotkeys.json'))
 console.log('desktop PASS')
 const data={},files={},remote={'app.json':'{}'}
 const ctx={a:{list:async()=>({files:Object.keys(files).filter(p=>!p.includes('backups')),folders:[]}),exists:async p=>p in files,read:async p=>files[p],write:async(p,s)=>files[p]=s,mkdir:async()=>{},remove:async p=>delete files[p]},dir:'.obsidian',base:{},save:n=>ctx.base=n}
 let update
 async function api(p,body,m){
 if(p==='/commits/main')return {sha:'h',commit:{tree:{sha:'t'}}}
 if(p.includes('?'))return {tree:await Promise.all(Object.keys(remote).map(async path=>{const sha=await blob(remote[path]);data[sha]=remote[path];return {path,sha,type:'blob',mode:'100644'}}))}
 if(p.startsWith('/git/blobs/'))return {content:Buffer.from(data[p.split('/').pop()]).toString('base64')}
 if(p==='/git/trees'){update=body.tree;return {sha:'t2'}}
 if(p==='/git/commits')return {sha:'c2'}
 assert.equal(m,'PATCH');assert.equal(body.force,false)
 for(const u of update)if(u.sha===null)delete remote[u.path];else remote[u.path]=u.content
 }
 const sync=restore=>apiSync(ctx,api,restore)
 const file='.obsidian/app.json'
 await sync();assert.equal(files[file],'{}')
 files[file]='{"字体":"中文"}';await sync();assert.equal(remote['app.json'],files[file])
 remote['app.json']='{"x":1}';files[file]='{"x":2}';await assert.rejects(sync(),/冲突/);await sync(true);assert.equal(files[file],'{"x":1}');assert(Object.values(files).includes('{"x":2}'))
 delete remote['app.json'];await sync();assert(!(file in files))
 console.log('mobile mock PASS')
}
run().catch(e=>{console.error(e);process.exitCode=1})
