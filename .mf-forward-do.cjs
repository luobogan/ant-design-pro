const { chromium } = require('playwright');
const waitFor=async(fn,t=50,ms=1200)=>{for(let i=0;i<t;i++){try{const r=await fn();if(r)return r;}catch{}await new Promise(r=>setTimeout(r,ms));}return null;};
(async()=>{
  const b=await chromium.launch({headless:true,executablePath:'C:/Users/Administrator/AppData/Local/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'});
  const ctx=await b.newContext({viewport:{width:1700,height:1100}});const p=await ctx.newPage();
  const calls=[];p.on('response',async r=>{if(r.url().includes('/api/blade-workflow/')&&r.request().method()==='POST'){let x='';try{x=(await r.text()).slice(0,160);}catch{}calls.push(r.url().split('/api/blade-workflow/')[1].slice(0,50)+' '+r.status()+' '+x.slice(0,100));}});
  await p.goto('http://127.0.0.1:8000/user/login',{waitUntil:'domcontentloaded',timeout:60000});
  await waitFor(async()=>await p.locator('input#account').elementHandle({timeout:1000}));
  for(const [id,v] of [['input#tenantId','000000'],['input#account','yty'],['input#password','ant.design']]){let d=false;for(let i=0;i<10&&!d;i++){try{await p.fill(id,v,{timeout:3000});d=true;}catch{await p.waitForTimeout(800);}}}
  await p.locator('button').filter({hasText:'登'}).first().click();
  await waitFor(async()=>(await p.evaluate(()=>location.pathname))!=='/user/login');
  await p.goto('http://127.0.0.1:8000/workflow/create/start?defId=107&mode=instance&instanceId=4387&nodeKey=Task_DeptLeader',{waitUntil:'domcontentloaded',timeout:60000});
  await p.waitForTimeout(12000);
  // 更多菜单
  const more=p.locator('button').filter({has:p.locator('.anticon-ellipsis')}).first();
  console.log('MORE=',await more.count());
  if(await more.count()){await more.click({force:true});await p.waitForTimeout(2500);}
  console.log('MENU=',JSON.stringify(await p.evaluate(()=>[...document.querySelectorAll('.ant-dropdown-menu-item')].filter(e=>e.offsetParent).map(e=>e.innerText.trim()))));
  console.log('ALL_DROPDOWN=',JSON.stringify(await p.evaluate(()=>[...document.querySelectorAll('[class*=dropdown]')].filter(e=>e.offsetParent).map(e=>e.className.toString().slice(0,40)).slice(0,8))));
  console.log('BODY_END=',(await p.evaluate(()=>document.body.innerText)).replace(/\s+/g,' ').slice(-250));
  const fwd=p.locator('.ant-dropdown-menu-item').filter({hasText:'转发'}).first();
  console.log('FORWARD_ITEM=',await fwd.count());
  if(await fwd.count()){
    await fwd.click({force:true});await p.waitForTimeout(1500);
    const txt=await p.evaluate(()=>document.body.innerText);
    console.log('MODAL_TXT=',txt.slice(-300));
    console.log('MODAL=',await p.locator('.ant-modal').count());
    // 选人：弹窗里找人员浏览按钮/输入框
    const modal=p.locator('.ant-modal').first();
    console.log('MODAL_BTNS=',JSON.stringify(await modal.evaluate(e=>[...e.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean))));
    const inp=modal.locator('input').first();
    if(await inp.count()){await inp.fill('熊凯恩');await p.waitForTimeout(1000);
      const cand=p.locator('.ant-select-item-option, [class*=person] tr').first();
      console.log('CAND=',await cand.count());
      if(await cand.count())await cand.click({force:true});
    }
    const ok=modal.locator('button').filter({hasText:'OK'}).first();
    console.log('OK=',await ok.count());
    if(await ok.count()){const before=calls.length;await ok.click({force:true});await p.waitForTimeout(4000);console.log('CALLS=',JSON.stringify(calls.slice(before)));}
  }
  await b.close();
})().catch(e=>{console.error('FATAL',e.message);process.exit(1)});
