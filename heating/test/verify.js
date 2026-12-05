// Functional test of heating/index.html with controlled data, checked against an independent calculation.
// Run: node heating/test/verify.js   (needs Playwright with Chromium; all network calls are mocked)
const {chromium}=require('playwright');
const FILE='file://'+require('path').resolve(__dirname,'../index.html');
const NOW=Date.parse('2026-12-05T10:20:00+01:00');           // Sat 10:20 Amsterdam
const T0=Date.parse('2026-12-03T23:00:00Z');                 // Fri 00:00 local
const H=3600e3;
let fails=0, passes=0; const ecCalls=[];
const ok=(c,msg,extra='')=>{if(c){passes++;console.log('  ok  ',msg)}else{fails++;console.log('  FAIL',msg,extra)}};

// ---- mock data ----
const localHour=t=>Number(new Date(t).toLocaleString('en-GB',{timeZone:'Europe/Amsterdam',hour:'2-digit',hour12:false}))%24;
const elec=[...Array(72)].map((_,i)=>{const t=T0+i*H,h=localHour(t);
  let p=0.30; if(h>=17&&h<21)p=0.55; else if(h>=7&&h<9)p=0.42; else if(h>=2&&h<5)p=0.18; else if(h>=12&&h<15)p=0.24;
  return {readingDate:new Date(t).toISOString().replace('.000',''),price:+(p+0.003*((i*7)%5)).toFixed(4)}});
const gas=[...Array(72)].map((_,i)=>{const t=T0+i*H;return {readingDate:new Date(t).toISOString().replace('.000',''),price:t<Date.parse('2026-12-05T05:00:00Z')?0.98:1.05}});
const temp=t=>2+4*Math.sin((localHour(t)-9)/24*2*Math.PI);
function meteo(n){const time=[...Array(96)].map((_,i)=>Math.floor((T0+i*H)/1000));
  const one={hourly:{time,temperature_2m:time.map(s=>temp(s*1000)),wind_speed_100m:time.map((s,i)=>5+(i%11)),shortwave_radiation:time.map(s=>{const h=localHour(s*1000);return h>9&&h<16?200:0})}};
  return JSON.stringify([...Array(n)].map(()=>one))}

async function page(b,{ls={},ez='ok',om='ok',em=null,flat=false,ec='ok'}={}){
  const ctx=await b.newContext({timezoneId:'Europe/Amsterdam',locale:'en-GB',viewport:{width:1280,height:1000}});
  const p=await ctx.newPage();
  const errs=[];p.on('pageerror',e=>errs.push(e.message));
  await p.clock.setFixedTime(NOW);
  await p.addInitScript(s=>localStorage.setItem('whentoheat.v1',s),JSON.stringify(ls));
  await p.route('**/fonts.g*/**',r=>r.abort());
  const json=(r,body,status=200)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body});
  await p.route('**/api.energyzero.nl/**',r=>{
    if(ez==='fail')return json(r,'{}',500);
    const u=new URL(r.request().url()),gasReq=u.searchParams.get('usageType')==='2';
    let P=gasReq?gas:elec; if(flat&&!gasReq)P=P.map(x=>({...x,price:0.30}));
    const f=Date.parse(u.searchParams.get('fromDate')),t=Date.parse(u.searchParams.get('tillDate'));
    json(r,JSON.stringify({Prices:P.filter(x=>{const d=Date.parse(x.readingDate);return d>=f&&d<=t})}))});
  await p.route('**/raw.githubusercontent.com/mcpechka/energystuff/prices/**',r=>{
    if(ec==='fail')return json(r,'404: Not Found',404);
    ecCalls.push(decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop().replace('.json','')));
    // cache file: hourly averages in EUR/MWh (the script averages 15-min data; mean of quarters below = pe*1000-150)
    json(r,JSON.stringify({bzn:'x',unit:'EUR/MWh',updated:new Date(NOW-3600e3).toISOString(),hours:elec.map(x=>[Date.parse(x.readingDate)/1000,x.price*1000-150])}))});
  await p.route('**/api.open-meteo.com/**',r=>om==='fail'?json(r,'{"error":true}',429):json(r,meteo(new URL(r.request().url()).searchParams.get('latitude').split(',').length)));
  await p.route('**/api.electricitymaps.com/**',r=>{
    if(!em)return r.abort();
    if(em==='bad')return json(r,'{"error":"Invalid auth-token"}',401);
    const u=r.request().url();
    if(u.includes('latest')&&u.includes('carbon'))return json(r,JSON.stringify({zone:'NL',carbonIntensity:321,datetime:new Date(NOW).toISOString()}));
    if(u.includes('power-breakdown'))return json(r,JSON.stringify({renewablePercentage:41.6}));
    if(u.includes('forecast'))return em==='noforecast'?json(r,'{}',403):json(r,JSON.stringify({forecast:[...Array(24)].map((_,i)=>({datetime:new Date(Math.floor(NOW/H)*H+i*H).toISOString(),carbonIntensity:300+i}))}));
  });
  await p.goto(FILE);
  await p.waitForFunction(()=>!/Loading/.test(document.querySelector('#vword').textContent)&&document.querySelector('#status').children.length>=3,null,{timeout:10000}).catch(()=>{});
  await p.waitForTimeout(300);
  const d=await p.evaluate(()=>({
    word:document.querySelector('#vword').textContent, why:document.querySelector('#vwhy').textContent,
    fPrice:document.querySelector('#fPrice').innerText, fGas:document.querySelector('#fGas').innerText, fGreen:document.querySelector('#fGreen').innerText, fGreenL:document.querySelector('#fGreenL').innerText,
    status:document.querySelector('#status').innerText,
    wins:[...document.querySelectorAll('#wins tr')].map(tr=>[...tr.cells].map(c=>c.innerText.trim())),
    apTitle:document.querySelector('#apTitle').textContent, apWhy:document.querySelector('#apWhy').textContent,
    ap:[...document.querySelectorAll('#apRows tr')].map(tr=>[...tr.cells].map(c=>c.innerText.trim())),
    strip:[...document.querySelectorAll('#pstrip div')].map(d=>d.className),
    thGreen:document.querySelector('#thGreen').textContent,
    svgKids:document.querySelector('#chart').children.length,
    sw:document.documentElement.scrollWidth}));
  return {p,ctx,d,errs};
}

