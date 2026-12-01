import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile, utimes, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';



const base=new URL('../dist/jpeg-location-check/',import.meta.url);
const allowed=new Set(['index.html','style.css','main.mjs','exif.mjs']);
const content={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',mjs:'text/javascript; charset=utf-8'};
const server=createServer(async (req,res)=>{
  const suffix=req.url==='/jpeg-location-check/'?'index.html':req.url.match(/^\/jpeg-location-check\/([^/]+)$/)?.[1];
  if(!allowed.has(suffix)){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':content[suffix.split('.').at(-1)]}).end(await readFile(new URL(suffix,base)));
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const bin=process.env.EXIF_BROWSER_BIN||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';await access(bin);
const profile=await mkdtemp(join(tmpdir(),'exif-inspection-test-'));
const browser=spawn(bin,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking',
  '--disable-component-update','--disable-sync','--no-proxy-server','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket;
try {
  let port;
  for(let i=0;i<120&&!port;i++){
    if(browser.exitCode!==null)throw Error('Chromium exited');
    try{port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\s/)[0]);}catch{}
    if(!port)await wait(100);
  }
  assert.ok(port);
  const [page]=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');
  let seq=0;const pending=new Map(), exceptions=[], requests=[];
  socket.addEventListener('message',e=>{
    const m=JSON.parse(e.data);
    if(m.method==='Runtime.exceptionThrown')exceptions.push(m.params.exceptionDetails.text);
    if(m.method==='Network.requestWillBeSent')requests.push(m.params.request.url);
    if(pending.has(m.id)){
      const waiter=pending.get(m.id);pending.delete(m.id);clearTimeout(waiter.timer);
      m.error?waiter.reject(Error(JSON.stringify(m.error))):waiter.resolve(m.result);
    }
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},6000);
    pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
  });
  const evalJS=async expression=>{
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  const query=sel=>'document.querySelector('+JSON.stringify(sel)+')';
  const click=sel=>evalJS(query(sel)+'.click()');
  const text=sel=>evalJS(query(sel)+'.textContent');
  const value=sel=>evalJS(query(sel)+'.value');
  const bool=sel=>evalJS('Boolean('+query(sel)+')');
  const disabled=sel=>evalJS(query(sel)+'.disabled');
  const set=(sel,value)=>evalJS('(()=>{const a='+query(sel)+';a.value='+JSON.stringify(value)+';a.dispatchEvent(new Event("input",{bubbles:true}));a.dispatchEvent(new Event("change",{bubbles:true}));})()');
  async function barrier(predicate,label){
    for(let i=0;i<100;i++){if(await evalJS(predicate))return;await wait(35);}
    throw Error(label+' timed out. '+(await bool('#status')?await text('#status'):''));
  }
  async function locateFiles(files){
    const {root}=await send('DOM.getDocument');
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#jpeg-file'});
    await send('DOM.setFileInputFiles',{nodeId,files});
  }
  async function load(width,mobile=false,dark=false){
    await send('Emulation.setDeviceMetricsOverride',{width,height:830,deviceScaleFactor:1,mobile});
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
    await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/jpeg-location-check/'});
    await barrier('Boolean(document.querySelector("#jpeg-file")) && document.readyState==="complete"','page ready');
  }

  function addExif(jpeg,{gps=true,invalid=false,be=false}={}){
    const ifd0=8,gpsIFD=26,rational=80;
    const tiff=Buffer.alloc(gps?128:14);
    tiff.write(be?'MM':'II',0,'ascii');
    const w16=(n,off)=>be?tiff.writeUInt16BE(n,off):tiff.writeUInt16LE(n,off);
    const w32=(n,off)=>be?tiff.writeUInt32BE(n,off):tiff.writeUInt32LE(n,off);
    w16(42,2); w32(ifd0,4); w16(gps?1:0,ifd0);
    function entry(off,tag,type,count,value){
      w16(tag,off); w16(type,off+2); w32(count,off+4);
      if(typeof value==='string')tiff[off+8]=value.charCodeAt(0);else w32(value,off+8);
    }
    if(gps){
      entry(10,0x8825,4,1,gpsIFD);
      w16(4,gpsIFD);
      entry(28,1,2,2,'N'); entry(40,2,5,3,rational);
      entry(52,3,2,2,'W'); entry(64,4,5,3,rational+24);
      const nums=[12,20,44,45,40,40];
      for(let i=0;i<6;i++){w32(nums[i],rational+8*i); w32(invalid&&i===4?0:1,rational+8*i+4);}
    }
    const payload=Buffer.concat([Buffer.from('Exif\0\0','ascii'),tiff]);
    const frame=Buffer.alloc(4);frame[0]=0xff;frame[1]=0xe1;frame.writeUInt16BE(payload.length+2,2);
    return Buffer.concat([jpeg.subarray(0,2),frame,payload,jpeg.subarray(2)]);
  }
  await send('Runtime.enable');await send('Page.enable');await send('Network.enable');
  await load(320,true,false);
  const url=await evalJS('(()=>{const c=document.createElement("canvas");c.width=16;c.height=16;const ctx=c.getContext("2d");ctx.fillStyle="#453A62";ctx.fillRect(0,0,16,16);return c.toDataURL("image/jpeg");})()');
  const jpeg=Buffer.from(url.split(',')[1],'base64');
  const withGps=join(profile,'synthetic-gps.jpg'), be=join(profile,'synthetic-gps-be.jpg'), without=join(profile,'synthetic-no-gps.jpg');
  const bare=join(profile,'synthetic-none.jpg'), incomplete=join(profile,'synthetic-incomplete.jpg'), unsupported=join(profile,'synthetic-other.txt');
  await writeFile(withGps,addExif(jpeg));
  await writeFile(be,addExif(jpeg,{be:true}));
  await writeFile(without,addExif(jpeg,{gps:false}));
  await writeFile(bare,jpeg);
  await writeFile(incomplete,addExif(jpeg,{invalid:true}));
  await writeFile(unsupported,'not JPEG');
  for(const [width,mobile,dark] of [[320,true,false],[390,true,true],[1120,false,false]]){
    await load(width,mobile,dark);
    await locateFiles([width===390?be:withGps]);
    await barrier('document.querySelector("#gps-status").textContent.includes("あり") && !document.querySelector("#reveal").hidden','GPS inspection');
    const state=await text('#gps-status');
    assert.match(state,/あり|含まれて/);
    assert.equal(await text('#coordinates'),'','coordinates must not already be rendered');
    assert.ok(await evalJS('document.documentElement.scrollWidth<=innerWidth'));
    if(width===320&&process.env.EXIF_SHOT){
      const r=await send('Page.captureScreenshot',{format:'png'});
      await writeFile(process.env.EXIF_SHOT,Buffer.from(r.data,'base64'));
    }
    await click('#reveal');
    const coords=await text('#coordinates');
    assert.match(coords,/12\.3|12°/);
    assert.match(coords,/45\.6|45°/);
    await click('#reveal');
    assert.equal(await text('#coordinates'),'','closing removes real values from DOM');
    await locateFiles([incomplete]);
    await barrier('document.querySelector("#status").textContent.includes("不完全")','GPS incomplete');
    assert.equal(await text('#coordinates'),'');
    await locateFiles([without]);
    await barrier('document.querySelector("#gps-status").textContent.includes("なし")','Exif exists without GPS');
    assert.match(await text('#exif-status'),/あり/);
    await locateFiles([bare]);
    await barrier('document.querySelector("#exif-status").textContent.includes("なし")','Exif absent');
    await locateFiles([unsupported]);
    await barrier('document.querySelector("#status").textContent.includes("対象外")||document.querySelector("#exif-status").textContent.includes("対象外")','format outside scope');
    await click('#clear');
    assert.equal(await text('#coordinates'),'');
    assert.equal(await evalJS('localStorage.length+sessionStorage.length'),0);
    assert.equal(await evalJS('document.querySelectorAll("img,canvas").length'),0,'app does not show nor decode an image');
    console.log('Chromium '+width+'px: JPEG EXIF/GPS distinction, opt-in coordinates only / cleared on hide, no data retention');
  }

  await load(320,true,false);
  await evalJS('(()=>{const read=Blob.prototype.arrayBuffer;Blob.prototype.arrayBuffer=function(){return new Promise(resolve=>{window.finishSynthetic=()=>resolve(read.call(this));});};})()');
  await locateFiles([withGps]);
  await barrier('typeof window.finishSynthetic==="function" && document.querySelector("#status").textContent.startsWith("確認中")','read pending');
  await click('#clear');
  await evalJS('window.finishSynthetic()');
  await wait(100);
  assert.match(await text('#status'),/未選択/);
  assert.equal(await text('#coordinates'),'');
  assert.equal(await evalJS('document.querySelector("#reveal").hidden'),true);
  assert.equal(await evalJS('document.activeElement.id'),'jpeg-file');
  console.log('Chromium privacy: old GPS result never reappears after clearing a pending JPEG');

  assert.deepEqual(exceptions,[]);
  assert.deepEqual(requests.filter(u=>!u.startsWith('http://127.0.0.1:')&&!u.startsWith('data:')),[]);
} finally {
  socket?.close();
  if(browser.exitCode===null){browser.kill();await Promise.race([once(browser,'exit'),wait(3000)]);}
  server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:150}).catch(()=>{});
}
