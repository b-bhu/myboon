const $ = id => document.getElementById(id);
const groups = ['On the wall','New','Trading'];
// Each demo owns its gestures and styles. The gallery owns browsing and review.
const entries = [
  ['BApps',1,'Tap the pencil beside grid and list to pin a market.','Five apps from the OPPO build. Market data captured on 31 December 2026. Destinations are previews.'],
  ['BActivity',1,'Compare sector turnover, open P27/SOL or jump to the feed.','Overview from 31 December 2026. The feed checks for new observations while visible.'],
  ['BCalendar',1,'Tap a release or search for CPI, payrolls or the Fed.','MyBoon calendar snapshot from 31 December 2026, India time.'],
  ['BStory2',1,'Pick a market and tap Act.','December 22 Zcash story with a 15-minute market chart.'],
  ['BStory',1,'Drag the Zcash chart to rewind the story.','Rewind to 20:00 UTC. What could you tell about the rally at that point?'],
  ['BMosaic',1,'Open a story and return to your spot.','Stories snapshot from 31 December 2026.'],
  ['Market chart',2,'Hold to inspect a value or pinch to zoom.','Switch between price, liquidity and prediction data. Use the compass to draw or open the standalone chart to try the optional resizable panel.','Standalone market chart','chart.html'],
  ['Direction Ticket',2,'Edit the entry or add TP / SL.','Depth percentages compare each price to the $150 midpoint. Take profit and stop loss use percentage moves from your entry, with estimated triggers rounded to $0.05. Clear a field to remove that exit.'],
  ['Morphing Form',2,'Edit a price or inspect market depth.','Tap or glide over a limit level, or type a price. Market shows estimated fills for each direction. Both holds simulate an order.'],
  ['Depth Ruler',2,'Drag vertically. Move right for faster steps.','The yellow tick selects a price. Each tick is $0.05. Coral bars show asks, mint bars show bids. The synthetic book stays still while you drag.'],
  ['Execution Preview',2,'Drag the size to fill successive levels.','Switch between buying and selling. Each column is one level from the same sample book. The bright portion is the quantity used. Estimates exclude fees.'],
  ['Margin Choice',2,'Switch modes and change initial margin.','Gold is the initial margin. Mint shows the remaining shared collateral in Cross. This illustration assumes a $1,000 account with no other positions.'],
  ['Position preview',2,'Drag an exit line or edit its price.','Try switching from long to short. The target and stop mirror around the entry price. The example uses one SOL and shows gross changes before fees.'],
  ['Morphing field',2,'Tap the price to unfold a precision ruler.','Drag the ticks beneath the fixed pointer, type a price or use a preset. Done keeps your edit. Cancel restores the previous price.'],
  ['Contextual keypad',2,'Switch fields without moving the keys.','Compare margin, leverage and exit presets. The percentage shortcuts use a sample $500 balance. Exit values are price moves.'],
  ['What-if scrubber',2,'Hold and glide. Release to return to now.','Explore a hypothetical price on a one SOL long or a simplified liquidity range. The pool split illustrates direction only. It is not a position quote.'],
  ['Expanding choice',2,'Open a pill and choose in place.','The active pill borrows the row while its neighbors step away. Tap outside or press Escape to keep your selection.'],
  ["BStretch",1,"Drag to 20× to see Boon react.","Drag the grip or tap the number to type. The yellow fill reveals Boon at the far end of the track. Switch off the reaction to compare. Compare 7 days with 100 percentage steps. Try it for leverage, a partial close, swap size, pool width, a spending limit or Replay.","Days slider · L8fQ7zxfi6Vjdscz"],
  ["BStack",1,"Sweep across the prints to lift one.","Keep the neighbors in view while bringing one item forward. Try it for related stories, multiple accounts or saved strategies.","Kat Yu · Card fan","https://katyu.me/"],
  ["BOrbit",1,"Turn the dial to change your share.","A long circular path fits into a small square. Try balance allocation, splitting a deposit or tracking a target.","Circular sizing · zm-VmBLQAkmvEZi1"],
  ["BPeel",1,"Pull the seal left. Tap to reseal.","Resistance makes a reveal feel intentional. Try an invitation, a reward or a collectible from a completed event.","Tear-off ticket · Lorenzo Cabra","https://memorabl.es/work/tear-off-ticket"],
  ["BMask",1,"Hold off-center to grow the light.","The reveal begins exactly where you press. Compare the feel of letting go here with BConfirm. Try it for unlocking a preview, pausing a routine or deliberately ending a session.","Runbuds · Make It Animated","https://makeitanimated.dev/animations/runbuds-hold-to-end-run-button-animation"],
  ["BLens",1,"Glide across the bars to magnify a day.","A few bars expand under your finger while the entire month stays visible. Try volume, calendar density or daily returns.","Invisible Details · Rauno Freiberg","https://rauno.me/craft/invisible-details-of-interaction-design"],
  ["BPay",1,"Tap Purchase, switch cards, then pay.","The button grows into a choice, keeps the source visible during processing and folds into a result. Try a funding account, swap route or a choice of wallets.","Purchase morph · _vkZAX6Heb59WPDF"],
  ["BWheel",1,"Flick the wheel and let it settle.","Momentum gets you across the list. A single step gets you the exact value. Try alert windows, reminder delays or repeat intervals.","Wheel Input · Rauno Freiberg","https://rauno.me/craft/wheel-input"],
  ["BBeacon",1,"Start a transfer, then follow the spinner.","A moving indicator teaches you where to find unfinished work. Try a bridge transfer, an order in flight or an agent task.","Family Values · Benji Taylor","https://benji.org/family-values"],
  ["BLiquid",1,"Drag the highlight between icons.","The shape follows the change in direction. Try switching chart views, news feeds or wallet tabs.","Nativelet · Liquid tabs","https://github.com/sandeepannandi/Nativelet"],
  ["BOTP",1,"Type a 6-digit code. 482917 succeeds.","Any other code fails and shakes. Backspace restores the gold brackets. Paste fills all six boxes.","OTP fail · dev_ya","https://x.com/dev_ya/status/2137774387822813626"],
  ["BCode",1,"Tap to unfold the digits and hide them again.","Individual digits make a short code easy to read aloud. Try device pairing, invite codes or a temporary reference number.","Payment code · zQo-SbAaVyn5azyn"],
  ["BOrigin",1,"Tap the flower and pick a new reaction.","The source opens into a tray and returns as your choice. Try reactions, a watchlist marker or an alert type.","Family Values · Benji Taylor","https://benji.org/family-values"],
  ["BGlass",1,"Slide the glass to the end. Tap to reset.","The thumb acts as a lens, with light following its path. Compare distance here with time in BMask. Try revealing a forecast, previewing a result or unlocking an edit.","Glass slider · @_Kavsoft, supplied description","https://x.com/_Kavsoft/status/2069923050683048001"],
  ['BScrubber',0,'Drag across the chart to explore events.','Try following a story as the price changes. The selected event and price should stay together.',"Skia Chart · Scrubbing","https://github.com/baraa-rasheed/react-native-skia-chart"],
  ['BConfirm',0,'Hold to confirm. Release early to cancel.','Try stopping midway through the hold. In a live flow, completion could request a signature. The wallet would still need to approve it.',"Hold to confirm · supplied Opal study","https://x.com/mehdi_made/status/2090802823256522937"],
  ['BRuler',0,'Drag the scale to set leverage.','For leverage or any setting with precise increments. Try moving one step at a time.',"Haptic ruler · supplied description","https://x.com/itsmeekaran/status/2116184605913153808"],
  ['BNumber',0,'Change the value and watch the digits.','For a portfolio balance, quote or payout. Look at which digits stay still when the number changes.',"Number Flow · React Native","https://github.com/Rednegniw/number-flow-react-native"],
  ['BTray',0,'Step through the tray, then go back.','For a sequence of choices where the user needs to keep sight of a chart or position.',"Family Values · Benji Taylor","https://benji.org/family-values"],
  ['BTimeline',0,'Open an update to read its details.','For developing stories and calendar releases. Compare how easily you can move between neighboring updates.',"Expandable rows · hebAjt5iT3b2QAl6"],
  ['BRange',0,'Drag either edge to change the range.','For liquidity positions. The distribution stays in view while you adjust the bounds.',"Designing Fluid Interfaces · Apple","https://developer.apple.com/videos/play/wwdc2018/803/"],
  ['BProgress',0,'Tap the arrow to follow the transfer.','For transactions with several stages. In production each stage would be driven by the actual operation.',"Update sequence · ltZo-qzeTTLQiBYj"],
  ['BComposer',0,'Open the composer and ask a question.','For asking about the chart, pool or story already in view. Responses here are scripted locally.',"Reply toolbar · JPRyKlaBcwyiZyDO"],
  ['BAmountInput',0,'Enter an amount or pick a preset.','For swaps, transfers and orders. Try changing a preset amount by hand.',"Family Values · Number entry","https://benji.org/family-values"],
  ['BAction',0,'Tap the star, then cancel or remove.','For a small decision that can stay in place, such as removing a favorite.',"Inline decision · 0fPsxvM17RMNUsEJ"],
  ['BReveal',0,'Reveal the details and try copying.','For information you need briefly. This example uses a sample address. Never send funds to it.',"Invite code · 9lsd9xWja7XQXeEF"],
  ['BSegment',0,'Switch between options.','For switching views within a chart or portfolio while keeping the selection visible.',"Nativelet · Selection motion","https://github.com/sandeepannandi/Nativelet"],
  ['BReceipt',0,'Unfold the receipt to inspect the details.','For returning to a completed transaction from a wallet history or activity list.',"Smooth Takeoffs · 60fps","https://60fpsdesign.substack.com/p/smooth-takeoffs"]
];
const paths = {
  save:'M6 4Q6 3 7 3H17Q18 3 18 4V21L12 17L6 21Z',
  expand:'M14 4H20V10M20 4L14 10M10 20H4V14M4 20L10 14',
  reset:'M4 11A8 8 0 1 1 6 17M4 5V11H10',
  prev:'M15 5L8 12L15 19',next:'M9 5L16 12L9 19',close:'M5 5L19 19M19 5L5 19'
};
const icon = key => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const registry = new Map();
const disposers = new Map();
const cards = new Map();
const key = 'myboon.lab.bookmarks.v1';
let saved = new Set();
try { saved = new Set(JSON.parse(localStorage.getItem(key) || '[]').filter(n=>entries.some(([name])=>name===n))); } catch {}
let group = location.search === '?trading' && (!location.hash || location.hash==='#grid' || location.hash==='#Market%20chart') ? 2 : 0, current = '', showingSaved = false;
const dialog = document.querySelector('dialog');
function mount(name) {
  disposers.get(name)?.();
  disposers.delete(name);
  const demo = document.createElement('div');
  demo.className='demo';
  cards.get(name).querySelector('.stage').replaceChildren(demo);
  const dispose=registry.get(name)(demo.attachShadow({mode:'open'}));
  if(typeof dispose==='function')disposers.set(name,dispose);
}
window.registerB = (name, render) => {
  registry.set(name,render);
  mount(name);
};
function visible() {
  return entries.filter(([name,g])=>showingSaved ? saved.has(name) : !group || group===g);
}
function filter() {
  const names = visible().map(([name])=>name);
  for(const [name,card] of cards) {
    card.hidden = !names.includes(name);
    card.style.display = card.hidden ? 'none' : '';
    card.querySelector('.save').setAttribute('aria-pressed',saved.has(name));
  }
  $('saved').querySelector('span').textContent = saved.size;
  $('saved').setAttribute('aria-pressed',showingSaved);
  if($('mix')) $('mix').disabled=names.length<2;
  $('empty').hidden = names.length>0;
  document.querySelectorAll('nav button:not(#mix)').forEach((b,i)=>b.setAttribute('aria-pressed',!showingSaved && group===i));
}
function select(i) {
  group=i;
  showingSaved=false;
  filter();
}
function bookmark(name) {
  if(saved.has(name)) saved.delete(name);
  else saved.add(name);
  try { localStorage.setItem(key,JSON.stringify([...saved])); } catch {}
  if (current && showingSaved && !saved.has(name)) dialog.close();
  filter();
}
for(const [name,g,hint] of entries) {
  const card=document.createElement('article');
  if(name==='Direction Ticket')card.classList.add('ticket-study');
  if(name==='BMosaic')card.classList.add('mosaic-study');
  if(name==='BActivity')card.classList.add('activity-study');
  if(name==='BApps')card.classList.add('apps-study');
  if(name==='BCalendar')card.classList.add('calendar-study');
  if(name==='BStory' || name==='BStory2')card.classList.add('story-study');
  if(name==='BStory2')card.classList.add('iris-study');
  card.innerHTML=`<div class="caption"><h2>${name}</h2><div class="tools"></div></div>
    <div class="stage"></div><p class="hint">${hint}</p>`;
  for(const [action,title,fn] of [['reset','Reset',()=>mount(name)],['save','Save',()=>bookmark(name)],['expand','Focus',()=>focusDemo(name)]]) {
    const button=document.createElement('button');
    button.className=action;
    button.setAttribute('aria-label',title+' '+name);
    button.title=title;
    button.innerHTML=icon(action);
    button.onclick=fn;
    card.querySelector('.tools').append(button);
  }
  cards.set(name,card);
  $('grid').append(card);
}
groups.forEach((title,i)=>{
  const b=document.createElement('button');
  b.innerHTML=title+' <span>'+entries.filter(([,g])=>!i || i===g).length+'</span>';
  b.onclick=()=>select(i);
  document.querySelector('nav').append(b);
});
$('saved').insertAdjacentHTML('afterbegin',icon('save'));
$('saved').onclick=()=>{showingSaved=!showingSaved;filter()};
$('show').onclick=()=>select(0);
filter();
const mix=document.createElement('button');
mix.textContent='Shuffle';
mix.id='mix';
mix.insertAdjacentHTML('afterbegin','<svg class="icon" viewBox="0 0 24 24"><path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c6 0 7-12 13-12h3m-3-3 3 3-3 3"/></svg>');
mix.onclick=()=>{
  const batch=visible();
  for(let i=batch.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [batch[i],batch[j]]=[batch[j],batch[i]];
  }
  const ids=new Set(batch.map(([n])=>n));
  let j=0;
  entries.forEach(([name],i)=>{
    if(ids.has(name))entries[i]=batch[j++];
    $('grid').append(cards.get(entries[i][0]));
  });
};
document.querySelector('nav').append(mix);

