// Each market shares the phone, status bar and bottom sheet with the main screens.
const venue=query.get('venue');
const moduleName={spot:'spot',phoenix:'phoenix',polymarket:'polymarket',orca:'earn',raydium:'earn',kamino:'earn'}[venue];
if (typeof moduleName!=='string') {
  location.replace('apps.html');
} else {
  const root=$('#market');
  document.title='MyBoon · '+catalog.find(a=>a.name.toLowerCase()===venue).name;
  window.market={venue,root,back:()=>navigate('Apps'),mark:launcherMark,show,close:()=>modal.close(),
    navigate:openMarket,avatar:()=>'<button class="avatar" data-out="Profile" aria-label="Profile">6</button>'};
  function style(path) {
    const link=document.createElement('link');
    link.rel='stylesheet';
    link.href=path+'.css';
    document.head.append(link);
  }
  function script(path) {
    const el=document.createElement('script');
    el.async=false;
    el.src=path+'.js';
    document.head.append(el);
  }
  if (venue==='phoenix') {
    style('shared/market-chart');
    script('shared/market-chart');
  }
  if (moduleName!=='earn') style('markets/detail');
  style('markets/'+moduleName);
  script('markets/'+moduleName);
}
