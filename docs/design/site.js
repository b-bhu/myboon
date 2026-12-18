// A way back on wide screens, outside the phone.
if (window === parent && !new URLSearchParams(location.search).has('embed')) {
  const link=document.createElement('a');
  link.href=new URL('index.html',document.currentScript.src);
  link.textContent='← Designs';
  link.className='design-index';
  const style=document.createElement('style');
  style.textContent=`
    .design-index { position:fixed; left:14px; bottom:14px; z-index:999; color:#f5fafc;
      background:#031f2c; border:1px solid #185a70; padding:10px 14px; border-radius:6px;
      font:600 14px system-ui; text-decoration:none }
    .design-index:hover { border-color:#ffd166 }
    @media(max-width:670px), print { .design-index { display:none } }`;
  document.head.append(style);
  document.body.append(link);
}
