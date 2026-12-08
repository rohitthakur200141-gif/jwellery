'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const products=[
{id:'solene',name:'Solène',category:'rings',price:48500,image:'assets/ring.webp',material:'Sculptural gold · Pear-cut diamond',tag:'The signature',gem:'diamond',description:'A fluid silhouette in warm yellow gold, meeting a single pear-shaped point of light. Bold enough to stand alone. Effortless enough for every day.',finish:'Yellow gold',detail:'Sculptural diamond ring',sizes:['10','12','14','16','18']},
{id:'verdant',name:'Verdant',category:'necklaces',price:62500,image:'assets/necklace.webp',material:'Emerald pendant · Diamond halo',tag:'A touch of colour',gem:'emerald',description:'A deep green centre, framed by a delicate constellation of light. The Verdant pendant brings a little colour to the pieces you never want to take off.',finish:'Yellow gold',detail:'Emerald halo pendant',sizes:['One size']},
{id:'lumiere',name:'Lumière',category:'earrings',price:38900,image:'assets/earrings.webp',material:'Sculptural drops · Gold & diamond',tag:'After hours, and always',gem:'diamond',description:'Soft curves, warm gold and a shimmer that moves with you. Sculptural drops that make the simplest moments feel a little more dressed up.',finish:'Yellow gold',detail:'Diamond drop earrings',sizes:['One size']},
{id:'ÉÉternelle',name:'ÉÉternelle',category:'rings',price:285000,image:'assets/diamond-campaign.webp',material:'Platinum · Emerald-cut diamond',tag:'High jewellery',gem:'diamond',high:true,description:'Architectural lines. a mesmerising hall of light. An emerald-cut diamond takes centre stage in a sculptural platinum setting, designed to hold a moment forever.',finish:'Platinum',detail:'Emerald-cut diamond solitaire',sizes:['10','12','14','16','18']},
{id:'celeste',name:'Céleste',category:'necklaces',price:425000,image:'assets/diamond-necklace.webp',material:'Platinum · Diamond rivière',tag:'The diamond salon',gem:'diamond',high:true,description:'A luminous procession of pear and marquise silhouettes, following the neckline like a constellation. An expressive diamond rivière imagined for your most extraordinary evenings.',finish:'Platinum',detail:'Diamond rivière necklace',sizes:['One size']},
{id:'infinite',name:'Infinite',category:'bracelets',price:185000,image:'assets/diamond-bracelet.webp',material:'Platinum · Diamond tennis bracelet',tag:'Endless light',gem:'diamond',high:true,description:'A continuous ribbon of light, brought together in a delicate platinum setting. Beautiful on its own. Unforgettable alongside the pieces that tell your story.',finish:'Platinum',detail:'Diamond tennis bracelet',sizes:['One size']}
,
];
const matchesCategory=(p,c)=>c==='all'||(c==='diamonds'?p.high===true:p.category===c);
const money=n=>'₹'+Number(n||0).toLocaleString('en-IN');
const escHtml=t=>{const d=document.createElement('div');d.textContent=String(t??'');return d.innerHTML};
let saved=new Set(),bag=[];let activeCategory='all',catalogCategory='all',catalogMode='all',currentProduct=null,chosenSize='',finderStep=0,finderAnswers=[],toastTimer;
function loadSavedAndBag(){try{const s=JSON.parse(localStorage.getItem('AURIELLE-favourites')||'[]');if(Array.isArray(s))saved=new Set(s.filter(id=>products.some(p=>p.id===id)));const b=JSON.parse(localStorage.getItem('AURIELLE-bag')||'[]');if(Array.isArray(b))bag=b.filter(x=>products.some(p=>p.id===x.id&&p.sizes.includes(x.size))&&Number.isInteger(x.qty)&&x.qty>0&&x.qty<=10)}catch{}}
loadSavedAndBag();
function emitStorefrontChange(){try{document.dispatchEvent(new CustomEvent('alankar:storefront-updated'))}catch{}}
function normalizeStorefrontProduct(raw){if(!raw||typeof raw.id!=='string'||!raw.id)return null;const effPrice=Number(raw.discountPrice!=null?raw.discountPrice:raw.price)||0;return{id:raw.id,name:raw.name||raw.id,category:raw.category||'rings',price:effPrice,image:raw.image||'assets/alankar-emblem.png',material:raw.material||raw.finish||'',tag:raw.tag||'Curated edit',gem:raw.gem||'',high:Boolean(raw.high),description:raw.description||'',finish:raw.finish||'Yellow gold',detail:raw.detail||raw.material||raw.name||'',sizes:Array.isArray(raw.sizes)&&raw.sizes.length?raw.sizes:['One size']}}
function mergeStorefrontProducts(items){if(!Array.isArray(items))return;for(const raw of items){const norm=normalizeStorefrontProduct(raw);if(!norm)continue;if(!products.some(p=>p.id===norm.id))products.push(norm)}}
function persist(){try{localStorage.setItem('AURIELLE-favourites',JSON.stringify([...saved]));localStorage.setItem('AURIELLE-bag',JSON.stringify(bag))}catch{}emitStorefrontChange()}
function toast(t){const el=$('.toast');if(!el)return;el.textContent=t;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2600)}
function updateCounts(){for(const [sel,count]of[['#saved-count',saved.size],['#bag-count',bag.reduce((n,x)=>n+x.qty,0)]]){const el=$(sel);if(el){el.textContent=count;el.hidden=!count}}}
function productCards(list){return list.map(p=>`<article class="product-card"><div class="product-image ${p.id==='ÉÉternelle'?'obsidian-product':''}"><button class="product-open" data-product="${escHtml(p.id)}" aria-label="View ${escHtml(p.name)} ${escHtml(p.detail)}"><img src="${escHtml(p.image)}" alt="${escHtml(p.detail)}" loading="lazy" onerror="this.src='assets/alankar-emblem.png'"></button><span class="product-tag">${escHtml(p.tag)}</span><button class="save-button ${saved.has(p.id)?'saved':''}" data-save="${escHtml(p.id)}" aria-label="${saved.has(p.id)?'Remove':'Save'} ${escHtml(p.name)} ${saved.has(p.id)?'from':'to'} favourites" aria-pressed="${saved.has(p.id)}"><svg><use href="#i-heart"/></svg></button><button class="quick-view" data-product="${escHtml(p.id)}">Discover the piece</button></div><div class="product-info"><div class="product-info-top"><h3><button data-product="${escHtml(p.id)}">${escHtml(p.name)}</button></h3><span class="product-price">${money(p.price)}</span></div><p class="product-description">${escHtml(p.material)}</p><span class="metal-dot ${p.finish==='Platinum'?'platinum':''}" title="${escHtml(p.finish)}" aria-label="${escHtml(p.finish)}"></span></div></article>`).join('')}
function renderSignature(){if(!$('#signature-grid'))return;const list=products.filter(p=>matchesCategory(p,activeCategory));$('#signature-grid').innerHTML=productCards(list);$('#product-count').textContent=`${list.length} signature ${list.length===1?'piece':'pieces'}`;$$('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===activeCategory);b.setAttribute('aria-pressed',String(b.dataset.tab===activeCategory))})}
function closeMenu(){const menu=$('#mobile-menu'),tgl=$('#menu-toggle');if(!menu||!tgl)return;menu.hidden=true;tgl.setAttribute('aria-expanded','false');tgl.setAttribute('aria-label','Open navigation');document.body.classList.remove('menu-open')}
function showDialog(id){closeMenu();$$('dialog[open]').forEach(d=>d.close());$(id)?.showModal()}
function renderCatalog(){if(!$('#catalog-grid'))return;const q=($('#catalog-search')?.value||'').toLowerCase().trim();let list=products.filter(p=>(catalogMode!=='favourites'||saved.has(p.id))&&matchesCategory(p,catalogCategory)&&`${p.name} ${p.category} ${p.material} ${p.description}`.toLowerCase().includes(q));const sort=$('#sort-products')?.value||'featured';if(sort==='price-low')list.sort((a,b)=>a.price-b.price);if(sort==='price-high')list.sort((a,b)=>b.price-a.price);$('#catalog-grid').innerHTML=productCards(list);$('#catalog-empty').hidden=list.length!==0;$('#empty-copy').textContent=catalogMode==='favourites'&&!saved.size?'Tap the heart on any piece to keep it here.':'No pieces match this search. Try A different name or collection.';$$('[data-filter]').forEach(b=>{const active=b.dataset.filter===catalogCategory;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))})}
function openCatalog(category='all',mode='all'){catalogCategory=category;catalogMode=mode;if($('#catalog-search'))$('#catalog-search').value='';if($('#sort-products'))$('#sort-products').value='featured';if($('#catalog-title'))$('#catalog-title').innerHTML=mode==='favourites'?'Your <em>favourites.</em>':'Find your <em>favourite.</em>';renderCatalog();showDialog('#catalog-dialog')}
function toggleSaved(id){if(!products.some(p=>p.id===id))return;const had=saved.has(id);had?saved.delete(id):saved.add(id);persist();updateCounts();renderSignature();renderCatalog();$$(`[data-save="${id}"]`).forEach(b=>{b.classList.toggle('saved',!had);b.setAttribute('aria-pressed',String(!had));b.setAttribute('aria-label',`${had?'Save':'Remove'} ${products.find(p=>p.id===id).name} ${had?'to':'from'} favourites`)});toast(had?'Removed from your favourites':'Saved to your favourites')}
function openProduct(id){const p=products.find(p=>p.id===id);if(!p||!$('#product-detail'))return;currentProduct=id;chosenSize=p.sizes[0];$('#product-detail').innerHTML=`<div class="product-detail-layout"><div class="detail-image ${p.id==='ÉÉternelle'?'obsidian-product':''}"><img src="${escHtml(p.image)}" alt="${escHtml(p.detail)}" onerror="this.src='assets/alankar-emblem.png'"><span>The Alankar Jewellery signature / ${escHtml(p.category)}</span></div><div class="detail-copy"><p class="eyebrow">${escHtml(p.tag)}</p><h2>${escHtml(p.name)}</h2><p class="detail-material">${escHtml(p.material)}</p><p class="detail-price">${money(p.price)}</p><p class="detail-description">${escHtml(p.description)}</p><div class="detail-meta"><span><span class="metal-dot ${p.finish==='Platinum'?'platinum':''}"></span>${escHtml(p.finish)}</span><span>${p.category==='rings'?'Ring':p.category==='necklaces'?(p.high?'Necklace':'Pendant'):p.category==='bracelets'?'Bracelet':'Pair'}</span></div>${p.category==='rings'?`<span class="detail-size">Choose your ring size (India)</span><div class="size-options">${p.sizes.map((s,i)=>`<button data-size="${escHtml(s)}" class="${i===0?'selected':''}" aria-pressed="${i===0}">${escHtml(s)}</button>`).join('')}</div><button class="size-help" id="size-help">How do I choose a size?</button><p id="size-note" class="detail-note" hidden>Use the size of a ring that fits the same finger, or have your finger measured by a jeweller. The sizes shown are illustrative and should be confirmed before ordering.</p>`:'<p class="detail-size">One size</p>'}<div class="detail-actions"><button class="button dark" id="add-to-bag">add to selection</button><button class="detail-save ${saved.has(id)?'saved':''}" data-save="${escHtml(id)}" aria-label="${saved.has(id)?'Remove from':'Save to'} favourites" aria-pressed="${saved.has(id)}"><svg><use href="#i-heart"/></svg></button></div><p class="detail-note">Concept piece a Illustrative price and materials.<br>Explore and save your favourites. Online ordering is not connected.</p></div></div>`;showDialog('#product-dialog')}
function addToBag(){const p=products.find(p=>p.id===currentProduct);if(!p||!p.sizes.includes(chosenSize))return;const existing=bag.find(x=>x.id===p.id&&x.size===chosenSize);if(existing){if(existing.qty>=10){toast('You can select up to 10 of each piece.');return}existing.qty++}else bag.push({id:p.id,size:chosenSize,qty:1});persist();updateCounts();$('#add-to-bag').textContent='Added to your selection';setTimeout(()=>{const b=$('#add-to-bag');if(b)b.textContent='Add to selection'},1800);toast(`${p.name} added to your selection`)}
function renderBag(){const list=$('#bag-items'),summary=$('#bag-summary');if(!bag.length){list.innerHTML='<div class="empty-state"><svg><use href="#i-bag"/></svg><h3>Something beautiful<br>belongs here.</h3><p>Your selection is waiting for its first piece.</p><button class="button dark" data-open="catalog">Explore jewellery</button></div>';summary.innerHTML='';return}list.innerHTML=bag.map((x,i)=>{const p=products.find(p=>p.id===x.id);return `<article class="bag-item"><button data-product="${p.id}" aria-label="View ${p.name}"><img src="${p.image}" alt="${p.detail}"></button><div><h3>${p.name}</h3><p>${p.finish}${x.size!=='One size'?' a Size '+x.size:''}</p><p class="price">${money(p.price*x.qty)}</p><div class="bag-item-controls"><div class="quantity"><button data-quantity="${i}" data-delta="-1" aria-label="Decrease quantity of ${p.name}">−</button><span aria-label="Quantity">${x.qty}</span><button data-quantity="${i}" data-delta="1" aria-label="Increase quantity of ${p.name}">+</button></div><button class="remove-item" data-remove="${i}">Remove</button></div></div></article>`}).join('');const total=bag.reduce((sum,x)=>sum+products.find(p=>p.id===x.id).price*x.qty,0);summary.innerHTML=`<div class="bag-total"><span>Illustrative subtotal</span><strong>${money(total)}</strong></div><a class="button ivory" href="/checkout.html">Proceed to checkout</a><button class="button dark" id="download-selection">Download my selection</button><button class="button outline" data-open="catalog">Continue exploring</button><p class="bag-disclaimer">This is a concept collection. Download a list of your selected pieces; no order is placed and no payment is taken. Final availability, materials and pricing require confirmation.</p>`}
function openBag(){renderBag();showDialog('#bag-dialog')}
function changeQuantity(index,delta){const x=bag[index];if(!x)return;if(x.qty+delta>10){toast('You can select up to 10 of each piece.');return}x.qty+=delta;if(x.qty<=0)bag.splice(index,1);persist();updateCounts();renderBag()}
function downloadSelection(){if(!bag.length)return;const lines=['Alankar Jewellery — My jewellery selection','Concept products. Not an order or payment confirmation.',''];for(const x of bag){const p=products.find(p=>p.id===x.id);lines.push(`${p.name} — ${p.detail}`,`Finish: ${p.finish} | Size: ${x.size} | Quantity: ${x.qty}`,`Illustrative line total: ${money(p.price*x.qty)}`,'')}lines.push('Illustrative subtotal: '+money(bag.reduce((n,x)=>n+products.find(p=>p.id===x.id).price*x.qty,0)),'','availability, materials, final prices and fulfilment have not been confirmed.');const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='Alankar-Jewellery-my-selection.txt';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('Your selection has been downloaded')}
const finderQuestions=[{title:'What feels like <em>you?</em>',description:'Choose the mood you keep coming back to.',options:[['understated','Quiet confidence','Clean lines. Lasting presence.'],['colour','a little colour','a beautiful break from the expected.'],['radiant','A touch of drama','For the way you light up a room.']]},{title:'Which moment<br>are you <em>dressing for?</em>',description:'There is no wrong occasion. Including no occasion at all.',options:[['everyday','Everyday, elevated','The pieces you never put away.'],['celebration','a celebration','a moment worth remembering.'],['gift','a gift with meaning','For someone you know by heart.']]},{title:'Where do you<br>like your <em>sparkle?</em>',description:'Your favourite way to wear a little light.',options:[['rings','On my hands','a signature ring.'],['necklaces','Close to my heart','a pendant with personality.'],['earrings','Framing my face','The perfect finishing touch.']]}];
function renderFinder(){const el=$('#finder-content');if(finderStep<3){const q=finderQuestions[finderStep];el.innerHTML=`<p class="eyebrow">Find your signature / ${finderStep+1} of 3</p><div class="finder-progress">${[0,1,2].map(n=>`<span class="${n<=finderStep?'done':''}"></span>`).join('')}</div><h2>${q.title}</h2><p class="finder-description">${q.description}</p><div class="finder-options">${q.options.map(o=>`<button class="finder-option" data-answer="${o[0]}"><span>${o[1]}</span><small>${o[2]}</small></button>`).join('')}</div>${finderStep>0?'<button class="finder-back" data-finder-back>Previous question</button>':''}`;return}const candidates=products.filter(p=>p.category===finderAnswers[2]);const p=(finderAnswers[0]==='radiant'||finderAnswers[1]==='celebration'?candidates.find(p=>p.high):candidates.find(p=>!p.high))||candidates[0]||products[0];const mood={understated:'Your eye for clean lines',colour:'Your love of a little colour',radiant:'Your taste for a little drama'}[finderAnswers[0]];const moment={everyday:'an everyday signature',celebration:'a memorable occasion',gift:'a thoughtful gift'}[finderAnswers[1]];el.innerHTML=`<p class="eyebrow">A little intuition. A lovely match.</p><div class="finder-result"><img src="${p.image}" alt="${p.detail}"><div><h2>Your signature:<br><em>${p.name}.</em></h2><p>${mood} led us here. For ${moment}, start with this ${p.category==='rings'?'sculptural ring':p.category==='necklaces'?(p.high?'diamond rivière':'luminous pendant'):'pair of sculptural drops'}.</p><button class="button dark" data-product="${p.id}">Discover ${p.name}</button></div></div><button class="finder-back" data-restart-finder>Find another side of you</button>`}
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
else if(target.hasAttribute('data-remove')){bag.splice(Number(target.dataset.remove),1);persist();updateCounts();renderBag()}
else if(target.id==='download-selection')downloadSelection();
else if(target.id==='reset-search')openCatalog();
else if(target.dataset.answer){finderAnswers[finderStep]=target.dataset.answer;finderStep++;renderFinder();$('#finder-content h2').setAttribute('tabindex','-1');$('#finder-content h2').focus()}
else if(target.hasAttribute('data-finder-back')){finderStep--;renderFinder()}
else if(target.hasAttribute('data-restart-finder')){finderStep=0;finderAnswers=[];renderFinder()}
});
$('#catalog-search')?.addEventListener('input',renderCatalog);$('#sort-products')?.addEventListener('change',renderCatalog);
$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}));
$('#menu-toggle')?.addEventListener('click',()=>{const menu=$('#mobile-menu'),open=menu.hidden;menu.hidden=!open;$('#menu-toggle').setAttribute('aria-expanded',String(open));$('#menu-toggle').setAttribute('aria-label',open?'Close navigation':'Open navigation');document.body.classList.toggle('menu-open',open)});$$('#mobile-menu a').forEach(a=>a.addEventListener('click',closeMenu));document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});window.addEventListener('resize',()=>{if(innerWidth>1180)closeMenu()});window.addEventListener('scroll',()=>$('#header')?.classList.toggle('scrolled',scrollY>30),{passive:true});
if('IntersectionObserver'in window){const observer=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');observer.unobserve(e.target)}}),{threshold:.08});$$('.reveal').forEach(el=>observer.observe(el))}else $$('.reveal').forEach(el=>el.classList.add('in'));
if($('#year'))$('#year').textContent=new Date().getFullYear();renderSignature();updateCounts();
window.AlankarStorefront={productCards,mergeProducts:items=>{mergeStorefrontProducts(items);loadSavedAndBag();updateCounts()},syncStorage:()=>{loadSavedAndBag();updateCounts()},openProduct,openCatalog,toggleSaved,money,escHtml,matchesCategory};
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
const stickyRateCard = $('#sticky-rate-card');
if (stickyRateCard) {
  const goldTiers = [
    { label: 'Gold 24K (999)', price: '₹12,650' },
    { label: 'Gold 22K (916)', price: '₹11,595' },
    { label: 'Gold 18K (750)', price: '₹9,490' },
    { label: 'Gold 9K (375)', price: '₹6,374' }
  ];
  let tierIdx = 0;
  const renderStickyRate = () => {
    $('#sticky-gold-label').textContent = goldTiers[tierIdx].label;
    $('#sticky-gold-value').innerHTML = `${goldTiers[tierIdx].price}<span>/gm</span>`;
  };
  $('#sticky-rate-prev').addEventListener('click', () => {
    tierIdx = (tierIdx - 1 + goldTiers.length) % goldTiers.length;
    renderStickyRate();
  });
  $('#sticky-rate-next').addEventListener('click', () => {
    tierIdx = (tierIdx + 1) % goldTiers.length;
    renderStickyRate();
  });
  $('#sticky-rate-toggle').addEventListener('click', e => {
    const collapsed = stickyRateCard.classList.toggle('collapsed');
    e.currentTarget.textContent = collapsed ? '+' : '−';
    e.currentTarget.setAttribute('aria-expanded', String(!collapsed));
    e.currentTarget.setAttribute('aria-label', collapsed ? 'Expand rate card' : 'Minimize rate card');
  });

  // Sync live rates from /api/rates (GoldAPI.io via Vercel serverless function)
  (async () => {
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

