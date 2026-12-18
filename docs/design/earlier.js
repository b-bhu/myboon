// Same-entity lookup only. A mention of BTC in another entity's text is not a match.
function installEarlierToday(list, posts, expandedId, showSheet) {
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',dateStyle:'medium'});
  const dateOf = post => day.format(new Date(post.publishedAt));
  const today = dateOf(posts[0]);

  function headline(post) {
    const button = document.createElement('button');
    button.className = 'past-post';
    button.dataset.post = post.id;

    const time = document.createElement('time');
    time.dateTime = post.publishedAt;
    time.textContent = post.age;
    const title = document.createElement('span');
    title.textContent = post.title;
    button.append(time,title);
    return button;
  }

  posts.forEach((post,index) => {
    if (!post.slug || dateOf(post)!==today) return;
    const sameEntity = other => other.slug===post.slug && dateOf(other)===today;
    const previous = posts.slice(index+1).filter(sameEntity);
    if (!previous.length) return;
    const card = list.querySelector('#post-'+post.id);
    const trigger = document.createElement('button');
    const panel = document.createElement('section');
    trigger.dataset.earlier=post.id;

    trigger.className='earlier-toggle';
    trigger.textContent='Earlier today';
    panel.id='earlier-'+post.id;
    panel.className='past-list';

    panel.setAttribute('aria-label','Earlier '+post.name+' updates');
    trigger.setAttribute('aria-controls',panel.id);

    function toggle(open) {
      trigger.setAttribute('aria-expanded',String(open));
      panel.hidden=!open;
      if (open) {
        for (const other of list.querySelectorAll('[data-earlier][aria-expanded=true]')) {
          if (other===trigger) continue;
          other.setAttribute('aria-expanded','false');
          document.getElementById(other.getAttribute('aria-controls')).hidden=true;
        }
        card.scrollIntoView({block:'nearest'});
      }
    }
    trigger.onclick=()=>toggle(panel.hidden);
    panel.append(...previous.slice(0,3).map(headline));
    const story=document.createElement('button');
    story.className='story-link';
    story.textContent='View '+post.name+' story →';
    story.onclick=()=>{
      showSheet(post.name+' story','<div class="dim">17 December 2026 · IST</div><div class="story-posts"></div>');
      document.querySelector('.story-posts').append(...posts.filter(sameEntity).map(headline));
    };
    panel.append(story);
    panel.onkeydown=e=>{
      if(e.key==='Escape') {
        toggle(false);
        trigger.focus();
      }
    };
    card.append(trigger,panel);
    toggle(post.id===expandedId);
  });
}
