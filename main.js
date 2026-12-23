const {Plugin,PluginSettingTab,Setting,Notice,Platform,requestUrl}=require('obsidian')
const id='git-config-sync'
const safe=p=>/^plugins\/(?:dataview|obsidian-linter|table-editor-obsidian)\/data\.json$/.test(p)||/^(?:(?:app|appearance|core-plugins|community-plugins|graph|hotkeys|webviewer|types)\.json|themes\/[^/]+\/(?:manifest\.json|theme\.css)|snippets\/[^/]+\.css|plugins\/[\w-]+\/(?:manifest\.json|styles\.css|main\.js))$/.test(p)&&!p.startsWith('plugins/'+id+'/')&&!/[\\:\x00-\x1f]/.test(p)&&p.split('/').every(s=>!s.startsWith('.')&&!/[. ]$/.test(s))
const clean=s=>s.replace(/\r\n/g,'\n').trimEnd()
const lines=s=>s.split('\0').filter(Boolean)
function runner(dir){
 const {execFile}=require('child_process')
 return (...args)=>new Promise((resolve,reject)=>execFile('git',['-C',dir,'-c','core.quotePath=false',...args],{windowsHide:true,timeout:90000,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_SSH_COMMAND:'ssh -o BatchMode=yes -o ConnectTimeout=15'}},(err,out,stderr)=>{
 if(err)reject(Error('Git '+args[0]+' 失败 '+stderr.replace(/https?:\/\/\S+/g,'[remote]').slice(0,160)))
 else resolve(out.trimEnd())
 }))
}
async function native(dir,git=runner(dir)){
 if(await git('rev-parse','--show-prefix')||await git('branch','--show-current')!=='main')throw Error('需要独立的 main 配置仓库')
 if(await git('diff','--cached','--name-only')||await git('ls-files','-u'))throw Error('请先处理暂存区或冲突')
 await git('fetch','--quiet','origin','main')
 const remote='refs/remotes/origin/main'
 const ahead=lines(await git('diff','--name-only','-z',remote+'...HEAD'))
 if(ahead.some(p=>!safe(p)))throw Error('本地有额外提交，请先手动确认推送范围')
 const pending=async()=>lines(await git('ls-files','-z','--modified','--others','--exclude-standard')).filter(safe)
 const changed=lines(await git('diff','--name-only','-z','HEAD...'+remote))
 const local=await pending()
 const overlap=changed.filter(p=>local.includes(p))
 if(overlap.length){
 const fs=require('fs'),path=require('path')
 const backup=path.join(dir,'.git','config-backups',String(Date.now()))
 for(const p of overlap){
 const f=path.join(dir,p),target=path.join(backup,p)
 if(fs.existsSync(f)&&fs.lstatSync(f).isFile()){
 fs.mkdirSync(path.dirname(target),{recursive:true})
 fs.copyFileSync(f,target)
 }
 }
 throw Error('两端都已修改，已备份到 '+backup+'，请手动合并 '+overlap.join(', '))
 }
 if(changed.length){
 if(changed.some(p=>!safe(p)))throw Error('远端含非同步范围文件，请手动检查')
 await git('merge','--ff-only',remote)
 }
 const files=await pending()
 if(files.length){
 const fs=require('fs'),path=require('path')
 for(const p of files){
 let f=dir
 for(const part of p.split('/')){
 f=path.join(f,part)
 if(fs.existsSync(f)&&fs.lstatSync(f).isSymbolicLink())throw Error('跳过符号链接 '+p)
 }
 if(fs.existsSync(f))check(p,fs.readFileSync(f,'utf8'))
 }
 await git('add','--',...files)
 if(await git('diff','--cached','--name-only','--',...files))await git('commit','--only','-m','config: sync settings','--',...files)
 }
 if(await git('rev-parse','HEAD')!==await git('rev-parse',remote))await git('push','origin','HEAD:main')
 return changed.length
}
function check(p,s){
 if(s.length>5000000||s.includes('\0'))throw Error('文件过大或格式异常 '+p)
 if(p.endsWith('.json')){
 JSON.parse(s)
 if(/"(?:[^"]*(?:password|secret|token|api[-_]?key|authorization))"\s*:\s*"[^"]+"/i.test(s))throw Error('疑似敏感信息 '+p)
 }
}
function decision(base,l,r,restore){
 if(l===r)return 'same'
 if(restore&&r!=null)return 'get'
 if(base===undefined&&l!=null&&r!=null)return 'conflict'
 if(l===(base??null))return 'get'
 if(r===(base??null))return 'put'
 return 'conflict'
}
async function blob(s){
 const bytes=new TextEncoder().encode(s)
 const input=new TextEncoder().encode('blob '+bytes.length+'\0'+s)
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',input)),b=>b.toString(16).padStart(2,'0')).join('')
}
function decode(s){
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Uint8Array.from(atob(s),x=>x.charCodeAt(0)))
}
async function parents(a,p){
 let d=''
 for(const part of p.split('/').slice(0,-1)){
 d=d?d+'/'+part:part
 if(!await a.exists(d))await a.mkdir(d)
 }
}
async function apiSync(ctx,api,restore=false){
 const {a,dir,base,save}=ctx
 const head=await api('/commits/main')
 const tree=await api('/git/trees/'+head.commit.tree.sha+'?recursive=1')
 if(tree.truncated)throw Error('远端文件清单不完整')
 const remote=new Map(tree.tree.filter(x=>x.type==='blob'&&x.mode==='100644'&&safe(x.path)).map(x=>[x.path,x.sha]))
 const paths=new Set([...remote.keys(),...Object.keys(base).filter(safe)])
 async function walk(d){
 const {folders,files}=await a.list(d)
 for(const f of files)if(safe(f.slice(dir.length+1)))paths.add(f.slice(dir.length+1))
 for(const f of folders)if(/^(themes|plugins|snippets)(\/[^/.][^/]*)?$/.test(f.slice(dir.length+1)))await walk(f)
 }
 await walk(dir)
 const updates=[],downloads=[],next={},conflicts=[]
 for(const p of paths){
 const file=dir+'/'+p
 const text=await a.exists(file)?await a.read(file):null
 const l=text===null?null:await blob(text),r=remote.get(p)??null
 let action=decision(base[p],l,r,restore)
 if(restore&&!r){if(p in base)next[p]=base[p];continue}
 if(action==='conflict'&&base[p]===undefined){
 const s=decode((await api('/git/blobs/'+r)).content)
 if(clean(s)===clean(text))action='get'
 }
 if(action==='conflict'){conflicts.push(p);continue}
 if(action==='put'){
 if(text!==null)check(p,text)
 updates.push({path:p,mode:'100644',type:'blob',...(text===null?{sha:null}:{content:text})})
 }
 if(action==='get'){
 const s=r===null?null:decode((await api('/git/blobs/'+r)).content)
 if(s!==null){check(p,s);if(await blob(s)!==r)throw Error('下载校验失败 '+p)}
 downloads.push({file,p,s,text})
 }
 next[p]=action==='put'?l:r
 }
 if(conflicts.length)throw Error('配置冲突 '+conflicts.join(', ')+'。请手动合并或从远端恢复')
 if(updates.length){
 const t=await api('/git/trees',{base_tree:head.commit.tree.sha,tree:updates})
 const c=await api('/git/commits',{message:'config: sync settings',tree:t.sha,parents:[head.sha]})
 await api('/git/refs/heads/main',{sha:c.sha,force:false},'PATCH')
 }
 const backup=dir+'/plugins/'+id+'/backups/'+Date.now()+'/'
 for(const {file,p,s,text} of downloads){
 if((await a.exists(file)?await a.read(file):null)!==text)throw Error('同步期间发生修改 '+p)
 if(text!==null){await parents(a,backup+p);await a.write(backup+p,text)}
 if(s===null)await a.remove(file)
 else{await parents(a,file);await a.write(file,s)}
 }
 save(next)
 return downloads.length
}