// Move the original card into the preview to preserve the user's experiment.
const slot=document.createElement('div');
function restore() {
  if (!current) return;
  slot.replaceWith(cards.get(current));
  current='';
}
function focusDemo(name) {
  restore();
  const card=cards.get(name);
  const list=visible();
  const idx=list.findIndex(([n])=>n===name);
  current=name;
  slot.style.height=card.offsetHeight+'px';
  card.replaceWith(slot);
  $('focus').append(card);
  const [,,,note,source,url]=list[idx];
  $('note').textContent=note;
  if(source){
    const ref=document.createElement(url?'a':'span');
    ref.textContent=source;
    if(url){ref.href=url;ref.target='_blank';ref.rel='noopener noreferrer'}
    $('note').append(ref);
  }
  dialog.scrollTop=0;
  $('position').textContent=(idx+1)+' / '+list.length;
  $('position').dataset.studyName=name;
  $('prev').disabled=$('next').disabled=list.length===1;
  if(!dialog.open) dialog.showModal();
  try {history.replaceState(null,'','#'+name)} catch {}
}
for(const id of ['prev','next','close']) $(id).innerHTML=icon(id);
function step(by) {
  const list=visible();
  const idx=list.findIndex(([name])=>name===current);
  focusDemo(list[(idx+by+list.length)%list.length][0]);
}
$('prev').onclick=()=>step(-1);
$('next').onclick=()=>step(1);
$('close').onclick=()=>dialog.close();
for(const brief of dialog.querySelectorAll('#story-brief')) {
  brief.ontoggle=()=>{
    if(brief.open && brief.offsetHeight) brief.scrollIntoView({block:'start'});
  };
}
for(const link of dialog.querySelectorAll('button[data-study]')) {
  link.onclick=()=>{
    const name=link.dataset.study;
    if(!visible().some(([n])=>n===name)) select(1);
    link.closest('details').open=false;
    focusDemo(name);
    $('close').focus({preventScroll:true});
  };
}
dialog.onclose=()=>{
  const card=cards.get(current);
  restore();
  try {history.replaceState(null,'',location.pathname+location.search)} catch {}
  if(card && !card.hidden) card.querySelector('.expand').focus({preventScroll:true});
};
dialog.onclick=e=>{
  const r = dialog.getBoundingClientRect();
  if(e.target===dialog && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) dialog.close();
};
window.addEventListener('DOMContentLoaded',()=>{
  const id=decodeURIComponent(location.hash.slice(1));
  if(cards.has(id))focusDemo(id);
});

// Draw a continuous family of curves, with one trace picked out in gold.
const waves = Array.from({length:31},(_,i)=>{
  const t=i/30;
  return `<path d="M0 92 C95 92 103 ${-75+225*t} 208 ${75+25*t} S340 ${-79+270*t} 415 ${64+17*t} Q460 ${123-80*t} 520 65" />`;
});
$('wave').innerHTML=`<defs><linearGradient id="fade">
  <stop stop-color="var(--primary)" stop-opacity="0"/><stop offset=".25" stop-color="var(--primary)"/>
  <stop offset=".7" stop-color="var(--viridian)"/><stop offset="1" stop-color="var(--primary)" stop-opacity="0"/>
  </linearGradient></defs><g fill="none" stroke="url(#fade)" stroke-width=".9" opacity=".62">${waves.join('')}</g>
  <g fill="none" stroke="var(--gold)" stroke-width="1.7">${waves[5]}</g>
  <circle cx="415" cy="66.83" r="7" fill="var(--gold)" stroke="var(--walletCore)" stroke-width="3"/>`;
