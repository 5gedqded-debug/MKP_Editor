import base64, hashlib
from playwright.sync_api import sync_playwright
W='file:///home/claude/mkp-editor/app/src/main/assets/www/index.html'; U='/mnt/user-data/uploads/'
STUB = """
window.__stash=[]; window.__writes=[]; window.__saveAs=[];
window.Android={
  openFiles(){ setTimeout(()=>{ for(const f of window.__files){ NativeIO.fileBegin(f.name,f.uri); for(const c of f.chunks) NativeIO.fileChunk(c); NativeIO.fileEnd(); } NativeIO.allDone(); },50); },
  stashReset(){ window.__stash=[]; }, stashChunk(b){ const s=atob(b); const u=new Uint8Array(s.length); for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i); window.__stash.push(u); },
  writeStash(uri){ let n=0; window.__stash.forEach(p=>n+=p.length); const all=new Uint8Array(n); let o=0; window.__stash.forEach(p=>{all.set(p,o);o+=p.length}); window.__writes.push({uri,n,all}); return 'OK'; },
  saveAs(name){ const w={name}; window.__saveAs.push(w); setTimeout(()=>{ window.Android.writeStash('content://new/'+name); NativeIO.saveAsDone(true,'','content://new/'+name); },30); }
};"""
def chunks(path):
    d=open(path,'rb').read(); return [base64.b64encode(d[i:i+255000]).decode() for i in range(0,len(d),255000)]
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_context(viewport={'width':390,'height':800}).new_page()
    errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.add_init_script(STUB); pg.goto(W)
    pg.evaluate("f=>window.__files=f",[{'name':'script.mkh','uri':'content://x/mkh','chunks':chunks(U+'script.mkh')},{'name':'script.mkp','uri':'content://x/mkp','chunks':chunks(U+'script.mkp')}])
    pg.click('[data-tab=project]'); pg.click('#openBtn'); pg.wait_for_selector('#feed .row',timeout=30000)
    print('native open:',pg.inner_text('#projInfo'))
    pg.click('[data-tab=project]'); pg.click('#saveBtn'); pg.wait_for_selector('#modal .primary'); print('confirm:',pg.inner_text('#modal h3')); pg.click('#modal .primary')
    pg.wait_for_function("window.__writes.length==2",timeout=30000)
    res=pg.evaluate("window.__writes.map(w=>({uri:w.uri,n:w.n,b:btoa(String.fromCharCode.apply(null,w.all.subarray(0,3000)))}))")
    print([(r['uri'],r['n']) for r in res])
    # full compare via hash computed in page
    hs=pg.evaluate("Promise.all(window.__writes.map(async w=>{const h=await crypto.subtle.digest('SHA-256',w.all);return Array.from(new Uint8Array(h)).map(x=>x.toString(16).padStart(2,'0')).join('')}))")
    for h,f in zip(hs,['script.mkh','script.mkp']): print(f,'identical to original:',h==hashlib.sha256(open(U+f,'rb').read()).hexdigest())
    # Save-as path
    pg.click('#saveAsBtn'); pg.wait_for_function("window.__writes.length==4",timeout=30000); print('save-as uris:',pg.evaluate("window.__writes.slice(2).map(w=>w.uri)"))
    print('errors:',errs); b.close()