class Sync extends Plugin{
 async onload(){
 this.a=this.app.vault.adapter
 this.dir=this.app.vault.configDir
 this.desktop=Platform.isDesktopApp&&this.a.getBasePath&&await this.a.exists(this.dir+'/.git')
 this.settings={repo:'',interval:5,delay:30,...this.app.loadLocalStorage(id)}
 this.status=this.addStatusBarItem()
 this.addSettingTab(new Tab(this.app,this))
 this.addCommand({id:'sync-now',name:'立即同步配置',callback:()=>this.sync(true)})
 this.registerDomEvent(document,'visibilitychange',()=>{if(!document.hidden)this.sync()})
 this.registerDomEvent(window,'online',()=>this.sync())
 this.app.workspace.onLayoutReady(()=>{
 if(this.stopped)return
 this.sync()
 this.registerInterval(window.setInterval(()=>this.tick().catch(e=>this.show(e.message)),10000))
 })
 }
 onunload(){this.stopped=true}
 show(s){this.message=s;this.status.setText('配置 · '+s.slice(0,35));this.status.title=s}
 async tick(){
 if(document.hidden||this.busy)return
 const now=Date.now()
 if(now-this.lastAttempt>=this.settings.interval*60000)return this.sync()
 const stamps=[]
 const scan=async d=>{
 const res=await this.a.list(d)
 for(const p of res.files)if(safe(p.slice(this.dir.length+1))){
 const stat=await this.a.stat(p)
 stamps.push(p+':'+stat?.mtime+':'+stat?.size)
 }
 for(const f of res.folders)if(/^(themes|plugins|snippets)(\/[^/.][^/]*)?$/.test(f.slice(this.dir.length+1)))await scan(f)
 }
 await scan(this.dir)
 const sig=stamps.sort().join('|')
 if(this.sig&&this.sig!==sig)this.dirty=now
 this.sig=sig
 if(this.dirty&&now-this.dirty>=this.settings.delay*1000)this.sync()
 }
 async sync(manual=false,restore=false){
 if(this.busy||this.stopped)return
 this.busy=true;this.dirty=0;this.lastAttempt=Date.now()
 this.show('同步中…')
 try{
 let n
 if(this.desktop)n=await native(require('path').join(this.a.getBasePath(),this.dir))
 else{
 const {repo}=this.settings
 const token=this.app.secretStorage?.getSecret(id)
 if(!/^[\w-]+\/[\w.-]+$/.test(repo)||!token)throw Error('请在插件设置中配置 GitHub 仓库和令牌')
 const key=id+':'+repo
 const api=async(path,body,method)=>{
 const res=await requestUrl({url:'https://api.github.com/repos/'+repo+path,method:method||(body?'POST':'GET'),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},contentType:'application/json',body:body?JSON.stringify(body):undefined,throw:false})
 if(res.status>=300)throw Error('GitHub HTTP '+res.status+' '+path.split('/')[1])
 return res.json
 }
 n=await apiSync({a:this.a,dir:this.dir,base:this.app.loadLocalStorage(key)||{},save:data=>this.app.saveLocalStorage(key,data)},api,restore)
 }
 this.show('已同步 '+new Date().toLocaleTimeString())
 this.error=''
 if(manual||n)new Notice(n?'已拉取 '+n+' 项配置，建议重新加载 Obsidian':this.message)
 }catch(e){
 this.show(e.message)
 if(manual||this.error!==e.message)new Notice('配置同步暂停 · '+e.message,10000)
 this.error=e.message
 }finally{this.busy=false}
 }
}
class Tab extends PluginSettingTab{
 constructor(app,plugin){super(app,plugin);this.plugin=plugin}
 display(){
 const c=this.containerEl,p=this.plugin,s=p.settings
 const save=()=>p.app.saveLocalStorage(id,s)
 c.empty()
 c.createEl('p',{text:(p.desktop?'本机 Git · origin/main':'GitHub API · main')+' ｜ '+(p.message||'等待启动')})
 if(!p.desktop){
 new Setting(c).setName('私有仓库').addText(t=>t.setPlaceholder('owner/repo').setValue(s.repo).onChange(v=>{s.repo=v.trim();save()}))
 new Setting(c).setName('GitHub 令牌').setDesc('仅授予该仓库 Contents 读写权限。保存到 Obsidian 密钥存储。').addText(t=>{t.inputEl.type='password';t.inputEl.onchange=()=>{if(t.getValue()){p.app.secretStorage.setSecret(id,t.getValue().trim());t.setValue('');new Notice('令牌已保存')}}})
 new Setting(c).setName('从远端恢复').setDesc('连续点击两次确认。先在插件 backups 目录备份同名文件，再应用远端版本。').addButton(b=>b.setButtonText('恢复').onClick(()=>{if(Date.now()<this.until){this.until=0;p.sync(true,true);b.setButtonText('恢复')}else{this.until=Date.now()+6000;b.setButtonText('6 秒内再点确认')}}))
 }
 for(const [key,label] of [['interval','同步间隔（分钟）'],['delay','修改后等待（秒）']])new Setting(c).setName(label).addText(t=>t.setValue(String(s[key])).onChange(v=>{if(/^[1-9]\d{0,3}$/.test(v)){s[key]=Number(v);save()}}))
 new Setting(c).setName('仅同步受支持的配置、主题、CSS 和插件文件').setDesc('跳过工作区、缓存和未列入白名单的插件私有数据。请仅使用可信仓库，插件代码会在重启后生效。').addButton(b=>b.setButtonText('立即同步').onClick(async()=>{await p.sync(true);this.display()}))
 }
}
module.exports=Sync

