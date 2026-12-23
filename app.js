'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
/* Legacy hardcoded storefront catalogue kept for reference after MongoDB migration:
const products=[
{id:'solene',name:'Solène',category:'rings',price:48500,image:'assets/ring.webp',material:'Sculptural gold · Pear-cut diamond',tag:'The signature',gem:'diamond',description:'A fluid silhouette in warm yellow gold, meeting a single pear-shaped point of light. Bold enough to stand alone. Effortless enough for every day.',finish:'Yellow gold',detail:'Sculptural diamond ring',sizes:['10','12','14','16','18']},
{id:'verdant',name:'Verdant',category:'necklaces',price:62500,image:'assets/necklace.webp',material:'Emerald pendant · Diamond halo',tag:'A touch of colour',gem:'emerald',description:'A deep green centre, framed by a delicate constellation of light. The Verdant pendant brings a little colour to the pieces you never want to take off.',finish:'Yellow gold',detail:'Emerald halo pendant',sizes:['One size']},
{id:'lumiere',name:'Lumière',category:'earrings',price:38900,image:'assets/earrings.webp',material:'Sculptural drops · Gold & diamond',tag:'After hours, and always',gem:'diamond',description:'Soft curves, warm gold and a shimmer that moves with you. Sculptural drops that make the simplest moments feel a little more dressed up.',finish:'Yellow gold',detail:'Diamond drop earrings',sizes:['One size']},
{id:'ÉÉternelle',name:'ÉÉternelle',category:'rings',price:285000,image:'assets/diamond-campaign.webp',material:'Platinum · Emerald-cut diamond',tag:'High jewellery',gem:'diamond',high:true,description:'Architectural lines. a mesmerising hall of light. An emerald-cut diamond takes centre stage in a sculptural platinum setting, designed to hold a moment forever.',finish:'Platinum',detail:'Emerald-cut diamond solitaire',sizes:['10','12','14','16','18']},
{id:'celeste',name:'Céleste',category:'necklaces',price:425000,image:'assets/diamond-necklace.webp',material:'Platinum · Diamond rivière',tag:'The diamond salon',gem:'diamond',high:true,description:'A luminous procession of pear and marquise silhouettes, following the neckline like a constellation. An expressive diamond rivière imagined for your most extraordinary evenings.',finish:'Platinum',detail:'Diamond rivière necklace',sizes:['One size']},
{id:'infinite',name:'Infinite',category:'bracelets',price:185000,image:'assets/diamond-bracelet.webp',material:'Platinum · Diamond tennis bracelet',tag:'Endless light',gem:'diamond',high:true,description:'A continuous ribbon of light, brought together in a delicate platinum setting. Beautiful on its own. Unforgettable alongside the pieces that tell your story.',finish:'Platinum',detail:'Diamond tennis bracelet',sizes:['One size']}
];
*/
let products=[];
let productsLoaded=false,productsLoading=true,productsError='';
const PRODUCT_ID_ALIASES={eternelle:'ÉÉternelle',ternelle:'ÉÉternelle'};
function findProductById(id){if(!id)return undefined;const direct=products.find(p=>p.id===id);if(direct)return direct;const alias=PRODUCT_ID_ALIASES[String(id).toLowerCase()];return alias?products.find(p=>p.id===alias):undefined}
const CATEGORY_LABELS={'all':'All Pieces','rings':'Rings','earrings':'Earrings','pendants':'Pendants','chains':'Chains','watch-accessories':'Watch Accessories','necklaces':'Necklaces','gold-coins':'Gold Coins','bangles':'Bangles','kadas':'Kadas','anklets':'Anklets','kids-jewellery':'Kids Jewellery','nose-pins':'Nose Pins','solitaires':'Solitaires','mangalsutras':'Mangalsutras','bracelets':'Bracelets','mens-jewellery':"Men's Jewellery",'diamonds':'Diamonds'};
function getCategoryLabel(c){return CATEGORY_LABELS[c]||String(c||'').replace(/-/g,' ').replace(/\b\w/g,ch=>ch.toUpperCase())}
const matchesCategory=(p,c)=>c==='all'||(c==='diamonds'?p.high===true:String(p.category||'').toLowerCase()===String(c||'').toLowerCase());
const money=n=>'₹'+Number(n||0).toLocaleString('en-IN');
const escHtml=t=>{const d=document.createElement('div');d.textContent=String(t??'');return d.innerHTML};
const formatPriceHtml=p=>(p.discountPrice!=null&&p.regularPrice>p.discountPrice)?`${money(p.discountPrice)} <s class="price-original">${money(p.regularPrice)}</s>`:money(p.price);
let saved=new Set(),unseenWishlist=new Set(),bag=[];let currentUserId=null,authChecked=false,authInitPromise=null,maxQtyPerItem=10;let activeCategory='all',catalogCategory='all',catalogMode='all',currentProduct=null,chosenSize='',finderStep=0,finderAnswers=[],toastTimer;let recCategory='all',recPurity='all',recMinPrice=0,recMaxPrice=500000,recMaxBound=500000;
function redirectToLogin(){const next=`${location.pathname}${location.search}${location.hash}`;window.location.href=`/login.html?next=${encodeURIComponent(next)}`}
function clearLegacyGuestStorage(){try{localStorage.removeItem('AURIELLE-favourites');localStorage.removeItem('AURIELLE-bag')}catch{}}
function filterSavedAndBagAgainstProducts(){if(!productsLoaded)return;saved=new Set([...saved].filter(id=>Boolean(findProductById(id))));unseenWishlist=new Set([...unseenWishlist].filter(id=>saved.has(id)));bag=bag.filter(x=>{if(!x||typeof x.id!=='string'||!Number.isInteger(x.qty)||x.qty<=0||x.qty>maxQtyPerItem)return false;const p=findProductById(x.id);return Boolean(p&&p.sizes.includes(x.size))})}
function loadSavedAndBag(){if(!currentUserId){saved=new Set();unseenWishlist=new Set();bag=[];return}try{const s=JSON.parse(localStorage.getItem(`AURIELLE-favourites:${currentUserId}`)||'[]');if(Array.isArray(s))saved=new Set(s.filter(id=>typeof id==='string'&&id));const u=JSON.parse(localStorage.getItem(`AURIELLE-unseen-wishlist:${currentUserId}`)||'[]');if(Array.isArray(u))unseenWishlist=new Set(u.filter(id=>typeof id==='string'&&saved.has(id)));const b=JSON.parse(localStorage.getItem(`AURIELLE-bag:${currentUserId}`)||'[]');if(Array.isArray(b))bag=b.filter(x=>x&&typeof x.id==='string'&&Number.isInteger(x.qty)&&x.qty>0&&x.qty<=maxQtyPerItem);filterSavedAndBagAgainstProducts()}catch{}}
clearLegacyGuestStorage();
async function applyAuthenticatedUser(user){const nextId=user&&user.id?String(user.id):null;currentUserId=nextId;authChecked=true;if(!nextId){saved=new Set();unseenWishlist=new Set();bag=[];updateCounts();renderSignature();renderRecommended();if($('#catalog-dialog')?.open)renderCatalog();if($('#bag-dialog')?.open)renderBag();emitStorefrontChange();return}loadSavedAndBag();updateCounts();try{const res=await fetch('/api/profile/storefront-state',{credentials:'same-origin',cache:'no-store'});if(res.ok){const data=await res.json();if(Array.isArray(data.wishlist))saved=new Set(data.wishlist.filter(id=>typeof id==='string'&&id));if(Array.isArray(data.unseenWishlist))unseenWishlist=new Set(data.unseenWishlist.filter(id=>typeof id==='string'&&saved.has(id)));if(Array.isArray(data.bag))bag=data.bag.filter(x=>x&&typeof x.id==='string'&&Number.isInteger(x.qty)&&x.qty>0&&x.qty<=maxQtyPerItem);filterSavedAndBagAgainstProducts();try{localStorage.setItem(`AURIELLE-favourites:${nextId}`,JSON.stringify([...saved]));localStorage.setItem(`AURIELLE-unseen-wishlist:${nextId}`,JSON.stringify([...unseenWishlist]));localStorage.setItem(`AURIELLE-bag:${nextId}`,JSON.stringify(bag))}catch{}}}catch{}updateCounts();renderSignature();renderRecommended();if($('#catalog-dialog')?.open)renderCatalog();if($('#bag-dialog')?.open)renderBag();emitStorefrontChange()}
function ensureAuthInitialized(){if(authChecked)return Promise.resolve();if(!authInitPromise){authInitPromise=fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>applyAuthenticatedUser(d&&d.authenticated?d.user:null)).catch(()=>applyAuthenticatedUser(null))}return authInitPromise}
document.addEventListener('alankar:auth',e=>{authInitPromise=applyAuthenticatedUser(e.detail?.user||null)});
ensureAuthInitialized();
function emitStorefrontChange(){try{document.dispatchEvent(new CustomEvent('alankar:storefront-updated'))}catch{}}
function normalizeStorefrontProduct(raw){if(!raw||typeof raw.id!=='string'||!raw.id)return null;const regularPrice=Number(raw.price)||0;const rawDp=raw.discountPrice!=null&&raw.discountPrice!==''?Number(raw.discountPrice):null;const discountPrice=(rawDp!=null&&Number.isFinite(rawDp)&&rawDp>=0&&rawDp<regularPrice)?rawDp:null;const effPrice=discountPrice!=null?discountPrice:regularPrice;return{id:raw.id,name:raw.name||raw.id,category:raw.category||'rings',price:effPrice,regularPrice,discountPrice,image:raw.image||'assets/alankar-emblem.png',material:raw.material||raw.finish||'',tag:raw.tag||'Curated edit',gem:raw.gem||'',high:Boolean(raw.high),description:raw.description||'',finish:raw.finish||'Yellow gold',detail:raw.detail||raw.material||raw.name||'',sizes:Array.isArray(raw.sizes)&&raw.sizes.length?raw.sizes:['One size'],stockQuantity:Number(raw.stockQuantity??0),inStock:raw.inStock!==undefined?Boolean(raw.inStock):Number(raw.stockQuantity??0)>0}}
function mergeStorefrontProducts(items){if(!Array.isArray(items))return;for(const raw of items){const norm=normalizeStorefrontProduct(raw);if(!norm)continue;const idx=products.findIndex(p=>p.id===norm.id);if(idx>=0)products[idx]=norm;else products.push(norm)}productsLoaded=true;productsLoading=false;productsError=''}
function persist(){if(!currentUserId)return;try{localStorage.setItem(`AURIELLE-favourites:${currentUserId}`,JSON.stringify([...saved]));localStorage.setItem(`AURIELLE-unseen-wishlist:${currentUserId}`,JSON.stringify([...unseenWishlist]));localStorage.setItem(`AURIELLE-bag:${currentUserId}`,JSON.stringify(bag))}catch{}fetch('/api/profile/storefront-state',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({wishlist:[...saved],unseenWishlist:[...unseenWishlist],bag})}).catch(()=>{});emitStorefrontChange()}
function toast(t){const el=$('.toast');if(!el)return;el.textContent=t;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2600)}
function updateCounts(){for(const [sel,count]of[['#saved-count',unseenWishlist.size],['#bag-count',bag.reduce((n,x)=>n+x.qty,0)]]){const el=$(sel);if(el){el.textContent=count;el.hidden=!count}}}
function productCards(list){return list.map(p=>{const needsMore=String(p.name||'').length>20||String(p.material||'').length>34;return `<article class="product-card"><div class="product-image ${p.id==='ÉÉternelle'?'obsidian-product':''}"><button class="product-open" data-product="${escHtml(p.id)}" aria-label="View ${escHtml(p.name)} ${escHtml(p.detail)}"><img src="${escHtml(p.image)}" alt="${escHtml(p.detail)}" loading="lazy" onerror="this.src='assets/alankar-emblem.png'"></button><span class="product-tag">${escHtml(p.tag)}</span><button class="save-button ${saved.has(p.id)?'saved':''}" data-save="${escHtml(p.id)}" aria-label="${saved.has(p.id)?'Remove':'Save'} ${escHtml(p.name)} ${saved.has(p.id)?'from':'to'} favourites" aria-pressed="${saved.has(p.id)}"><svg><use href="#i-heart"/></svg></button><button class="quick-view" data-product="${escHtml(p.id)}">Discover the piece</button></div><div class="product-info"><div class="product-info-top"><h3><button data-product="${escHtml(p.id)}">${escHtml(p.name)}</button></h3><span class="product-price">${formatPriceHtml(p)}</span></div><p class="product-description">${escHtml(p.material)}</p>${needsMore?'<button type="button" class="product-read-more" aria-expanded="false">Read more</button>':''}<span class="metal-dot ${p.finish==='Platinum'?'platinum':''}" title="${escHtml(p.finish)}" aria-label="${escHtml(p.finish)}"></span></div></article>`}).join('')}
function renderSignature(){if(!$('#signature-grid'))return;if(productsLoading&&!products.length){$('#signature-grid').innerHTML='<p class="storefront-status">Loading curated pieces…</p>';if($('#product-count'))$('#product-count').textContent='Loading pieces…';return}if(productsError&&!products.length){$('#signature-grid').innerHTML=`<div class="storefront-status error"><p>${escHtml(productsError)}</p><button type="button" class="button outline" id="retry-products">Retry</button></div>`;if($('#product-count'))$('#product-count').textContent='Catalogue unavailable';return}const list=products.filter(p=>matchesCategory(p,activeCategory));const visibleList=list.slice(0,20);$('#signature-grid').innerHTML=visibleList.length?productCards(visibleList):'<p class="storefront-status">No pieces available in this category yet.</p>';$('#product-count').textContent=list.length>20?`Showing top ${visibleList.length} of ${list.length} pieces`:`${list.length} signature ${list.length===1?'piece':'pieces'}`;$$('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===activeCategory);b.setAttribute('aria-pressed',String(b.dataset.tab===activeCategory))})}
function closeMenu(){const menu=$('#mobile-menu'),tgl=$('#menu-toggle');if(!menu||!tgl)return;menu.hidden=true;tgl.setAttribute('aria-expanded','false');tgl.setAttribute('aria-label','Open navigation');document.body.classList.remove('menu-open')}
function showDialog(id){closeMenu();$$('dialog[open]').forEach(d=>d.close());$(id)?.showModal()}
function renderCatalog(){if(!$('#catalog-grid'))return;if(productsLoading&&!products.length){$('#catalog-grid').innerHTML='';$('#catalog-empty').hidden=false;$('#empty-copy').textContent='Loading jewellery catalogue…';return}if(productsError&&!products.length){$('#catalog-grid').innerHTML='';$('#catalog-empty').hidden=false;$('#empty-copy').textContent=productsError;return}const q=($('#catalog-search')?.value||'').toLowerCase().trim();let list=products.filter(p=>(catalogMode!=='favourites'||saved.has(p.id))&&matchesCategory(p,catalogCategory)&&`${p.name} ${p.category} ${p.material} ${p.description}`.toLowerCase().includes(q));const sort=$('#sort-products')?.value||'featured';if(sort==='price-low')list.sort((a,b)=>a.price-b.price);if(sort==='price-high')list.sort((a,b)=>b.price-a.price);$('#catalog-grid').innerHTML=productCards(list);$('#catalog-empty').hidden=list.length!==0;const catLabel=getCategoryLabel(catalogCategory);$('#empty-copy').textContent=catalogMode==='favourites'&&!saved.size?'Tap the heart on any piece to keep it here.':(!q&&catalogCategory!=='all'?`No pieces are currently available in ${catLabel}. Please check back soon or explore another category.`:'No pieces match this search. Try a different name or collection.');$$('[data-filter]').forEach(b=>{const active=b.dataset.filter===catalogCategory;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))})}
function openCatalog(category='all',mode='all'){catalogCategory=category;catalogMode=mode;if(mode==='favourites'&&unseenWishlist.size){unseenWishlist.clear();persist();updateCounts()}if($('#catalog-search'))$('#catalog-search').value='';if($('#sort-products'))$('#sort-products').value='featured';if($('#catalog-title'))$('#catalog-title').innerHTML=mode==='favourites'?'Your <em>favourites.</em>':(category!=='all'?`Explore <em>${escHtml(getCategoryLabel(category))}.</em>`:'Find your <em>favourite.</em>');renderCatalog();showDialog('#catalog-dialog')}
async function toggleSaved(id){await ensureAuthInitialized();if(!currentUserId){redirectToLogin();return}const prod=findProductById(id);if(!prod)return;const pid=prod.id;const had=saved.has(pid);if(had){saved.delete(pid);unseenWishlist.delete(pid)}else{saved.add(pid);unseenWishlist.add(pid)}persist();updateCounts();renderSignature();renderRecommended();renderCatalog();$$(`[data-save="${pid}"]`).forEach(b=>{b.classList.toggle('saved',!had);b.setAttribute('aria-pressed',String(!had));b.setAttribute('aria-label',`${had?'Save':'Remove'} ${prod.name} ${had?'to':'from'} favourites`)});toast(had?'Removed from your favourites':'Saved to your favourites')}
function openProduct(id){const p=findProductById(id);if(!p||!$('#product-detail'))return;currentProduct=p.id;chosenSize=p.sizes[0];$('#product-detail').innerHTML=`<div class="product-detail-layout"><div class="detail-image ${p.id==='ÉÉternelle'?'obsidian-product':''}"><img src="${escHtml(p.image)}" alt="${escHtml(p.detail)}" onerror="this.src='assets/alankar-emblem.png'"><span>The Alankar Jewellery signature / ${escHtml(p.category)}</span></div><div class="detail-copy"><p class="eyebrow">${escHtml(p.tag)}</p><h2>${escHtml(p.name)}</h2><p class="detail-material">${escHtml(p.material)}</p><p class="detail-price">${formatPriceHtml(p)}</p><p class="detail-description">${escHtml(p.description)}</p><div class="detail-meta"><span><span class="metal-dot ${p.finish==='Platinum'?'platinum':''}"></span>${escHtml(p.finish)}</span><span>${p.category==='rings'?'Ring':p.category==='necklaces'?(p.high?'Necklace':'Pendant'):p.category==='bracelets'?'Bracelet':'Pair'}</span></div>${p.category==='rings'?`<span class="detail-size">Choose your ring size (India)</span><div class="size-options">${p.sizes.map((s,i)=>`<button data-size="${escHtml(s)}" class="${i===0?'selected':''}" aria-pressed="${i===0}">${escHtml(s)}</button>`).join('')}</div><button class="size-help" id="size-help">How do I choose a size?</button><p id="size-note" class="detail-note" hidden>Use the size of a ring that fits the same finger, or have your finger measured by a jeweller. The sizes shown are illustrative and should be confirmed before ordering.</p>`:'<p class="detail-size">One size</p>'}<div class="detail-actions"><button class="button dark" id="add-to-bag">add to selection</button><button class="detail-save ${saved.has(p.id)?'saved':''}" data-save="${escHtml(p.id)}" aria-label="${saved.has(p.id)?'Remove from':'Save to'} favourites" aria-pressed="${saved.has(p.id)}"><svg><use href="#i-heart"/></svg></button></div><p class="detail-note">Concept piece a Illustrative price and materials.<br>Explore and save your favourites. Online ordering is not connected.</p></div></div>`;showDialog('#product-dialog')}
async function addToBag(){await ensureAuthInitialized();if(!currentUserId){redirectToLogin();return}const p=findProductById(currentProduct);if(!p||!p.sizes.includes(chosenSize))return;const totalForProduct=bag.filter(x=>x.id===p.id).reduce((n,x)=>n+x.qty,0);if(totalForProduct>=maxQtyPerItem){toast(`You can select up to ${maxQtyPerItem} of each piece.`);return}const existing=bag.find(x=>x.id===p.id&&x.size===chosenSize);if(existing){existing.qty++}else bag.push({id:p.id,size:chosenSize,qty:1});persist();updateCounts();$('#add-to-bag').textContent='Added to your selection';setTimeout(()=>{const b=$('#add-to-bag');if(b)b.textContent='Add to selection'},1800);toast(`${p.name} added to your selection`)}
function renderBag(){const list=$('#bag-items'),summary=$('#bag-summary');if(!list||!summary)return;if(!bag.length){list.innerHTML='<div class="empty-state"><svg><use href="#i-bag"/></svg><h3>Something beautiful<br>belongs here.</h3><p>Your selection is waiting for its first piece.</p><button class="button dark" data-open="catalog">Explore jewellery</button></div>';summary.innerHTML='';return}const validItems=bag.map((x,i)=>({x,i,p:findProductById(x.id)})).filter(item=>Boolean(item.p));if(!validItems.length){list.innerHTML=productsLoading?'<p class="storefront-status">Loading your selection…</p>':'<div class="empty-state"><svg><use href="#i-bag"/></svg><h3>Something beautiful<br>belongs here.</h3><p>Your selection is waiting for its first piece.</p><button class="button dark" data-open="catalog">Explore jewellery</button></div>';summary.innerHTML='';return}list.innerHTML=validItems.map(({x,i,p})=>`<article class="bag-item"><button data-product="${escHtml(p.id)}" aria-label="View ${escHtml(p.name)}"><img src="${escHtml(p.image)}" alt="${escHtml(p.detail)}"></button><div><h3>${escHtml(p.name)}</h3><p>${escHtml(p.finish)}${x.size!=='One size'?' · Size '+escHtml(x.size):''}</p><p class="price">${money(p.price*x.qty)}</p><div class="bag-item-controls"><div class="quantity"><button data-quantity="${i}" data-delta="-1" aria-label="Decrease quantity of ${escHtml(p.name)}">−</button><span aria-label="Quantity">${x.qty}</span><button data-quantity="${i}" data-delta="1" aria-label="Increase quantity of ${escHtml(p.name)}">+</button></div><button class="remove-item" data-remove="${i}">Remove</button></div></div></article>`).join('');const total=validItems.reduce((sum,{x,p})=>sum+p.price*x.qty,0);summary.innerHTML=`<div class="bag-total"><span>Illustrative subtotal</span><strong>${money(total)}</strong></div><a class="button ivory" href="/checkout.html">Proceed to checkout</a><button class="button dark" id="download-selection">Download my selection</button><button class="button outline" data-open="catalog">Continue exploring</button><p class="bag-disclaimer">This is a concept collection. Download a list of your selected pieces; no order is placed and no payment is taken. Final availability, materials and pricing require confirmation.</p>`}
function openBag(){renderBag();showDialog('#bag-dialog')}
function changeQuantity(index,delta){const x=bag[index];if(!x)return;if(delta>0){const totalForProduct=bag.filter(item=>item.id===x.id).reduce((n,item)=>n+item.qty,0);if(totalForProduct+delta>maxQtyPerItem){toast(`You can select up to ${maxQtyPerItem} of each piece.`);return}}x.qty+=delta;if(x.qty<=0)bag.splice(index,1);persist();updateCounts();renderBag()}
function downloadSelection(){const valid=bag.map(x=>({x,p:findProductById(x.id)})).filter(item=>Boolean(item.p));if(!valid.length)return;const lines=['Alankar Jewellery — My jewellery selection','Concept products. Not an order or payment confirmation.',''];for(const {x,p}of valid){lines.push(`${p.name} — ${p.detail}`,`Finish: ${p.finish} | Size: ${x.size} | Quantity: ${x.qty}`,`Illustrative line total: ${money(p.price*x.qty)}`,'')}lines.push('Illustrative subtotal: '+money(valid.reduce((n,{x,p})=>n+p.price*x.qty,0)),'','availability, materials, final prices and fulfilment have not been confirmed.');const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='Alankar-Jewellery-my-selection.txt';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('Your selection has been downloaded')}
const finderQuestions=[{title:'What feels like <em>you?</em>',description:'Choose the mood you keep coming back to.',options:[['understated','Quiet confidence','Clean lines. Lasting presence.'],['colour','a little colour','a beautiful break from the expected.'],['radiant','A touch of drama','For the way you light up a room.']]},{title:'Which moment<br>are you <em>dressing for?</em>',description:'There is no wrong occasion. Including no occasion at all.',options:[['everyday','Everyday, elevated','The pieces you never put away.'],['celebration','a celebration','a moment worth remembering.'],['gift','a gift with meaning','For someone you know by heart.']]},{title:'Where do you<br>like your <em>sparkle?</em>',description:'Your favourite way to wear a little light.',options:[['rings','On my hands','a signature ring.'],['necklaces','Close to my heart','a pendant with personality.'],['earrings','Framing my face','The perfect finishing touch.']]}];
function renderFinder(){const el=$('#finder-content');if(finderStep<3){const q=finderQuestions[finderStep];el.innerHTML=`<p class="eyebrow">Find your signature / ${finderStep+1} of 3</p><div class="finder-progress">${[0,1,2].map(n=>`<span class="${n<=finderStep?'done':''}"></span>`).join('')}</div><h2>${q.title}</h2><p class="finder-description">${q.description}</p><div class="finder-options">${q.options.map(o=>`<button class="finder-option" data-answer="${o[0]}"><span>${o[1]}</span><small>${o[2]}</small></button>`).join('')}</div>${finderStep>0?'<button class="finder-back" data-finder-back>Previous question</button>':''}`;return}const candidates=products.filter(p=>p.category===finderAnswers[2]);const p=(finderAnswers[0]==='radiant'||finderAnswers[1]==='celebration'?candidates.find(p=>p.high):candidates.find(p=>!p.high))||candidates[0]||products[0];if(!p){el.innerHTML=`<p class="eyebrow">Find your signature</p><p class="finder-description">${escHtml(productsError||'Catalogue is loading. Please try again in a moment.')}</p><button class="finder-back" data-restart-finder>Start over</button>`;return}const mood={understated:'Your eye for clean lines',colour:'Your love of a little colour',radiant:'Your taste for a little drama'}[finderAnswers[0]];const moment={everyday:'an everyday signature',celebration:'a memorable occasion',gift:'a thoughtful gift'}[finderAnswers[1]];el.innerHTML=`<p class="eyebrow">A little intuition. A lovely match.</p><div class="finder-result"><img src="${p.image}" alt="${p.detail}"><div><h2>Your signature:<br><em>${p.name}.</em></h2><p>${mood} led us here. For ${moment}, start with this ${p.category==='rings'?'sculptural ring':p.category==='necklaces'?(p.high?'diamond rivière':'luminous pendant'):'pair of sculptural drops'}.</p><button class="button dark" data-product="${p.id}">Discover ${p.name}</button></div></div><button class="finder-back" data-restart-finder>Find another side of you</button>`}
function openFinder(){finderStep=0;finderAnswers=[];renderFinder();showDialog('#finder-dialog')}
function handleOpen(mode){if(mode==='bag')openBag();else if(mode==='finder')openFinder();else{openCatalog('all',mode==='favourites'?'favourites':'all');if(mode==='search')$('#catalog-search').focus()}}
document.addEventListener('click',e=>{const target=e.target.closest('button, a');if(!target)return;
if(target.matches('[data-close]'))target.closest('dialog').close();
else if(target.dataset.open)handleOpen(target.dataset.open);
else if(target.dataset.product)openProduct(target.dataset.product);
else if(target.dataset.category)openCatalog(target.dataset.category);
else if(target.dataset.save)toggleSaved(target.dataset.save);
else if(target.dataset.tab){activeCategory=target.dataset.tab;renderSignature()}
else if(target.dataset.filter){catalogCategory=target.dataset.filter;renderCatalog()}
else if(target.dataset.size){chosenSize=target.dataset.size;$$('[data-size]').forEach(b=>{b.classList.toggle('selected',b.dataset.size===chosenSize);b.setAttribute('aria-pressed',String(b.dataset.size===chosenSize))})}
else if(target.id==='add-to-bag')addToBag();
else if(target.id==='size-help'){$('#size-note').hidden=!$('#size-note').hidden;target.setAttribute('aria-expanded',String(!$('#size-note').hidden))}
else if(target.hasAttribute('data-quantity'))changeQuantity(Number(target.dataset.quantity),Number(target.dataset.delta));
else if(target.classList.contains('product-read-more')){const card=target.closest('.product-card');if(card){const exp=card.classList.toggle('expanded');target.textContent=exp?'Read less':'Read more';target.setAttribute('aria-expanded',String(exp))}}
else if(target.hasAttribute('data-remove')){bag.splice(Number(target.dataset.remove),1);persist();updateCounts();renderBag()}
else if(target.id==='download-selection')downloadSelection();
else if(target.id==='reset-search')openCatalog();
else if(target.dataset.answer){finderAnswers[finderStep]=target.dataset.answer;finderStep++;renderFinder();$('#finder-content h2').setAttribute('tabindex','-1');$('#finder-content h2').focus()}
else if(target.hasAttribute('data-finder-back')){finderStep--;renderFinder()}
else if(target.hasAttribute('data-restart-finder')){finderStep=0;finderAnswers=[];renderFinder()}
else if(target.id==='retry-products')loadStorefrontProducts();
});
$('#catalog-search')?.addEventListener('input',renderCatalog);$('#sort-products')?.addEventListener('change',renderCatalog);
$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}));
$('#menu-toggle')?.addEventListener('click',()=>{const menu=$('#mobile-menu'),open=menu.hidden;menu.hidden=!open;$('#menu-toggle').setAttribute('aria-expanded',String(open));$('#menu-toggle').setAttribute('aria-label',open?'Close navigation':'Open navigation');document.body.classList.toggle('menu-open',open)});$$('#mobile-menu a').forEach(a=>a.addEventListener('click',closeMenu));document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});window.addEventListener('resize',()=>{if(innerWidth>1180)closeMenu()});window.addEventListener('scroll',()=>$('#header')?.classList.toggle('scrolled',scrollY>30),{passive:true});
if('IntersectionObserver'in window){const observer=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');observer.unobserve(e.target)}}),{threshold:.08});$$('.reveal').forEach(el=>observer.observe(el))}else $$('.reveal').forEach(el=>el.classList.add('in'));
if($('#year'))$('#year').textContent=new Date().getFullYear();renderSignature();renderRecommended();updateCounts();
async function loadStorefrontProducts(){productsLoading=true;productsError='';renderSignature();renderRecommended();try{const res=await fetch('/api/products',{credentials:'same-origin',cache:'no-store'});if(!res.ok)throw new Error('Failed to load products');const data=await res.json();if(!data||!Array.isArray(data.products))throw new Error('Invalid products payload');products=data.products.map(normalizeStorefrontProduct).filter(Boolean);productsLoaded=true;productsLoading=false;productsError='';updateRecommendedBounds();loadSavedAndBag();updateCounts();renderSignature();renderRecommended();if($('#catalog-dialog')?.open)renderCatalog();if($('#bag-dialog')?.open)renderBag()}catch{productsLoading=false;productsError='Unable to load the jewellery catalogue right now. Please try again.';renderSignature();renderRecommended();if($('#catalog-dialog')?.open)renderCatalog()}}
function matchesPurityFilter(p,purity){if(purity==='all')return true;const text=`${p.finish||''} ${p.material||''} ${p.description||''}`.toLowerCase();if(purity==='yellow-gold')return text.includes('yellow gold')||text.includes('gold');if(purity==='platinum')return text.includes('platinum');if(purity==='18k-22k')return text.includes('18k')||text.includes('22k')||text.includes('18kt')||text.includes('22kt');if(purity==='9k-14k')return text.includes('9k')||text.includes('14k')||text.includes('9kt')||text.includes('14kt');return true}
function updateRecommendedBounds(){const prices=products.map(p=>Number(p.price)||0).filter(n=>n>=0);const maxP=prices.length?Math.max(...prices,10000):500000;const step=500;recMaxBound=Math.ceil(maxP/step)*step;recMaxPrice=recMaxBound;const minR=$('#rec-price-min-range'),maxR=$('#rec-price-max-range'),minI=$('#rec-price-min'),maxI=$('#rec-price-max');if(minR){minR.max=String(recMaxBound);minR.value='0'}if(maxR){maxR.max=String(recMaxBound);maxR.value=String(recMaxBound)}if(minI){minI.max=String(recMaxBound);minI.value='0'}if(maxI){maxI.max=String(recMaxBound);maxI.value=String(recMaxBound)}}
function updateRecScrollButtons(){const grid=$('#rec-products-grid'),prev=$('#rec-scroll-prev'),next=$('#rec-scroll-next');if(!grid||!prev||!next)return;const maxScroll=grid.scrollWidth-grid.clientWidth;prev.hidden=grid.scrollLeft<=8;next.hidden=maxScroll<=8||grid.scrollLeft>=maxScroll-8}
function renderRecommended(){const grid=$('#rec-products-grid'),empty=$('#rec-empty'),emptyMsg=$('#rec-empty-msg');$$('[data-rec-cat]').forEach(b=>{const active=b.dataset.recCat===recCategory;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});$$('input[name="rec-type"]').forEach(r=>{r.checked=r.value===recCategory});$$('input[name="rec-purity"]').forEach(r=>{r.checked=r.value===recPurity});const byCatPrice=products.filter(p=>matchesCategory(p,recCategory)&&p.price>=recMinPrice&&p.price<=recMaxPrice);const setCnt=(id,val)=>{const el=$(id);if(el)el.textContent=`(${val})`};setCnt('#rec-cnt-yg',byCatPrice.filter(p=>matchesPurityFilter(p,'yellow-gold')).length);setCnt('#rec-cnt-pt',byCatPrice.filter(p=>matchesPurityFilter(p,'platinum')).length);setCnt('#rec-cnt-18k',byCatPrice.filter(p=>matchesPurityFilter(p,'18k-22k')).length);setCnt('#rec-cnt-9k',byCatPrice.filter(p=>matchesPurityFilter(p,'9k-14k')).length);try{document.dispatchEvent(new CustomEvent('alankar:rec-filter-change'))}catch{}if(!grid)return;if(productsLoading&&!products.length){grid.innerHTML='<p class="storefront-status">Loading curated recommendations…</p>';if(empty)empty.hidden=true;updateRecScrollButtons();return}if(productsError&&!products.length){grid.innerHTML='';if(empty){empty.hidden=false;if(emptyMsg)emptyMsg.textContent=productsError}updateRecScrollButtons();return}const list=byCatPrice.filter(p=>matchesPurityFilter(p,recPurity));grid.innerHTML=list.length?productCards(list):'';if(empty){empty.hidden=list.length!==0;if(emptyMsg&&!list.length){const label=getCategoryLabel(recCategory);emptyMsg.textContent=recCategory==='all'?'No pieces match the selected filters. Try adjusting price or metal filters.':`No ${label} pieces match your selected filters right now.`}}requestAnimationFrame(updateRecScrollButtons)}
function resetRecommendedFilters(){recCategory='all';recPurity='all';recMinPrice=0;recMaxPrice=recMaxBound;const minR=$('#rec-price-min-range'),maxR=$('#rec-price-max-range'),minI=$('#rec-price-min'),maxI=$('#rec-price-max');if(minR)minR.value='0';if(maxR)maxR.value=String(recMaxBound);if(minI)minI.value='0';if(maxI)maxI.value=String(recMaxBound);renderRecommended()}
(function initRecommended(){const wrap=$('#recommended');if(!wrap)return;const pop=$('#rec-filter-popover'),tgl=$('#rec-filter-toggle');const setPop=open=>{if(!pop||!tgl)return;pop.hidden=!open;tgl.setAttribute('aria-expanded',String(open))};tgl?.addEventListener('click',e=>{e.stopPropagation();setPop(pop.hidden)});document.addEventListener('click',e=>{if(pop&&!pop.hidden&&!e.target.closest('#rec-filter-popover')&&!e.target.closest('#rec-filter-toggle'))setPop(false)});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&pop&&!pop.hidden)setPop(false)});$$('.rec-strip [data-rec-cat]').forEach(btn=>btn.addEventListener('click',()=>{recCategory=btn.dataset.recCat||'all';renderRecommended()}));$$('#rec-filter-popover .rec-acc-head').forEach(head=>head.addEventListener('click',()=>{const acc=head.closest('.rec-acc'),panel=acc?.querySelector('.rec-acc-panel'),sign=head.querySelector('.rec-acc-sign');if(!acc||!panel)return;const nextOpen=panel.hidden;panel.hidden=!nextOpen;acc.classList.toggle('open',nextOpen);head.setAttribute('aria-expanded',String(nextOpen));if(sign)sign.textContent=nextOpen?'−':'+'}));const syncPrice=(fromMin)=>{const minR=$('#rec-price-min-range'),maxR=$('#rec-price-max-range'),minI=$('#rec-price-min'),maxI=$('#rec-price-max');let lo=Math.max(0,Number(minI?.value||0)),hi=Math.min(recMaxBound,Number(maxI?.value||recMaxBound));if(fromMin==='range-min')lo=Number(minR?.value||0);if(fromMin==='range-max')hi=Number(maxR?.value||recMaxBound);if(lo>hi){if(fromMin==='min'||fromMin==='range-min')hi=lo;else lo=hi}recMinPrice=lo;recMaxPrice=hi;if(minR)minR.value=String(lo);if(maxR)maxR.value=String(hi);if(minI)minI.value=String(lo);if(maxI)maxI.value=String(hi);renderRecommended()};$('#rec-price-min-range')?.addEventListener('input',()=>syncPrice('range-min'));$('#rec-price-max-range')?.addEventListener('input',()=>syncPrice('range-max'));$('#rec-price-min')?.addEventListener('change',()=>syncPrice('min'));$('#rec-price-max')?.addEventListener('change',()=>syncPrice('max'));$$('input[name="rec-purity"]').forEach(r=>r.addEventListener('change',()=>{if(r.checked){recPurity=r.value;renderRecommended()}}));$$('input[name="rec-type"]').forEach(r=>r.addEventListener('change',()=>{if(r.checked){recCategory=r.value;renderRecommended()}}));$('#rec-filter-reset')?.addEventListener('click',resetRecommendedFilters);$('#rec-empty-reset')?.addEventListener('click',resetRecommendedFilters);$('#rec-scroll-prev')?.addEventListener('click',()=>$('#rec-products-grid')?.scrollBy({left:-420,behavior:'smooth'}));$('#rec-scroll-next')?.addEventListener('click',()=>$('#rec-products-grid')?.scrollBy({left:420,behavior:'smooth'}));$('#rec-products-grid')?.addEventListener('scroll',updateRecScrollButtons,{passive:true});window.addEventListener('resize',updateRecScrollButtons,{passive:true})})();
if($('#signature-grid')||$('#catalog-grid')||$('#recommended'))loadStorefrontProducts();
(async function loadCustomerStories(){const sec=$('#customer-stories'),grid=sec?.querySelector('.cs-grid');if(!sec||!grid)return;try{const res=await fetch('/api/customer-stories',{credentials:'same-origin',cache:'no-store'});if(!res.ok)return;const data=await res.json();if(!data||!Array.isArray(data.stories))return;if(!data.stories.length){sec.hidden=true;return}sec.hidden=false;grid.innerHTML=data.stories.map(s=>{const photo=escHtml(s.image||s.productImage||'assets/alankar-emblem.png');const thumb=escHtml(s.productImage||s.image||'assets/alankar-emblem.png');const prodName=escHtml(s.productName||s.productId||'');const custName=escHtml(s.customerName||'');return `<button type="button" class="cs-card" data-product="${escHtml(s.productId)}" aria-label="View ${prodName} reviewed by ${custName}"><div class="cs-photo"><img src="${photo}" alt="${custName} wearing ${prodName}" loading="lazy" onerror="this.src='assets/alankar-emblem.png'"></div><div class="cs-body"><div class="cs-author"><strong>${custName}</strong>${s.verified?'<span class="cs-verified">Verified Buyer</span>':''}</div><p class="cs-quote">${escHtml(s.quote)}</p></div><div class="cs-product-chip"><img src="${thumb}" alt="" loading="lazy" onerror="this.src='assets/alankar-emblem.png'"><div class="cs-product-meta"><span class="cs-product-name">${prodName}</span><span class="cs-rating">★ ${escHtml(s.rating??5)}</span></div></div></button>`}).join('')}catch{}})();
window.AlankarStorefront={productCards,mergeProducts:items=>{mergeStorefrontProducts(items);updateRecommendedBounds();loadSavedAndBag();updateCounts();renderRecommended()},syncStorage:()=>{loadSavedAndBag();updateCounts()},reloadProducts:loadStorefrontProducts,openProduct,openCatalog,toggleSaved,money,escHtml,matchesCategory,matchesPurity:matchesPurityFilter,getRecommendedFilters:()=>({category:recCategory,purity:recPurity,minPrice:recMinPrice,maxPrice:recMaxPrice}),setRecommendedCategory:c=>{recCategory=c||'all';renderRecommended()}};
// Cinema and light: media is deferred until visible, with explicit pause controls.
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const motionVideos=$$('.motion-film');
function prepareVideo(v){if(!v.getAttribute('src')&&v.dataset.src){v.src=v.dataset.src;v.load()}}
function syncVideoButton(v){$$(`[data-toggle-video="${v.id}"]`).forEach(b=>{b.textContent=v.paused?'Play film':'Pause film';b.setAttribute('aria-label',`${v.paused?'Play':'Pause'} background film`);b.setAttribute('aria-pressed',String(!v.paused))})}
async function playMotion(v){prepareVideo(v);try{await v.play()}catch{syncVideoButton(v)}}
for(const v of motionVideos){v.addEventListener('loadeddata',()=>v.classList.add('ready'));v.addEventListener('play',()=>syncVideoButton(v));v.addEventListener('pause',()=>syncVideoButton(v));v.addEventListener('error',()=>{v.classList.remove('ready');syncVideoButton(v)})}
const videoVisibility=new Map();
function resumeVisibleFilms(){if(document.hidden||reducedMotion.matches||document.querySelector('dialog[open]'))return;for(const v of motionVideos)if(videoVisibility.get(v)&&v.dataset.userPaused!=='true')playMotion(v)}
if('IntersectionObserver'in window){const filmObserver=new IntersectionObserver(entries=>{for(const entry of entries){videoVisibility.set(entry.target,entry.isIntersecting);if(entry.isIntersecting)resumeVisibleFilms();else entry.target.pause()}},{threshold:.18});motionVideos.forEach(v=>filmObserver.observe(v))}
const cinema=$('#cinema-player');
function openFilm(Kind){const diamond=Kind==='diamond',heritage=Kind==='heritage';cinema.pause();cinema.src=heritage?'assets/heritage-film.mp4':diamond?'assets/diamond-film.mp4':'assets/maison-film.mp4';cinema.poster=heritage?'assets/heritage-hero.webp':diamond?'assets/diamond-campaign.webp':'assets/hero.webp';$('#cinema-title').textContent=heritage?'A legacy of light':diamond?'The diamond study':'The maison film';motionVideos.forEach(v=>v.pause());showDialog('#film-dialog');cinema.play().catch(()=>{});}
$('#film-dialog')?.addEventListener('close',()=>{cinema?.pause();resumeVisibleFilms()});
$$('dialog').forEach(d=>d.addEventListener('close',()=>setTimeout(resumeVisibleFilms,0)));
new MutationObserver(()=>{if(document.querySelector('dialog[open]'))motionVideos.forEach(v=>v.pause());else resumeVisibleFilms()}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
document.addEventListener('visibilitychange',()=>{if(document.hidden){motionVideos.forEach(v=>v.pause());cinema?.pause()}else resumeVisibleFilms()});
reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches)motionVideos.forEach(v=>v.pause());else resumeVisibleFilms()});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.toggleVideo){const v=document.getElementById(b.dataset.toggleVideo);if(!v)return;if(v.paused){v.dataset.userPaused='false';playMotion(v)}else{v.dataset.userPaused='true';v.pause()}}else if(b.dataset.film)openFilm(b.dataset.film);else if(b.dataset.light){$('#salon-stage')?.classList.toggle('moonlight',b.dataset.light==='cool');$$('[data-light]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b))})}});
let progressFrame=0;function updateReadingProgress(){const bar=$('.reading-progress');if(!bar)return;const distance=document.documentElement.scrollHeight-innerHeight;bar.style.transform=`scaleX(${distance>0?Math.max(0,Math.min(1,scrollY/distance)):0})`;progressFrame=0}window.addEventListener('scroll',()=>{if(!progressFrame)progressFrame=requestAnimationFrame(updateReadingProgress)},{passive:true});updateReadingProgress();
if(matchMedia('(hover:hover) and (pointer:fine)').matches){const stage=$('#salon-stage');stage?.addEventListener('pointermove',e=>{if(reducedMotion.matches)return;const r=stage.getBoundingClientRect();stage.style.setProperty('--glow-x',`${(e.clientX-r.left)/r.width*100}%`);stage.style.setProperty('--glow-y',`${(e.clientY-r.top)/r.height*100}%`)});$$('.salon-products>button').forEach(card=>{card.addEventListener('pointermove',e=>{if(reducedMotion.matches)return;const r=card.getBoundingClientRect();card.style.transform=`perspective(1000px) rotateX(${((e.clientY-r.top)/r.height-.5)*-3}deg) rotateY(${((e.clientX-r.left)/r.width-.5)*3}deg)`});card.addEventListener('pointerleave',()=>card.style.transform='')})}

// an accessible revolving gallery: controls remain available with reduced motion.
const orbitImages=[
  { image: 'images/0930fca6981d3c6935509faaa7ee5f23.jpg.jpeg', name: 'Vision 1', category: 'Alankar Jewellery' },
  { image: 'images/0cbf8dafb86d6d4851ba7cbbb28367ff.jpg.jpeg', name: 'Vision 2', category: 'Alankar Jewellery' },
  { image: 'images/18ca5974ff4136f2d5270b38972aace0.jpg.jpeg', name: 'Vision 3', category: 'Alankar Jewellery' },
  { image: 'images/21132d6ee3d88ab963b7bb84d21850fb.jpg.jpeg', name: 'Vision 4', category: 'Alankar Jewellery' },
  { image: 'images/4d2bf09f899d5ee7581065d8962fb036.jpg.jpeg', name: 'Vision 5', category: 'Alankar Jewellery' },
  { image: 'images/535d8ad98aed2b31e8d9c76820191d0d.jpg.jpeg', name: 'Vision 6', category: 'Alankar Jewellery' },
  { image: 'images/5871feb16fc62ec7859c8c1a0510e5be.jpg.jpeg', name: 'Vision 7', category: 'Alankar Jewellery' },
  { image: 'images/61a058d12e6b757fd888f6fa470c7349.jpg.jpeg', name: 'Vision 8', category: 'Alankar Jewellery' },
  { image: 'images/701a9abbb87a021731bee406c574099a.jpg.jpeg', name: 'Vision 9', category: 'Alankar Jewellery' },
  { image: 'images/7518849f48f3603fbb493d4aed50fb8b.jpg.jpeg', name: 'Vision 10', category: 'Alankar Jewellery' }
];
let orbitIndex=0,orbitPaused=reducedMotion.matches,orbitTimer;
const orbit=document.getElementById('jewel-orbit');
if (orbit) {
  orbit.innerHTML=orbitImages.map((p,i)=>`<button class="orbit-jewel" aria-label="Discover ${p.name}"><img src="${p.image}" alt="${p.name}" loading="lazy"><span>${p.name}<small>${p.category}</small></span></button>`).join('');
  function renderOrbit(){[...orbit.children].forEach((el,i)=>{let offset=(i-orbitIndex+orbitImages.length)%orbitImages.length;if(offset>orbitImages.length/2)offset-=orbitImages.length;el.style.setProperty('--offset',offset);el.style.setProperty('--abs',Math.abs(offset));el.style.zIndex=10-Math.abs(offset);el.classList.toggle('orbit-hidden',Math.abs(offset)>2);el.inert=Math.abs(offset)>2;el.setAttribute('aria-hidden',String(Math.abs(offset)>2))});$('#orbit-caption').textContent=String(orbitIndex+1).padStart(2,'0')+' / 27 — '+orbitImages[orbitIndex].name;$('#orbit-pause').textContent=orbitPaused?'Play rotation':'Pause rotation';$('#orbit-pause').setAttribute('aria-pressed',String(orbitPaused))}
  function moveOrbit(step){orbitIndex=(orbitIndex+step+orbitImages.length)%orbitImages.length;renderOrbit()}
  function scheduleOrbit(){clearInterval(orbitTimer);if(!orbitPaused&&!document.hidden)orbitTimer=setInterval(()=>{if(!orbit.matches(':hover')&&!orbit.contains(document.activeElement)&&!document.querySelector('dialog[open]')&&orbit.getBoundingClientRect().bottom>0&&orbit.getBoundingClientRect().top<innerHeight)moveOrbit(1)},500)}
  $('#orbit-prev').addEventListener('click',()=>{moveOrbit(-1);scheduleOrbit()});$('#orbit-next').addEventListener('click',()=>{moveOrbit(1);scheduleOrbit()});$('#orbit-pause').addEventListener('click',()=>{orbitPaused=!orbitPaused;renderOrbit();scheduleOrbit()});
  reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches)orbitPaused=true;renderOrbit();scheduleOrbit()});document.addEventListener('visibilitychange',scheduleOrbit);renderOrbit();scheduleOrbit();
}
window.addEventListener('pageshow',()=>$('#header').classList.toggle('scrolled',scrollY>30));

