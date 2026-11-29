(()=>{
const root=document.currentScript.dataset.root, key='qtez-cart-v6', money=n=>'$'+n.toFixed(2);
const products={
  '75t':{title:'Captain 75T DMA Card',price:90,image:'75t.webp',category:'dma-cards',shipping:'5–7 days',requiresShipping:true,expressPrice:40,upgrades:'firmware'},
  'basic':{title:'BE / RICO / FIVEM / VAC System Device Firmware',price:200,image:'basic.webp',category:'dma-firmwares'},
  'advanced':{title:'EAC / BE / RICO / VAC Firmware with Full IOMMU Bypass',price:250,image:'advanced.webp',category:'dma-firmwares'},
  'elite':{title:'VL / ACE / BE / RICO Firmware',price:350,image:'elite.webp',category:'dma-firmwares'},
  'flagship':{title:'FACEIT / BE / RICO / JAVELIN / FIVEM/ VAC',price:800,image:'flagship.webp',category:'dma-firmwares'},
  'dc500':{title:'DICHEN DC500 Fuser',price:380,image:'dc500.webp',category:'fuser',shipping:'3–5 days',requiresShipping:true,expressPrice:40,upgrades:'shipping'},
  'd60':{title:'DICHEN D60',price:330,image:'d60.webp',category:'fuser',shipping:'3–5 days',requiresShipping:true,expressPrice:40,upgrades:'shipping'},
  '6th-gen':{title:'DICHEN 6TH GEN FUSER (HDMI)',price:100,image:'6th-gen.webp',category:'fuser',shipping:'3–5 days',requiresShipping:true,expressPrice:40,upgrades:'shipping'},
  "ferrum":{"title": "Ferrum", "price": 200, "category": "aim-devices", "shipping": "3–5 days", "requiresShipping": true, "image": "ferrum.webp", "expressPrice": 40, "upgrades": "shipping"},
  "makcu":{"title": "MAKCU", "price": 35, "category": "aim-devices", "shipping": "3–5 days", "requiresShipping": true, "image": "makcu.webp", "expressPrice": 20, "upgrades": "shipping"},
  "hv":{"title": "QtezSanctuary HV Software", "price": 250, "category": "exclusive-solutions", "renewal": 180, "image": "hv.webp"},
  "smm":{"title": "QtezSanctuary SMM Software", "price": 758, "category": "exclusive-solutions", "renewal": 159, "setup": 599, "image": "smm.webp"}
};
let cart=[];
try{
  const saved=JSON.parse(localStorage.getItem(key)||'[]');
  if(Array.isArray(saved)) cart=saved.filter(x=>products[x.id]&&Number.isInteger(x.qty)&&x.qty>0&&x.qty<=10&&(!x.fw||products[x.fw]&&products[x.fw].category==='dma-firmwares'));
}catch{}
let express=false,fw='';
const unit=x=>(products[x.id].price-(products[x.id].setup||0))+(x.express&&products[x.id].shipping?(products[x.id].expressPrice??40):0)+(x.fw?products[x.fw].price:0), setupTotal=()=>cart.some(x=>products[x.id].setup)?599:0, total=()=>cart.reduce((a,x)=>a+unit(x)*x.qty,0)+setupTotal();
const header=document.querySelector('header'),trigger=document.createElement('button');
trigger.className='cart-trigger';trigger.setAttribute('aria-label','Shopping cart');header.append(trigger);
const overlay=document.createElement('div');overlay.className='cart-overlay';overlay.innerHTML='<div class="cart-shade"></div><aside class="cart-drawer" role="dialog" aria-modal="true" aria-label="Shopping cart"><div class="drawer-head"><h2>Shopping cart</h2><button data-close aria-label="Close cart">×</button></div><div class="drawer-items"></div><div class="drawer-summary"></div></aside>';document.body.append(overlay);
const open=()=>{overlay.classList.add('open');document.body.classList.add('cart-open');overlay.querySelector('[data-close]').focus()},close=()=>{overlay.classList.remove('open');document.body.classList.remove('cart-open');trigger.focus()};
trigger.onclick=open;overlay.querySelector('[data-close]').onclick=close;overlay.querySelector('.cart-shade').onclick=close;document.addEventListener('keydown',e=>{if(e.key==='Escape'&&overlay.classList.contains('open'))close()});
function shippingLine(x){
  const p=products[x.id];
  if(!p.shipping) return p.setup?`Digital product · ${money(p.price-p.setup)} per license first month + ${money(p.setup)} setup once per order`:p.renewal?`Digital product · First month ${money(p.price)}`:'Digital product';
  const expressPrice=p.expressPrice??40;
  const expressDays='1–3 days';
  return x.express?`Express shipping · ${expressDays} · +${money(expressPrice)}`:`Standard shipping · ${p.shipping} · Included`;
}
function items(){return cart.length?cart.map((x,i)=>{const p=products[x.id];return `<article class="cart-item"><img src="${root}assets/products/${p.image}" alt=""><div><a href="${root}products/${p.category||'dma-firmwares'}/${x.id}.html"><b>${p.title}</b></a><small>${shippingLine(x)}</small>${p.setup?`<small>One-time setup · ${money(p.setup)} (once per order)</small>`:''}${p.renewal?`<small>Renews from month 2 · ${money(p.renewal*x.qty)}/month</small>`:''}${x.fw?`<small>Custom firmware · ${products[x.fw].title} · +${money(products[x.fw].price)} · Preinstalled</small>`:''}<div class="cart-item-actions"><button data-index="${i}" data-step="-1" aria-label="Decrease quantity">−</button><span>${x.qty}</span><button data-index="${i}" data-step="1" aria-label="Increase quantity">+</button><button data-index="${i}" data-remove>Remove</button></div></div><strong>${money(unit(x)*x.qty)}</strong></article>`}).join(''):`<div class="cart-empty"><h3>Your cart is empty.</h3><p>Anything you add will be waiting here.</p><a class="outline" href="${root}index.html#catalog">Browse products</a></div>`}
function summary(full){const recurring=cart.reduce((sum,x)=>sum+(products[x.id].renewal||0)*x.qty,0);const setup=setupTotal();const subtotal=total()-setup;return `${full?'<h2>Summary</h2>':''}<div class="sum-line"><span>Subtotal</span><b>${money(subtotal)}</b></div>${setup?`<div class="sum-line"><span>One-time setup (once per order)</span><b>${money(setup)}</b></div>`:''}<div class="sum-line grand"><span>${recurring?'Due today':'Total'}</span><b>${money(total())}</b></div>${recurring?`<div class="sum-line renewal-summary"><span>Renewals from month 2</span><b>${money(recurring)}/mo</b></div>`:''}${full?'<button class="primary checkout" type="button">Continue to crypto payment</button><small class="checkout-note">Secure cryptocurrency checkout powered by NoHoldPay.</small>':`<a class="primary checkout" href="${root}cart.html">View cart page</a>`}<button class="clear-cart" data-clear ${cart.length?'':'disabled'}>Clear cart</button>`}
function updateShippingForm(){
  const section=document.querySelector('#shipping-details');
  if(!section) return;
  const needed=cart.some(x=>products[x.id]?.requiresShipping);
  section.hidden=!needed;
  const form=section.querySelector('form');
  if(form) form.querySelectorAll('[required]').forEach(field=>{field.required=needed});
}
function render(){
  try{localStorage.setItem(key,JSON.stringify(cart))}catch{}
  trigger.innerHTML=`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 3h3l3 12h11l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="19" cy="20" r="1"/></svg><span>${cart.reduce((n,x)=>n+x.qty,0)}</span>`;
  overlay.querySelector('.drawer-items').innerHTML=items();
  overlay.querySelector('.drawer-summary').innerHTML=summary(false);
  const full=document.querySelector('#full-items');
  if(full){full.innerHTML=items();document.querySelector('#full-summary').innerHTML=summary(true)}
  updateShippingForm();
}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-clear')){cart=[];render()}else if(b.dataset.index!==undefined){const i=Number(b.dataset.index);if(!cart[i])return;if(b.hasAttribute('data-remove'))cart.splice(i,1);else cart[i].qty=Math.max(1,Math.min(99,cart[i].qty+Number(b.dataset.step)));render()}});
const id=location.pathname.split('/').pop().replace('.html',''),actions=document.querySelector('.purchase-actions'),q=document.querySelector('#qty');
if(q){q.max='10';q.min='1';q.addEventListener('change',()=>{q.value=Math.max(1,Math.min(10,Number(q.value)||1))})}
if(actions&&products[id]){
  const product=products[id];
  const hasFirmware=document.querySelector('#firmware-options');
  const quantityBox=document.querySelector('.quantity');
  const update=()=>{const quantity=Number(q.value);const t=document.querySelector('#configured-total');if(t)t.textContent=money(unit({id,express,fw})*quantity+(product.setup||0));const r=document.querySelector('#configured-renewal');if(r)r.textContent=money(product.renewal*quantity)};
  const eb=document.querySelector('#express');
  if(eb){eb.onclick=()=>{express=!express;eb.textContent=express?'− Remove':'+ Add';eb.classList.toggle('selected',express);update()};}
  if(hasFirmware){
    const opts=document.querySelector('#firmware-options');
    function options(){opts.innerHTML=Object.entries(products).filter(([k,p])=>p.category==='dma-firmwares').map(([k,p])=>`<div class="upgrade-row"><img src="${root}assets/products/${p.image}" alt=""><div><b>${p.title}</b><small>+${money(p.price)}${k==='flagship'?' · Application required':''}</small></div><button data-fw="${k}" ${k==='flagship'?'disabled':''} class="${fw===k?'selected':''}">${k==='flagship'?'Apply':fw===k?'− Remove':'+ Add'}</button></div>`).join('')};
    opts.onclick=e=>{const b=e.target.closest('[data-fw]');if(b&&!b.disabled){fw=fw===b.dataset.fw?'':b.dataset.fw;options();update()}};
    options();
  }
  if(quantityBox){
    quantityBox.addEventListener('click',e=>{
      const btn=e.target.closest('button'); if(!btn) return;
      const delta=btn.id==='plus'?1:btn.id==='minus'?-1:0;
      if(!delta) return;
      // detail.js owns quantity changes; this listener only refreshes totals.
      update();
    });
  }
  update();
  if(id!=='flagship'){
    [...actions.querySelectorAll('button')].forEach((b,i)=>{b.disabled=false;b.onclick=()=>{const existing=cart.find(x=>x.id===id&&!!x.express===express&&(x.fw||'')===fw);const requestedQty=Math.max(1,Math.min(10,Number(q.value)||1));if(existing)existing.qty=Math.min(10,existing.qty+requestedQty);else cart.push({id,qty:requestedQty,express,fw});render();if(i===1)location.href=root+'cart.html';else open()}})
  }
  const note=document.querySelector('.preview-note');
  if(note)note.textContent=id==='flagship'?'Available by application only.':'Secure crypto checkout powered by NoHoldPay.';
}
const checkoutStorageKey='qtez-checkout-request-v1';
function checkoutRequestId(shippingAddress=null){
  const fingerprint=JSON.stringify({items:cart.map(x=>({id:x.id,qty:x.qty,express:!!x.express,fw:x.fw||''})),shipping_address:shippingAddress});
  try{
    const saved=JSON.parse(sessionStorage.getItem(checkoutStorageKey)||'null');
    if(saved&&saved.fingerprint===fingerprint&&typeof saved.id==='string') return saved.id;
  }catch{}
  const id=(window.crypto&&typeof window.crypto.randomUUID==='function')?window.crypto.randomUUID():`qtez-${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  try{sessionStorage.setItem(checkoutStorageKey,JSON.stringify({id,fingerprint}))}catch{}
  return id;
}
document.addEventListener('click',async e=>{
  const button=e.target.closest('button.checkout');
  if(!button) return;
  if(!cart.length) return;
  const requiresShipping=cart.some(x=>products[x.id]?.requiresShipping);
  let shippingAddress=null;
  if(requiresShipping){
    const shippingForm=document.querySelector('#shipping-form');
    if(!shippingForm || !shippingForm.reportValidity()) return;
    shippingAddress=Object.fromEntries(new FormData(shippingForm).entries());
  }
  const note=document.querySelector('.checkout-note');
  const original=button.textContent;
  button.disabled=true; button.textContent='Creating secure invoice…';
  if(note) note.textContent='Connecting securely to NoHoldPay.';
  try{
    const response=await fetch('/api/checkout/create',{
      method:'POST',
      headers:{'Content-Type':'application/json','Idempotency-Key':checkoutRequestId(shippingAddress)},
      body:JSON.stringify({items:cart,shipping_address:shippingAddress})
    });
    const result=await response.json().catch(()=>({error:'The server returned an invalid response.'}));
    if(!response.ok){
      if(result.retryable===true||['ORDER_ALREADY_PAID','INVOICE_EXPIRED'].includes(result.code)){
        try{sessionStorage.removeItem(checkoutStorageKey)}catch{}
      }
      const error=new Error(result.error||'Could not create payment invoice.');
      error.code=result.code;
      throw error;
    }
    if(!result.checkout_url) throw new Error('NoHoldPay did not return a checkout URL.');
    // Keep the cart until the server verifies the signed payment.confirmed webhook.
    window.location.assign(result.checkout_url);
  }catch(error){
    button.disabled=false; button.textContent=original;
    if(note) note.textContent=error.message||'Checkout is temporarily unavailable.';
  }
});
render();window.addEventListener('storage',e=>{if(e.key===key)location.reload()});
})();