// ---- independent expectations ----
const h0=Math.floor(NOW/H)*H;
const ps=elec.map(x=>({t:Date.parse(x.readingDate),pe:x.price})).filter(x=>x.t>=h0);
const fmt=t=>new Date(t).toLocaleTimeString('nl-NL',{timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit'});
const dayOf=t=>new Date(t).toLocaleDateString('en-GB',{timeZone:'Europe/Amsterdam'});
const wd=t=>new Date(t).toLocaleDateString('en-GB',{timeZone:'Europe/Amsterdam',weekday:'short'});
const when=t=>(dayOf(t)!==dayOf(NOW)?wd(t)+' ':'')+fmt(t);
const APPS=[['Dishwasher',3,0.9],['Washing machine',2,0.7],['Tumble dryer',2,1.2],['EV charging',4,20]];
// same rules as the page, written independently: hands-on appliances only run 07:00-23:00 local; earliest slot within max(5 cents, 10%) of the cheapest
function bestRun(pr,h,k,night,quiet=true){
  const cost=i=>pr.slice(i,i+h).reduce((s,x)=>s+x,0)*k/h;
  const okAt=i=>!quiet||night||[...Array(h)].every((_,j)=>{const hh=localHour(ps[i+j].t);return hh>=7&&hh<23});
  let bi=-1;for(let i=0;i+h<=pr.length;i++)if(okAt(i)&&(bi<0||cost(i)<cost(bi)-1e-9))bi=i;
  const now=cost(0),best0=cost(bi),tol=Math.max(.05,.1*best0);bi=[...Array(bi+1).keys()].find(i=>okAt(i)&&cost(i)<=best0+tol);
  return {bi,best:cost(bi),now};
}
const NIGHT_OK=new Set(['EV charging']);
const expApps=APPS.map(([n,h,k])=>{const {bi,best,now}=bestRun(ps.map(r=>r.pe),h,k,NIGHT_OK.has(n));
  return {n,start:bi===0?'Now':when(ps[bi].t),ready:when(ps[bi].t+h*H),best:'€'+best.toFixed(2),now:'€'+now.toFixed(2),save:now-best>=.005?'€'+(now-best).toFixed(2):'–'}});
const sorted=ps.map(r=>r.pe).sort((a,b)=>a-b),q=f=>sorted[Math.floor(f*(sorted.length-1))],mean=sorted.reduce((s,x)=>s+x,0)/sorted.length;
const expLvl=ps.map(r=>r.pe>=q(.75)&&r.pe>mean*1.05?'peak':r.pe<=q(.25)&&r.pe<mean*.95?'low':'mid');
const cop=T=>Math.max(1.6,Math.min(5.5,0.42*308/(35-T)));
function expAdvice(sys){
  const rows=ps.map(r=>{const T=temp(r.t),c=sys==='el'||sys==='gas'?1:cop(T),e=r.pe/c,g=(r.t<Date.parse('2026-12-05T05:00:00Z')?0.98:1.05)/(9.77*0.9);
    const src=sys==='hyb'&&g<e?'g':'e';return {cost:src==='g'?g:e,src,e,g}});
  const c=rows.map(r=>r.cost),lo=Math.min(...c),hi=Math.max(...c);
  const s=rows.map(r=>(r.cost-lo)/(hi-lo)),ss=[...s].sort((a,b)=>a-b),qq=f=>ss[Math.floor(f*(ss.length-1))];
  return rows.map((r,i)=>({...r,adv:s[i]<=qq(1/3)?'heat':s[i]>=qq(2/3)&&qq(2/3)>qq(1/3)?'hold':'norm'}));
}
const WORD={heat:'Heat now',norm:'Normal heating',hold:'Hold off'};

(async()=>{
const b=await chromium.launch();

console.log('\n[1] Heat pump, all sources OK');
let {p,ctx,d,errs}=await page(b,{ls:{sys:'hp'}});
ok(!errs.length,'no script errors',errs);
ok(d.status.split('\n').every(l=>l.startsWith('✓')),'all data sources loaded',d.status);
let ea=expAdvice('hp');
ok(d.word===WORD[ea[0].adv],`verdict = ${WORD[ea[0].adv]}`,d.word);
ok(d.fPrice.startsWith('€'+ps[0].pe.toFixed(2)),'electricity now shown',d.fPrice);
ok(d.fGas.startsWith('€1.05')&&d.fGas.includes('€'+(1.05/8.793).toFixed(3)),'gas now + per kWh heat',d.fGas);
const advSeq=d.wins.map(r=>r[1].split('\n')[0]);
const expBlocks=[];ea.forEach(r=>{const tag={heat:'Heat',norm:'Normal',hold:'Hold off'}[r.adv];if(expBlocks[expBlocks.length-1]!==tag)expBlocks.push(tag)});
ok(JSON.stringify(advSeq)===JSON.stringify(expBlocks),'window table advice sequence matches',[advSeq,expBlocks]);
ok(d.svgKids>50,'chart drawn');
ok(d.sw<=1280,'no horizontal overflow');
console.log('    verdict:',d.word,'|',d.why);

console.log('\n[2] Appliances vs brute force');
expApps.forEach((e,i)=>{const r=d.ap[i]||[];ok(r[0]?.startsWith(e.n)&&r[1]===e.start&&r[2]===e.ready&&r[3]===e.best&&r[4]===e.now&&r[5]===e.save,`${e.n}: start ${e.start}, ready ${e.ready}, ${e.best} vs ${e.now}, save ${e.save}`,r)});
ok(JSON.stringify(d.strip)===JSON.stringify(expLvl),'peak/cheap strip matches quartiles',[d.strip.join(','),expLvl.join(',')]);
const firstPeak=ps.findIndex((_,i)=>expLvl[i]==='peak');
ok(d.apTitle.includes('avoid '+fmt(ps[firstPeak].t)),`title avoids from ${fmt(ps[firstPeak].t)}`,d.apTitle);
console.log('    ',d.apTitle,'|',d.apWhy);
await ctx.close();

console.log('\n[3] Hybrid heat pump');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hyb'}}));
ea=expAdvice('hyb');
ok(!errs.length,'no script errors',errs);
ok(d.word===WORD[ea[0].adv],`verdict = ${WORD[ea[0].adv]}`,d.word);
ok(d.why.includes('Run on '+(ea[0].src==='g'?'gas':'heat pump')),`runs on ${ea[0].src==='g'?'gas':'heat pump'} now`,d.why);
const gasHours=ea.filter(r=>r.src==='g').length;
const tableGas=d.wins.filter(r=>r[1].includes('on gas')).length;
ok((gasHours>0)===(tableGas>0),`gas chosen in ${gasHours} hours, table shows ${tableGas} gas blocks`);
ea.forEach(r=>{if((r.src==='g')!==(r.g<r.e))fails++});
await ctx.close();

console.log('\n[4] Electric heaters and gas boiler');
({p,ctx,d,errs}=await page(b,{ls:{sys:'el'}}));
ea=expAdvice('el');ok(d.word===WORD[ea[0].adv]&&!errs.length,`electric: verdict ${WORD[ea[0].adv]}`,d.word);await ctx.close();
({p,ctx,d,errs}=await page(b,{ls:{sys:'gas'}}));
ok(d.word==='Heat as usual'&&d.wins[0][1].match(/Cheap power|Normal|Pricey power/)&&!errs.length,'gas: heat as usual, table labelled by power price',[d.word,d.wins[0]]);
await ctx.close();

console.log('\n[5] Fixed contract prices');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp',pe:'0,27',pg:'1.40'}}));
ok(d.fPrice.includes('€0.27')&&d.fPrice.includes('your price'),'comma decimal accepted for electricity',d.fPrice);
ok(d.fGas.includes('€1.40')&&d.fGas.includes('€'+(1.40/8.793).toFixed(3)),'fixed gas used',d.fGas);
ok(d.apTitle==='Appliances: any time'&&d.ap.every(r=>r[1]==='Any time'),'appliances: any time',d.apTitle);
ok(d.status.includes('using your fixed price'),'status notes fixed price');
await ctx.close();

console.log('\n[6] Flat dynamic prices');
({p,ctx,d,errs}=await page(b,{ls:{sys:'el'},flat:true}));
ok(d.word==='Normal heating','flat → normal heating',d.word);
ok(d.apTitle==='Appliances: no real peaks','flat → no real peaks',d.apTitle);
await ctx.close();

console.log('\n[7] Price API down');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'},ez:'fail'}));
ok(!errs.length,'no script errors',errs);
ok(d.status.includes('✗ Electricity prices')&&d.status.includes('HTTP 500'),'status shows price failure',d.status);
ok(d.apWhy.includes('Waiting'),'appliances wait for prices');
ok(d.fPrice.startsWith('–'),'price shows dash');
await ctx.close();

console.log('\n[8] Weather API down');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'},om:'fail'}));
ok(!errs.length&&d.status.includes('✗ Wind'),'weather failure reported, page still works',d.status);
ok(['Heat now','Normal heating','Hold off'].includes(d.word),'still gives advice from prices',d.word);
await ctx.close();

console.log('\n[9] Everything down');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'},ez:'fail',om:'fail'}));
ok(!errs.length&&d.word==='No data','no data state',d.word);
await ctx.close();

console.log('\n[10] Electricity Maps key');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp',key:'test'},em:'ok'}));
ok(d.fGreenL==='Grid CO₂ now'&&d.fGreen.startsWith('321 g')&&d.fGreen.includes('42% renewable'),'live CO₂ shown',d.fGreen);
ok(d.thGreen==='CO₂ g/kWh'&&d.status.includes('live and forecast'),'forecast used for column',d.status);
ea=expAdvice('hp');ok(d.word===WORD[ea[0].adv],'advice unchanged by CO₂ data (cost only)',d.word);
await ctx.close();
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp',key:'test'},em:'noforecast'}));
ok(d.status.includes('forecast not in your plan'),'free plan without forecast handled',d.status);await ctx.close();
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp',key:'bad'},em:'bad'}));
ok(!errs.length&&d.status.includes('✗ Electricity Maps')&&d.status.includes('401'),'bad key reported',d.status);await ctx.close();

console.log('\n[11] Interaction: switching heating type and typing a price');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'}}));
await p.click('#sysHyb');ok(await p.getAttribute('#sysHyb','aria-pressed')==='true','hybrid button toggles');
await p.fill('#pe','0.20');const t1=await p.textContent('#fPrice');ok(t1.includes('€0.20'),'typing a price updates instantly',t1);
await p.fill('#pe','');const t2=await p.textContent('#fPrice');ok(t2.includes('€'+ps[0].pe.toFixed(2)),'clearing returns to live price',t2);
ok(JSON.parse(await p.evaluate(()=>localStorage.getItem('whentoheat.v1'))).sys==='hyb','choice saved for next visit');
{await p.locator('#chart').scrollIntoViewIfNeeded();const bb=await p.locator('#chart').boundingBox();await p.mouse.move(bb.x+bb.width*0.4,bb.y+20);await p.mouse.move(bb.x+bb.width*0.5,bb.y+20);}const tip=await p.textContent('#tip');ok(/€/.test(tip),'hover tooltip shows hour details',tip);
await ctx.close();

console.log('\n[12] Phone width');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hyb'}}));await p.setViewportSize({width:375,height:800});await p.waitForTimeout(300);
ok(await p.evaluate(()=>document.documentElement.scrollWidth)<=375,'no sideways scroll at 375px');
const clip=await p.evaluate(()=>[...document.querySelectorAll('.scroll')].map(s=>s.scrollWidth-s.clientWidth));ok(clip.every(x=>x<=1),'tables fit without scrolling',clip);
await ctx.close();

console.log('\n[13] Germany via Energy-Charts (15-min data, fees + VAT)');
({p,ctx,d,errs}=await page(b,{ls:{cc:'DE',sys:'hp'}}));
ok(!errs.length,'no script errors',errs);
ok(ecCalls.includes('DE-LU'),'requests DE-LU bidding zone',ecCalls);
const deP=r=>(r.pe-0.15+0.15)*1.19; // hourly mean of quarters = pe-0.15 €/kWh, + default fee 0.15, ×1.19 VAT
ok(d.fPrice.startsWith('€'+deP(ps[0]).toFixed(2)),`all-in price = (market + 0.15) × 1.19 = €${deP(ps[0]).toFixed(2)}`,d.fPrice);
ok(d.status.includes('Day-ahead prices (Energy-Charts, DE-LU)')&&d.status.includes('no live source here'),'status names source and asks for gas price',d.status);
ok(d.fGas.startsWith('–')&&d.fGas.includes('enter your price'),'gas asks for your price',d.fGas);
const h1=await p.textContent('#h1');ok(h1==='When to heat · Germany','title shows Germany',h1);
ok(await p.isVisible('#fee')&&(await p.textContent('#vatT')).includes('19'),'fee field and 19% VAT shown');
const deApps=APPS.map(([n,h,k])=>{const {bi,best}=bestRun(ps.map(deP),h,k,NIGHT_OK.has(n));return [bi===0?'Now':when(ps[bi].t),'€'+best.toFixed(2)]});
d.ap.forEach((r,i)=>ok(r[1]===deApps[i][0]&&r[3]===deApps[i][1],`${r[0].split('\n')[0]}: ${deApps[i][0]}, ${deApps[i][1]}`,r));
await p.fill('#fee','0.20');const fp=await p.textContent('#fPrice');ok(fp.startsWith('€'+((ps[0].pe-0.15+0.20)*1.19).toFixed(2)),'changing fees updates price',fp);
await p.click('#sysHyb');let why=await p.textContent('#vwhy');ok(why.includes('Enter your gas price'),'hybrid without gas price asks for it',why);
await p.fill('#pg','0.11');why=await p.textContent('#vwhy');const fg=await p.textContent('#fGas');
ok(fg.includes('per kWh')&&fg.includes('€'+(0.11/0.9).toFixed(3)),'gas per kWh → heat cost /0.9',fg);
ok(/Run on (gas|heat pump)/.test(why),'hybrid compares once gas price given',why);
await ctx.close();

console.log('\n[14] Switching country in the menu');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'}}));
await p.selectOption('#cc','FR');await p.waitForTimeout(800);
ok(ecCalls.includes('FR')&&(await p.textContent('#h1')).includes('France'),'France loads FR prices');
ok((await p.textContent('#status')).includes('Energy-Charts, FR'),'status updated');
await p.selectOption('#cc','NL');await p.waitForTimeout(800);
ok(!(await p.isVisible('#fee'))&&(await p.textContent('#status')).includes('Gas prices (EnergyZero) · loaded'),'back to NL: EnergyZero gas, fee hidden');
ok(!errs.length,'no script errors',errs);
await ctx.close();

console.log('\n[15] Energy-Charts down');
({p,ctx,d,errs}=await page(b,{ls:{cc:'AT'},ec:'fail'}));
ok(!errs.length&&d.status.includes('✗ Day-ahead prices')&&d.status.includes('404'),'failure reported',d.status);await ctx.close();

console.log('\n[16] Picking and adding appliances');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp'}}));
const chips=await p.$$eval('#apPick .chip',c=>c.length);ok(chips>=15,`${chips} appliances to choose from`);
await p.click('#apPick [data-id="dw"]');await p.click('#apPick [data-id="sa"]');
let names=await p.$$eval('#apRows tr td:first-child b',x=>x.map(e=>e.textContent));
ok(!names.includes('Dishwasher')&&names.includes('Sauna'),'toggle off dishwasher, on sauna',names);
const saExp=(()=>{const {bi,best}=bestRun(ps.map(r=>r.pe),2,10,false);return ['€'+best.toFixed(2),bi===0?'Now':when(ps[bi].t)]})();
let saRow=await p.$$eval('#apRows tr',x=>x.map(r=>[...r.cells].map(c=>c.innerText.trim())).find(r=>r[0].startsWith('Sauna')));
ok(saRow[3]===saExp[0]&&saRow[1]===saExp[1],`sauna 10 kWh/2 h: ${saExp[1]}, ${saExp[0]}`,saRow);
await p.fill('#anN','Pool <b>heater</b>');await p.fill('#anH','3');await p.fill('#anK','4,5');await p.click('#apAdd button');
names=await p.$$eval('#apRows tr td:first-child b',x=>x.map(e=>e.textContent));
ok(names.includes('Pool <b>heater</b>'),'custom appliance added, name shown as text (not HTML)',names);
await p.click('#apAdd button');ok((await p.textContent('#anErr')).includes('Give a name'),'empty form shows a hint');
await p.fill('#anN','Too long');await p.fill('#anH','40');await p.fill('#anK','1');await p.click('#apAdd button');ok((await p.textContent('#anErr')).includes('1 to 12'),'over 12 hours refused');
const saved=JSON.parse(await p.evaluate(()=>localStorage.getItem('whentoheat.v1')));
ok(saved.custom.length===1&&saved.custom[0].kwh===4.5&&!saved.apps.includes('dw')&&saved.apps.includes('sa'),'choices and own appliance saved',saved);
await p.click('#apPick .del');names=await p.$$eval('#apRows tr td:first-child b',x=>x.map(e=>e.textContent));
ok(!names.some(n=>n.startsWith('Pool')),'custom appliance removed');
for(const id of ['wm','td','ev','sa'])await p.click(`#apPick [data-id="${id}"]`);
ok((await p.textContent('#apRows')).includes('Pick appliances'),'empty selection prompt');
ok(!errs.length,'no script errors',errs);
await ctx.close();

console.log('\n[17] Daytime rule and "now is fine"');
({p,ctx,d,errs}=await page(b,{ls:{sys:'hp',apps:['dw','wm','ev','eb']}}));
const rowsOf=async()=>p.$$eval('#apRows tr',x=>x.map(r=>[...r.cells].map(c=>c.innerText.trim())));
let R=await rowsOf();
const startHour=s=>s==='Now'?localHour(NOW):Number(s.slice(-5,-3));
const dwR=R.find(r=>r[0].startsWith('Dishwasher')),wmR=R.find(r=>r[0].startsWith('Washing')),evR=R.find(r=>r[0].startsWith('EV')),ebR=R.find(r=>r[0].startsWith('E-bike'));
ok(startHour(dwR[1])>=7&&startHour(dwR[1])+3<=23,'dishwasher starts and ends in daytime',dwR);
ok(startHour(wmR[1])>=7&&startHour(wmR[1])+2<=23,'washing machine in daytime',wmR);
ok(dwR[0].includes('daytime')&&evR[0].includes('any time'),'rows say daytime / any time');
const evExp=bestRun(ps.map(r=>r.pe),4,20,true);ok(evR[1]===(evExp.bi===0?'Now':when(ps[evExp.bi].t)),'EV may still use the night',evR);
const ebExp=bestRun(ps.map(r=>r.pe),3,0.5,true);ok(ebR[1]===(ebExp.bi===0?'Now':when(ps[ebExp.bi].t)),`e-bike (tiny saving rule): ${ebR[1]}`,ebR);
await p.uncheck('#quiet');R=await rowsOf();
const dwFree=bestRun(ps.map(r=>r.pe),3,0.9,false,false);
ok(R.find(r=>r[0].startsWith('Dishwasher'))[1]===(dwFree.bi===0?'Now':when(ps[dwFree.bi].t)),'turning daytime off allows night again');
ok(JSON.parse(await p.evaluate(()=>localStorage.getItem('whentoheat.v1'))).quiet===false,'setting remembered');
await p.check('#quiet');
await p.fill('#anN','Night thing');await p.fill('#anH','2');await p.fill('#anK','2');await p.check('#anNight');await p.click('#apAdd button');
R=await rowsOf();ok(R.find(r=>r[0].startsWith('Night thing'))[0].includes('any time'),'own appliance can be marked for night');
ok(!errs.length,'no script errors',errs);
await ctx.close();

console.log('\n[18] AI appliance look-up (real SDK, mocked Anthropic API)');
{
  let sdkJs=null;
  try{const esb=require(require.resolve('esbuild',{paths:[process.cwd(),__dirname]}));sdkJs=esb.buildSync({stdin:{contents:"export {default} from '@anthropic-ai/sdk';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',write:false}).outputFiles[0].text}
  catch(e){console.log('  skip  needs @anthropic-ai/sdk and esbuild installed (npm i @anthropic-ai/sdk esbuild)')}
  if(sdkJs){
    const answer={name:'Bosch dishwasher eco',programme:'Eco 50 °C',hours:3.8,kwh_per_run:0.84,peak_kw:2.4,night_ok:true,delay_start:true,runs_per_week:4,annual_kwh:180,
      summary:'Heats water early in the run <img src=x onerror="window.__xss=1">, then circulates.',confidence:'high',
      sources:[{title:'EPREL',url:'https://eprel.ec.europa.eu/x'},{title:'bad',url:'javascript:alert(1)'}]};
    const msg=(stop,content)=>({id:'msg_1',type:'message',role:'assistant',model:'claude-opus-5-5',stop_reason:stop,stop_details:null,content,usage:{input_tokens:10,output_tokens:10}});
    async function run(mode){
      const ctx=await b.newContext({timezoneId:'Europe/Amsterdam',viewport:{width:1280,height:1000}});const p=await ctx.newPage();
      const errs=[];p.on('pageerror',e=>errs.push(e.message));
      await p.clock.setFixedTime(NOW);
      await p.addInitScript(k=>localStorage.setItem('whentoheat.v1',JSON.stringify({akey:k})),mode==='nokey'?'':'sk-ant-test');
      await p.route('**/fonts.g*/**',r=>r.abort());
      for(const h of ['api.energyzero.nl','api.open-meteo.com'])await p.route(`**/${h}/**`,r=>r.fulfill({status:500,headers:{'access-control-allow-origin':'*'},body:'{}'}));
      await p.route('**/cdn.jsdelivr.net/npm/@anthropic-ai/sdk@*/+esm',r=>r.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:sdkJs}));
      const reqs=[];let n=0;
      await p.route('**/api.anthropic.com/**',r=>{
        const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST, OPTIONS'};
        if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
        const body=JSON.parse(r.request().postData()),hd=r.request().headers();reqs.push({body,hd});n++;
        const J=(st,o)=>r.fulfill({status:st,contentType:'application/json',headers:{...cors,'request-id':'req_1'},body:JSON.stringify(o)});
        if(mode==='badkey')return J(401,{type:'error',error:{type:'authentication_error',message:'invalid x-api-key'}});
        if(mode==='refusal')return J(200,msg('refusal',[]));
        if(mode==='nocite'&&body.output_config.format)return J(400,{type:'error',error:{type:'invalid_request_error',message:'Citations are not supported with output_config.format'}});
        if(n===1&&mode==='ok')return J(200,msg('pause_turn',[{type:'server_tool_use',id:'srvtoolu_1',name:'web_search',input:{query:'x'}}]));
        return J(200,msg('end_turn',[{type:'text',text:(mode==='nocite'?'Here you go:\n':'')+JSON.stringify(answer)}]));
      });
      await p.goto(FILE);await p.waitForTimeout(500);
      await p.fill('#luQ','Bosch SMS6ZCI42E');await p.click('#luBtn');
      await p.waitForFunction(()=>!document.querySelector('#luBtn').disabled,null,{timeout:15000});
      return {p,ctx,errs,reqs,msg:await p.textContent('#luMsg'),card:await p.$eval('#luOut',x=>x.innerHTML)};
    }
    let R=await run('ok');
    const q=R.reqs[0];
    ok(!R.errs.length,'no script errors',R.errs);
    ok((q.hd['x-api-key']==='sk-ant-test'||q.hd.authorization==='Bearer sk-ant-test')&&q.hd['anthropic-dangerous-direct-browser-access']==='true','sends key and browser-access header',q.hd);
    ok(q.body.model==='claude-opus-5-5'&&q.body.tools[0].type==='web_search_20260318'&&q.body.tools[0].max_uses===5,'Opus 5.5 with web search (max 5)');
    ok(q.body.output_config.format.type==='json_schema'&&q.body.output_config.format.schema.additionalProperties===false,'asks for structured JSON');
    ok(q.body.fallbacks==='default'&&/server-side-fallback-2026-07-01/.test(q.hd['anthropic-beta']||''),'refusal fallback enabled');
    ok(R.reqs.length===2&&R.reqs[1].body.messages.length===2&&R.reqs[1].body.messages[1].role==='assistant','pause_turn continued with the paused turn',R.reqs.length);
    ok(R.card.includes('Bosch dishwasher eco')&&R.card.includes('0.84 kWh')&&R.card.includes('3.8 h'),'result card shows figures');
    ok(!R.card.includes('<img')&&!R.card.includes('javascript:')&&R.card.includes('eprel.ec.europa.eu'),'answer text escaped, unsafe link dropped');
    ok(!(await R.p.evaluate(()=>window.__xss)),'no script injection');
    await R.p.click('#luAdd');
    const saved=JSON.parse(await R.p.evaluate(()=>localStorage.getItem('whentoheat.v1')));
    const c=saved.custom[saved.custom.length-1];
    ok(c&&c.n==='Bosch dishwasher eco'&&c.h===4&&c.kwh===0.84&&c.night===true&&saved.apps.includes(c.id),'added as own appliance (3.8 h → 4 h, night OK)',c);
    ok((await R.p.textContent('#apPick')).includes('Bosch dishwasher eco'),'appears in the appliance list');
    await R.ctx.close();
    R=await run('nocite');
    ok(R.reqs.length===2&&!R.reqs[1].body.output_config.format&&/Reply with only a JSON object/.test(R.reqs[1].body.messages[0].content)&&R.card.includes('Bosch dishwasher eco'),'falls back to JSON in text if structured output is refused',R.msg);await R.ctx.close();
    R=await run('badkey');ok(/key was not accepted/.test(R.msg),'bad key explained',R.msg);await R.ctx.close();
    R=await run('refusal');ok(/declined/.test(R.msg),'refusal explained',R.msg);await R.ctx.close();
    R=await run('nokey');ok(/API key in the settings/.test(R.msg)&&R.reqs.length===0,'no key: asks for one, sends nothing',R.msg);await R.ctx.close();
  }
}

console.log('\n[19] Look-up with other AI services (mocked APIs)');
{
  const ans={name:'Infrared sauna 2p',programme:'45 min session',hours:1.2,kwh_per_run:2.1,peak_kw:1.8,night_ok:false,delay_start:false,runs_per_week:2,annual_kwh:null,summary:'Draws full power while heating.',confidence:'medium',sources:[]};
  const txt='```json\n'+JSON.stringify(ans)+'\n```';
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST, OPTIONS'};
  const replies={
    openai:{host:'api.openai.com',ok:{status:'completed',output:[{type:'web_search_call',id:'ws_1',status:'completed'},{type:'message',role:'assistant',content:[{type:'output_text',text:txt,annotations:[{type:'url_citation',url:'https://example.com/sauna',title:'Sauna specs'}]}]}]}},
    gemini:{host:'generativelanguage.googleapis.com',ok:{candidates:[{finishReason:'STOP',content:{parts:[{text:txt}]},groundingMetadata:{groundingChunks:[{web:{uri:'https://example.com/g',title:'example.com'}}]}}]}},
    openrouter:{host:'openrouter.ai',ok:{choices:[{finish_reason:'stop',message:{role:'assistant',content:txt,annotations:[{type:'url_citation',url_citation:{url:'https://example.com/or',title:'OR source'}}]}}]}}};
  async function run(ai,mode,models){
    const ctx=await b.newContext({timezoneId:'Europe/Amsterdam',viewport:{width:1280,height:1000}});const p=await ctx.newPage();
    const errs=[];p.on('pageerror',e=>errs.push(e.message));
    await p.clock.setFixedTime(NOW);
    await p.addInitScript(([ai,m])=>localStorage.setItem('whentoheat.v1',JSON.stringify({ai,keys:{[ai]:'k-'+ai},models:m||{}})),[ai,models]);
    await p.route('**/fonts.g*/**',r=>r.abort());
    for(const h of ['api.energyzero.nl','api.open-meteo.com'])await p.route(`**/${h}/**`,r=>r.fulfill({status:500,headers:{'access-control-allow-origin':'*'},body:'{}'}));
    const reqs=[];
    await p.route(`**/${replies[ai].host}/**`,r=>{
      if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
      reqs.push({url:r.request().url(),hd:r.request().headers(),body:JSON.parse(r.request().postData())});
      const J=(st,o)=>r.fulfill({status:st,contentType:'application/json',headers:cors,body:JSON.stringify(o)});
      if(mode==='badkey')return J(ai==='gemini'?400:401,{error:{code:400,message:ai==='gemini'?'API key not valid. Please pass a valid API key.':'Incorrect API key provided'}});
      if(mode==='nomodel')return J(404,{error:{message:'model not found'}});
      return J(200,replies[ai].ok);
    });
    await p.goto(FILE);await p.waitForTimeout(400);
    await p.fill('#luQ','infrared sauna');await p.click('#luBtn');
    await p.waitForFunction(()=>!document.querySelector('#luBtn').disabled,null,{timeout:15000});
    const R={p,ctx,errs,reqs,msg:await p.textContent('#luMsg'),card:await p.$eval('#luOut',x=>x.innerHTML)};
    return R;
  }
  for(const ai of ['openai','gemini','openrouter']){
    let R=await run(ai,'ok');const q=R.reqs[0];
    ok(!R.errs.length&&R.reqs.length===1,`${ai}: one request, no errors`,R.errs);
    ok(R.card.includes('Infrared sauna 2p')&&R.card.includes('2.10 kWh')&&R.card.includes('better not'),`${ai}: result card from fenced JSON`,R.msg);
    ok(R.card.includes('https://example.com/'),`${ai}: web sources shown`);
    if(ai==='openai')ok(q.hd.authorization==='Bearer k-openai'&&q.body.model==='gpt-5'&&q.body.tools[0].type==='web_search'&&/Appliance: infrared sauna/.test(q.body.input),'openai: Responses API with web search and key');
    if(ai==='gemini')ok(/models\/gemini-2\.5-flash:generateContent\?key=k-gemini/.test(q.url)&&'google_search' in q.body.tools[0]&&q.body.systemInstruction,'gemini: generateContent with Google Search grounding');
    if(ai==='openrouter')ok(q.hd.authorization==='Bearer k-openrouter'&&q.body.plugins[0].id==='web'&&q.body.messages[0].role==='system','openrouter: chat completions with web plugin');
    await R.p.click('#luAdd');
    const sv=JSON.parse(await R.p.evaluate(()=>localStorage.getItem('whentoheat.v1')));const c=sv.custom.at(-1);
    ok(c&&c.h===2&&c.kwh===2.1&&c.night===false,`${ai}: added (1.2 h → 2 h, daytime only)`,c);
    await R.ctx.close();
    R=await run(ai,'badkey');ok(/API key was not accepted/.test(R.msg),`${ai}: bad key explained`,R.msg);await R.ctx.close();
  }
  let R=await run('openrouter','nomodel',{openrouter:'mistralai/foo'});
  ok(R.reqs[0].body.model==='mistralai/foo'&&/Model “mistralai\/foo” was not found/.test(R.msg),'custom model used; unknown model explained',R.msg);
  // switching service keeps each key separately; old single-key setting is kept for Claude
  await R.p.selectOption('#aiP','claude');
  ok(await R.p.inputValue('#akey')===''&&(await R.p.getAttribute('#akey','placeholder')).startsWith('sk-ant'),'switching service shows that service\'s key');
  await R.p.fill('#akey','sk-ant-x');await R.p.selectOption('#aiP','openrouter');
  ok(await R.p.inputValue('#akey')==='k-openrouter'&&await R.p.inputValue('#aiM')==='mistralai/foo','keys and models kept per service');
  await R.ctx.close();
  const ctx=await b.newContext();const p=await ctx.newPage();
  await p.addInitScript(()=>localStorage.setItem('whentoheat.v1',JSON.stringify({akey:'sk-ant-old'})));
  await p.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
  await p.goto(FILE);
  ok(await p.inputValue('#akey')==='sk-ant-old'&&await p.inputValue('#aiP')==='claude','key saved by the previous version still works');
  await ctx.close();
}

await b.close();
console.log(`\n${passes} passed, ${fails} failed`);
})();