// Gold & Silver SIP Calculator
const sipRoot = $('#sip');
if (sipRoot) {
  const sipMetals = {
    gold24: { label: '24K Gold (999)', rate: 12650 },
    gold22: { label: '22K Gold (916)', rate: 11595 },
    gold18: { label: '18K Gold (750)', rate: 9490 },
    gold9: { label: '9K Gold (375)', rate: 6374 },
    silver: { label: 'Fine Silver (999)', rate: 235 }
  };
  let sipMetal = 'gold24', sipTenure = 11, sipAmount = 5000, sipRate = sipMetals.gold24.rate;
  const amountInput = $('#sip-amount-input'), amountRange = $('#sip-amount-range'), rateInput = $('#sip-rate-input');

  function renderSip() {
    const invested = sipAmount * sipTenure;
    const bonus = sipTenure === 11 ? sipAmount : 0;
    const total = invested + bonus;
    const grams = sipRate > 0 ? total / sipRate : 0;
    $('#sip-grams').textContent = `${grams.toFixed(3)} g`;
    $('#sip-metal-note').textContent = `of ${sipMetals[sipMetal].label} at ${money(sipRate)}/g`;
    $('#sip-invested').textContent = money(invested);
    $('#sip-bonus').textContent = `+ ${money(bonus)}`;
    $('#sip-bonus-row').hidden = bonus === 0;
    $('#sip-total').textContent = money(total);
    $$('[data-sip-metal]').forEach(b => {
      const active = b.dataset.sipMetal === sipMetal;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    $$('[data-rate-metal]').forEach(b => {
      const active = b.dataset.rateMetal === sipMetal;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    $$('[data-sip-tenure]').forEach(b => {
      const active = Number(b.dataset.sipTenure) === sipTenure;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    $$('[data-sip-amount]').forEach(b => b.classList.toggle('active', Number(b.dataset.sipAmount) === sipAmount));
  }

  function setSipAmount(val) {
    const n = Math.max(1000, Math.min(100000, Math.round((Number(val) || 1000) / 500) * 500));
    sipAmount = n;
    amountInput.value = n;
    amountRange.value = n;
    renderSip();
  }

  sipRoot.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.sipMetal && sipMetals[btn.dataset.sipMetal]) {
      sipMetal = btn.dataset.sipMetal;
      sipRate = sipMetals[sipMetal].rate;
      rateInput.value = sipRate;
      renderSip();
    } else if (btn.dataset.rateMetal && sipMetals[btn.dataset.rateMetal]) {
      sipMetal = btn.dataset.rateMetal;
      sipRate = sipMetals[sipMetal].rate;
      rateInput.value = sipRate;
      renderSip();
    } else if (btn.dataset.sipTenure) {
      sipTenure = Number(btn.dataset.sipTenure);
      renderSip();
    } else if (btn.dataset.sipAmount) {
      setSipAmount(btn.dataset.sipAmount);
    } else if (btn.id === 'download-sip') {
      const invested = sipAmount * sipTenure, bonus = sipTenure === 11 ? sipAmount : 0, total = invested + bonus;
      const grams = sipRate > 0 ? (total / sipRate).toFixed(3) : '0.000';
      const lines = [
        'Alankar Jewellery — Gold & Silver SIP Plan (Illustrative)',
        '',
        `Metal: ${sipMetals[sipMetal].label}`,
        `Indicative rate: ${money(sipRate)} / gram`,
        `Monthly installment: ${money(sipAmount)}`,
        `Tenure: ${sipTenure === 11 ? '11+1 Months (12th month bonus)' : sipTenure + ' Months'}`,
        `Your total contribution: ${money(invested)}`,
        ...(bonus ? [`Maison bonus (12th month): ${money(bonus)}`] : []),
        `Total redemption value: ${money(total)}`,
        `Estimated accumulated weight: ${grams} g`,
        '',
        'Illustrative plan only. Final weight is allocated at prevailing bullion rates on each installment date.'
      ];
      const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'Alankar-Jewellery-SIP-plan.txt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Your SIP plan has been downloaded');
    }
  });

  amountRange.addEventListener('input', () => {
    sipAmount = Number(amountRange.value);
    amountInput.value = sipAmount;
    renderSip();
  });
  amountInput.addEventListener('change', () => setSipAmount(amountInput.value));
  rateInput.addEventListener('input', () => {
    const r = Number(rateInput.value);
    if (r > 0) { sipRate = r; renderSip(); }
  });
  document.addEventListener('alankar:rates', e => {
    const map = e.detail || {};
    for (const k of Object.keys(sipMetals)) {
      if (map[k] > 0) sipMetals[k].rate = map[k];
    }
    sipRate = sipMetals[sipMetal].rate;
    rateInput.value = sipRate;
    renderSip();
  });
  renderSip();
}

// Sticky live Gold & Silver rate card
let publicSettingsPromise = null;
function fetchPublicSettings() {
  if (!publicSettingsPromise) {
    publicSettingsPromise = fetch('/api/settings/public', { credentials: 'same-origin', cache: 'no-store' })
      .then(res => (res.ok ? res.json().catch(() => null) : null))
      .then(sData => {
        const rawMax = sData?.orders?.maxQtyPerItem;
        if (Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 20) {
          maxQtyPerItem = rawMax;
        }
        return sData;
      })
      .catch(() => null);
  }
  return publicSettingsPromise;
}
fetchPublicSettings();

(async () => {
  const header = $('#header');
  if (!header) return;
  const sData = await fetchPublicSettings();
  const sf = sData && sData.storefront;
  const enabled = Boolean(sf && sf.announcementEnabled === true);
  const text = sf && typeof sf.announcementText === 'string' ? sf.announcementText.trim() : '';
  const rawLabel = sf && typeof sf.announcementLinkLabel === 'string' ? sf.announcementLinkLabel.trim() : '';
  const rawUrl = sf && typeof sf.announcementLinkUrl === 'string' ? sf.announcementLinkUrl.trim() : '/collections.html';
  const safeUrl = rawUrl && (rawUrl.startsWith('/') || rawUrl.startsWith('#') || rawUrl.startsWith('https://') || rawUrl.startsWith('http://') || /^[A-Za-z0-9_.\-/]+(?:\?[A-Za-z0-9_=&\-]+)?(?:#[A-Za-z0-9_\-]+)?$/.test(rawUrl)) ? rawUrl : '';
  let bar = document.getElementById('store-announcement');
  if (enabled && text) {
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'store-announcement';
      bar.className = 'store-announcement';
      bar.setAttribute('role', 'status');
      header.parentNode?.insertBefore(bar, header);
    }
    bar.replaceChildren();
    const msgSpan = document.createElement('span');
    msgSpan.className = 'store-announcement-text';
    msgSpan.textContent = text;
    bar.appendChild(msgSpan);
    if (safeUrl) {
      const linkEl = document.createElement('a');
      linkEl.className = 'store-announcement-link';
      linkEl.href = safeUrl;
      linkEl.textContent = rawLabel || 'EXPLORE';
      bar.appendChild(linkEl);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'store-announcement-close';
    closeBtn.setAttribute('aria-label', 'Dismiss announcement');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => { bar.hidden = true; });
    bar.appendChild(closeBtn);
    bar.hidden = false;
  } else if (bar) {
    bar.replaceChildren();
    bar.hidden = true;
  }
})();

const stickyRateCard = $('#sticky-rate-card');
const rateBoard = $('.rate-board');
if (stickyRateCard || rateBoard) {
  const goldTiers = [
    { label: 'Gold 24K (999)', price: '₹12,650' },
    { label: 'Gold 22K (916)', price: '₹11,595' },
    { label: 'Gold 18K (750)', price: '₹9,490' },
    { label: 'Gold 9K (375)', price: '₹6,374' }
  ];
  let tierIdx = 0;
  const renderStickyRate = () => {
    const lbl = $('#sticky-gold-label');
    const val = $('#sticky-gold-value');
    if (lbl) lbl.textContent = goldTiers[tierIdx].label;
    if (val) val.innerHTML = `${goldTiers[tierIdx].price}<span>/gm</span>`;
  };
  $('#sticky-rate-prev')?.addEventListener('click', () => {
    tierIdx = (tierIdx - 1 + goldTiers.length) % goldTiers.length;
    renderStickyRate();
  });
  $('#sticky-rate-next')?.addEventListener('click', () => {
    tierIdx = (tierIdx + 1) % goldTiers.length;
    renderStickyRate();
  });
  $('#sticky-rate-toggle')?.addEventListener('click', e => {
    if (!stickyRateCard) return;
    const collapsed = stickyRateCard.classList.toggle('collapsed');
    e.currentTarget.textContent = collapsed ? '+' : '−';
    e.currentTarget.setAttribute('aria-expanded', String(!collapsed));
    e.currentTarget.setAttribute('aria-label', collapsed ? 'Expand rate card' : 'Minimize rate card');
  });

  const setLiveRatesVisible = visible => {
    if (stickyRateCard) stickyRateCard.hidden = !visible;
    if (rateBoard) rateBoard.hidden = !visible;
  };
  // Hide briefly while checking public storefront settings to avoid a flash when disabled
  setLiveRatesVisible(false);

  // Check showLiveRates setting, then sync live rates from /api/rates when enabled
  (async () => {
    let showLiveRates = true;
    try {
      const sData = await fetchPublicSettings();
      if (sData && sData.storefront && typeof sData.storefront.showLiveRates === 'boolean') {
        showLiveRates = sData.storefront.showLiveRates;
      }
    } catch {
      showLiveRates = true;
    }

    if (!showLiveRates) {
      setLiveRatesVisible(false);
      return;
    }

    setLiveRatesVisible(true);
    try {
      const res = await fetch('/api/rates');
      if (!res.ok) return;
      const data = await res.json();
      const r = data?.rates;
      if (!r || !r.gold24 || !r.silver) return;

      const map = {
        gold24: r.gold24,
        gold22: r.gold22,
        gold18: r.gold18,
        gold9: r.gold9,
        silver: r.silver
      };

      // Update rate board cards
      $$('.rate-card[data-rate-metal]').forEach(card => {
        const key = card.dataset.rateMetal;
        if (map[key]) {
          const valEl = card.querySelector('.rate-value');
          if (valEl) valEl.innerHTML = `${money(map[key])}<span>/gm</span>`;
        }
      });
      const boardNote = $('.rate-board-head small');
      if (boardNote) boardNote.textContent = 'Live spot rates (GoldAPI) · per gram (INR)';

      // Update sticky rate card
      goldTiers[0].price = money(r.gold24);
      goldTiers[1].price = money(r.gold22);
      goldTiers[2].price = money(r.gold18);
      goldTiers[3].price = money(r.gold9);
      const silverEl = $('#sticky-silver-value');
      if (silverEl) silverEl.innerHTML = `${money(r.silver)}<span>/gm</span>`;
      renderStickyRate();

      // Notify SIP calculator if present
      document.dispatchEvent(new CustomEvent('alankar:rates', { detail: map }));
    } catch {
      // Keep indicative fallback rates when /api/rates is unavailable locally
    }
  })();
}

// Simplified Homepage Content Manager (3 sections)
if (document.getElementById('home') && document.getElementById('maison')) {
  const safeHcUrl = raw => {
    if (typeof raw !== 'string') return '#signature';
    const s = raw.trim();
    if (!s || s.includes('..') || s.includes('\\')) return '#signature';
    const lower = s.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) return '#signature';
    if (s.startsWith('#') || (s.startsWith('/') && !s.startsWith('//')) || /^[A-Za-z0-9_-]+\.html(?:[?#].*)?$/.test(s) || /^https?:\/\//.test(s)) return s;
    return '#signature';
  };
  const safeHcImg = (raw, fallback) => {
    if (typeof raw !== 'string') return fallback;
    const s = raw.trim();
    if (!s || s.includes('..') || s.includes('\\')) return fallback;
    if (/^(\/uploads\/jewellery\/[a-f0-9]{32}\.(webp|png|jpg|jpeg)|\/?(assets|images)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/.test(s)) return s;
    return fallback;
  };
  const safeHcVideo = (raw, fallback) => {
    if (typeof raw !== 'string') return fallback;
    const s = raw.trim();
    if (!s || s.includes('..') || s.includes('\\')) return fallback;
    if (/^(\/uploads\/videos\/[a-f0-9]{32}\.(mp4|webm)|\/?assets\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.(mp4|webm))$/.test(s)) return s;
    return fallback;
  };
  const navigateHcUrl = raw => {
    const target = safeHcUrl(raw);
    if (target.startsWith('#')) {
      if (target === '#finder') { openFinder(); return; }
      const el = document.querySelector(target);
      if (el) { el.scrollIntoView({ behavior: 'smooth' }); return; }
    }
    window.location.href = target;
  };

  (async () => {
    try {
      const res = await fetch('/api/homepage-content', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const payload = await res.json().catch(() => null);
      const secs = payload && payload.sections;
      if (!secs || typeof secs !== 'object') return;

      // 1. hero_banner -> #home
      if (secs.hero_banner && typeof secs.hero_banner === 'object') {
        const home = $('#home');
        const hb = secs.hero_banner;
        if (home) {
          const allSlides = Array.isArray(hb.slides) ? hb.slides : [];
          const slides = allSlides
            .filter(s => s && typeof s === 'object' && s.enabled !== false)
            .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
            .slice(0, 3);
          const hasSavedSlides = allSlides.length > 0;
          if (hb.enabled === false || (hasSavedSlides && slides.length === 0)) {
            home.hidden = true;
          } else {
            home.hidden = false;
            if (slides.length) {
              const heroImg = home.querySelector('.hero-image');
              const heroFilm = home.querySelector('#hero-film');
              const filmToggle = home.querySelector('.film-toggle');
              const heroH1 = home.querySelector('.hero-copy h1');
              const heroSub = home.querySelector('.hero-copy > p:not(.eyebrow)');
              const heroBtn = home.querySelector('.hero-cta .button.ivory');

              const useBgVideo = hb.backgroundVideoEnabled !== false;
              const bgVideoUrl = safeHcVideo(hb.backgroundVideoUrl, 'assets/alankar-showroom.mp4');

              if (useBgVideo) {
                home.classList.remove('cms-image-mode');
                if (heroFilm) {
                  heroFilm.hidden = false;
                  delete heroFilm.dataset.userPaused;
                  if (heroFilm.dataset.src !== bgVideoUrl) {
                    heroFilm.dataset.src = bgVideoUrl;
                    heroFilm.removeAttribute('src');
                    heroFilm.classList.remove('ready');
                  }
                  if (typeof resumeVisibleFilms === 'function') resumeVisibleFilms();
                }
                if (filmToggle) {
                  filmToggle.hidden = false;
                  filmToggle.disabled = false;
                }
              } else {
                home.classList.add('cms-image-mode');
                if (heroFilm) {
                  try { heroFilm.pause(); } catch {}
                  heroFilm.dataset.userPaused = 'true';
                  heroFilm.hidden = true;
                }
                if (filmToggle) {
                  filmToggle.hidden = true;
                  filmToggle.disabled = true;
                }
              }

              const applySlide = idx => {
                const s = slides[idx] || slides[0];
                if (heroImg && s.image) {
                  heroImg.src = safeHcImg(s.image, 'assets/alankar-showroom.webp');
                  if (s.heading && s.heading.trim()) heroImg.alt = s.heading.trim();
                }
                if (heroH1 && s.heading && s.heading.trim()) heroH1.textContent = s.heading.trim();
                if (heroSub && typeof s.subtitle === 'string' && s.subtitle.trim()) heroSub.textContent = s.subtitle.trim();
                if (heroBtn) {
                  if (s.buttonLabel && s.buttonLabel.trim()) heroBtn.textContent = s.buttonLabel.trim();
                  if (s.buttonUrl && s.buttonUrl.trim()) {
                    const dest = safeHcUrl(s.buttonUrl);
                    heroBtn.setAttribute('href', dest);
                    heroBtn.onclick = dest.startsWith('#') ? e => { e.preventDefault(); navigateHcUrl(dest); } : null;
                  }
                }
                home.querySelectorAll('.hero-cms-dots button').forEach((b, i) => {
                  b.classList.toggle('active', i === idx);
                  b.setAttribute('aria-pressed', String(i === idx));
                });
              };
              applySlide(0);
              if (slides.length > 1) {
                const bottom = home.querySelector('.hero-bottom');
                if (bottom && !bottom.querySelector('.hero-cms-dots')) {
                  const dots = document.createElement('div');
                  dots.className = 'hero-cms-dots';
                  dots.setAttribute('aria-label', 'Hero slides');
                  slides.forEach((_, i) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    if (i === 0) btn.className = 'active';
                    btn.setAttribute('aria-label', `Slide ${i + 1}`);
                    btn.setAttribute('aria-pressed', String(i === 0));
                    btn.addEventListener('click', () => applySlide(i));
                    dots.appendChild(btn);
                  });
                  bottom.insertBefore(dots, bottom.querySelector('.film-toggle'));
                }
              }
            }
          }
        }
      }

      // 2. weave_of_the_month -> #maison
      if (secs.weave_of_the_month && typeof secs.weave_of_the_month === 'object') {
        const maison = $('#maison');
        const w = secs.weave_of_the_month;
        if (maison) {
          maison.hidden = w.enabled === false;
          const img = maison.querySelector('.maison-photo img');
          if (img && w.image) img.src = safeHcImg(w.image, 'assets/hero.webp');
          const copy = maison.querySelector('.maison-copy');
          if (copy) {
            const eye = copy.querySelector('.eyebrow');
            const h2 = copy.querySelector('h2');
            const desc = copy.querySelector('p:not(.eyebrow)');
            const btn = copy.querySelector('.button');
            if (eye && w.weaveName && w.weaveName.trim()) eye.textContent = w.weaveName.trim();
            if (h2 && w.heading && w.heading.trim()) h2.textContent = w.heading.trim();
            if (desc && w.description && w.description.trim()) desc.textContent = w.description.trim();
            if (btn) {
              if (w.buttonLabel && w.buttonLabel.trim()) btn.textContent = w.buttonLabel.trim();
              if (w.buttonUrl && w.buttonUrl.trim()) {
                btn.removeAttribute('data-open');
                btn.onclick = () => navigateHcUrl(w.buttonUrl);
              }
            }
          }
        }
      }

      // 3. seasonal_highlight -> .spotlight
      if (secs.seasonal_highlight && typeof secs.seasonal_highlight === 'object') {
        const spot = $('.spotlight');
        const sh = secs.seasonal_highlight;
        if (spot) {
          spot.hidden = sh.enabled === false;
          const img = spot.querySelector('.spotlight-image img');
          if (img && sh.image) img.src = safeHcImg(sh.image, 'assets/ring.webp');
          const copy = spot.querySelector('.spotlight-copy');
          if (copy) {
            const h2 = copy.querySelector('h2');
            const desc = copy.querySelector('p:not(.eyebrow)');
            const btn = copy.querySelector('.underline-button');
            if (h2 && sh.title && sh.title.trim()) h2.textContent = sh.title.trim();
            if (desc && sh.description && sh.description.trim()) desc.textContent = sh.description.trim();
            if (btn) {
              if (sh.buttonLabel && sh.buttonLabel.trim()) btn.textContent = sh.buttonLabel.trim();
              if (sh.buttonUrl && sh.buttonUrl.trim()) {
                btn.removeAttribute('data-product');
                btn.onclick = () => navigateHcUrl(sh.buttonUrl);
              }
            }
          }
        }
      }
    } catch {
      // Keep static homepage content untouched when /api/homepage-content fails
    }
  })();
}

