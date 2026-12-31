// The phone and the B lab share the mosaic and reader. Only the phone owns routing.
if (active === 'Stories') {
  phone.classList.add('stories')
  const rows = window.mosaicStories
  let grid
  const page = document.createElement('section')
  page.id = 'story-page'
  page.hidden = true
  page.innerHTML = `
    <button class="return">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M20 12H4m7 7-7-7 7-7"/>
      </svg>Stories
    </button>
    <div id="story-reader"></div>`
  phone.append(page)
  const back = page.querySelector('.return')
  const reader = page.querySelector('#story-reader').attachShadow({mode:'open'})
  const behind = phone.querySelectorAll(':scope > header, nav, #list, :scope > footer')

  // Short display titles for this snapshot. Only map a market to its actual subject.
  const features = {
    'aave':['A higher cap on Monad', 'AAVE'],
    'bitcoin':['A warning on Bitcoin’s keys', 'BTC'],
    'china':['Beijing challenges the US car ban'],
    'bithumb':['Two tokens face delisting'],
    'crude-oil-wti':['WTI rebounds', 'xyz:CL'],
    'samsung-electronics':['A step toward 2028 DRAM production'],
    'south-korea':['Crypto enters debt inquiries'],
    'nvidia':['A bet on chip packaging', 'xyz:NVDA'],
    'gate':['Gate passes 64 million users'],
    'xrp':['Inflows into spot XRP funds', 'XRP'],
    'solana':['Fund flows turn positive', 'SOL'],
    'us-spot-bitcoin-etfs':['Another day of inflows', 'BTC'],
    'zcash':['A short gets liquidated', 'ZEC'],
    'ethereum':['Ether funds return to net buying', 'ETH'],
    'tokenization-rwa':['More wallets hold stocks'],
    'upbit':['New trading pairs on Upbit']
  }
  const logos = {AAVE:'aave.png', ETH:'ethereum.svg', SOL:'solana.svg'}
  const iconsByName = {AAVE:'Aave', ETH:'Ethereum', XRP:'XRP', 'xyz:NVDA':'NVIDIA', 'xyz:CL':'WTI crude oil'}
  function emblem(symbol, name) {
    const node = document.createElement(logos[symbol] ? 'img' : 'span')
    node.className = 'emblem'
    node.setAttribute('aria-hidden', 'true')
    if (logos[symbol]) {
      node.alt = ''
      node.src = assets + logos[symbol]
    } else {
      node.textContent = symbol ? symbol.split(':').pop() : name.split(' ').map(word=>word[0]).join('').slice(0,2).toUpperCase()
    }
    return node
  }

  // Separate read-only Phoenix snapshot. The existing B examples remain labeled.
  const funding = {AAVE:0.001240694789081886, ETH:0.0009766730297984107, XRP:0, 'xyz:NVDA':0.0007594750036867718}
  const venues = Object.fromEntries(Object.entries(funding).map(([key,rate])=>{
    const title = key.split(':').pop() + '-PERP'
    return [key, {name:'Phoenix', image:'phoenix.svg', title,
      value:rate.toFixed(5) + '% / hr',
      caption:rate ? 'Longs pay shorts on ' + title : 'No funding payment on ' + title,
      detail:'The hourly funding rate recorded on December 31 was ' + rate.toFixed(5) + '%.'}]
  }))

  const dateText = (date, format) => new Date(date).toLocaleDateString('en-GB',{...format,timeZone:'UTC'})
  function appendUpdates(article, story) {
    for (const [date, paragraphs] of Object.entries(window.feedEditions[story.storySlug])) {
      const entries = paragraphs.filter(text=>text !== story.latestDevelopment)
      if (!entries.length) continue
      const section = document.createElement('section')
      const heading = document.createElement('h2')
      const time = document.createElement('time')
      time.dateTime = date
      time.textContent = dateText(date,{day:'numeric',month:'short'})
      const day = date==='2026-12-31' ? 'Today' : date==='2026-12-30' ? 'Yesterday' : dateText(date,{weekday:'long'})
      heading.append(day,' ',time)
      section.append(heading)
      for (const text of entries) {
        const p = document.createElement('p')
        const amount = /\$[\d,]+(?:\.\d+)?(?:[BKM]| (?:million|billion|trillion))?|[\d,]+(?:\.\d+)?(?:%| (?:ZEC|BTC|ETH|SOL|XRP)\b)/.exec(text)
        if (amount) {
          const bold = document.createElement('strong')
          bold.textContent = amount[0]
          p.append(text.slice(0,amount.index),bold,text.slice(amount.index+amount[0].length))
        } else p.textContent = text
        section.append(p)
      }
      article.append(section)
    }
  }

  function populate(root, story) {
    const get = selector=>root.querySelector(selector)
    const [title, symbol] = features[story.storySlug]
    const article = get('article')
    article.setAttribute('aria-label',story.name + ' story and updates')
    const time = get('header time')
    time.dateTime = story.updatedAt
    time.textContent = dateText(story.updatedAt,{day:'numeric',month:'long',year:'numeric'})
    get('h1').textContent = title
    get('.lead').textContent = story.latestDevelopment
    appendUpdates(article, story)
    const logo = get('header svg')
    if (symbol !== 'ZEC') {
      const btc = symbol === 'BTC' && story.storySlug === 'bitcoin'
      logo.replaceWith(btc ? get('[data-symbol="BTC"] svg').cloneNode(true) : emblem(story.storySlug==='us-spot-bitcoin-etfs' ? null : symbol,story.name))
    }
    if (!symbol) {
      article.classList.add('read-only')
      get('.story-chart').remove()
      get('#price').remove()
      get('footer').remove()
      get('.shade').remove()
      return
    }
    const coins = get('.coins')
    const selectors = Array.from(new Set([symbol,'BTC','SOL','ZEC'])).slice(0,3)
    const buttons = selectors.map(ticker=>{
      const existing = coins.querySelector('[data-symbol="'+ticker+'"]')
      if (existing) return existing
      const b = document.createElement('button')
      b.dataset.symbol = ticker
      b.title = iconsByName[ticker]
      b.setAttribute('aria-label', b.title)
      b.append(emblem(ticker,b.title))
      return b
    })
    coins.replaceChildren(...buttons)
  }

  let origin, dispose
  function route() {
    const story = rows.find(row=>location.hash==='#story/'+row.storySlug)
    dispose?.()
    dispose = undefined
    reader.replaceChildren()
    page.hidden = !story
    for (const node of behind) node.inert = !!story
    if (!story) {
      origin?.focus({preventScroll:true})
      origin = null
      return
    }
    dispose = mountStoryReader(reader,{
      story, prices:window.feedPrices, venues,
      primarySymbol:story.storySlug==='us-spot-bitcoin-etfs' ? null : features[story.storySlug][1],
      populate:root=>populate(root,story)
    })
    back.focus({preventScroll:true})
  }
  function showGrid() {
    list.replaceChildren()
    grid = list.attachShadow({mode:'open'})
    list.removeAttribute('tabindex')
    mountBMosaic(grid,(story,button)=>{
      origin = button
      location.hash = 'story/' + story.storySlug
    })
    route()
  }
  back.onclick = ()=>{
    if (origin) history.back()
    else location.hash = ''
  }
  window.addEventListener('hashchange',route)
  document.addEventListener('keydown',e=>{
    if (page.hidden || e.key!=='Escape' || e.defaultPrevented) return
    e.preventDefault()
    back.click()
  })
  for (const button of phone.querySelectorAll('[data-out="Feed"],[data-out="Stories"]')) {
    button.onclick = event=>{
      event.stopPropagation()
      grid?.querySelector('ol')?.scrollTo(0,0)
    }
  }
  if(query.get('scenario')==='error') {
    list.innerHTML = '<div class="story-error"><h2 role="status">Stories unavailable</h2><button class="retry">Try again</button></div>'
    list.querySelector('button').onclick = showGrid
  } else showGrid()
}
