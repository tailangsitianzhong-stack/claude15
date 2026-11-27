// ティラノの造形確認用: tools/rex-viewer.html を開き、側面・斜め・正面・頭・上から の画像を /tmp/rex_*.png に書き出す（先に python3 -m http.server 5199）
const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader']});const p=await b.newPage({viewport:{width:1000,height:640}});const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>m.type()==='error'&&errs.push(m.text()));
await p.goto('http://localhost:5199/tools/rex-viewer.html');await p.waitForTimeout(2500);
console.log(await p.evaluate(()=>({tris:window.__rex.mesh.geometry.index.count/3,verts:window.__rex.mesh.geometry.attributes.position.count,bones:window.__rex.skeleton.bones.length})));
const views={side:[13,4.2,0,0,3.2,0],three_q:[9,5.5,9,0,3.2,0],front:[0,4,13,0,3.2,0],head:[5,5.6,5,0,5.2,4],top:[0.1,15,0,0,3,0]};
for(const [n,v] of Object.entries(views)){await p.evaluate(v=>window.setCam(...v),v);await p.screenshot({path:`/tmp/rex_${n}.png`});}
console.log(errs);await b.close();})();
