const mosaicStyle = new URL('mosaic.css?v=reading', document.currentScript.src).href
function mountBMosaic(root, onStory) {
  const stories = window.mosaicStories
  const $ = selector => root.querySelector(selector)
  // Emphasis is editorial styling of an exact phrase in this snapshot.
  const emphasis = {
    aave: '95 million',
    bithumb: 'FLUX and PUMPBTC',
    'crude-oil-wti': '3%',
    nvidia: '$6.745 billion',
    gate: '64 million',
    xrp: '$3.5154 million',
    solana: '$5.41 million',
    zcash: '$2.57 million',
    ethereum: '$21.99M',
    upbit: 'USDGO, POPCAT and TURBO',
  }

  // A single illustrated deck, never a count of the reports in a story.
  const papers = `
    <svg class="papers" viewBox="0 0 94 54" fill="none" aria-hidden="true">
      <g class="rear">
        <rect x="9" y="10" width="31" height="38" rx="4" fill="var(--border)" stroke="var(--dim)"/>
        <path d="M15 17h18m-18 5h18m-18 5h14" stroke="var(--dim)" stroke-width="2"/>
      </g>
      <g class="middle">
        <rect x="27" y="6" width="32" height="40" rx="4" fill="var(--primary)" stroke="var(--walletCore)"/>
        <path d="M33 13h20m-20 5h20m-20 5h15" stroke="var(--bone)" stroke-opacity=".7" stroke-width="2"/>
      </g>
      <g class="front">
        <rect x="47" y="4" width="34" height="43" rx="4" fill="var(--viridian)" stroke="var(--walletCore)"/>
        <path d="M53 12h22M53 17h22m-22 5h13" stroke="var(--walletCore)" stroke-width="2.3"/>
        <path d="M57 34h14m-5-5 5 5-5 5" stroke="var(--walletCore)" stroke-width="2.5" stroke-linejoin="round"/>
      </g>
    </svg>`

  root.innerHTML = `
    <link rel="stylesheet" href="${mosaicStyle}">
    <section aria-label="Stories">
      <ol></ol>
      <article hidden aria-labelledby="subject">
        <button class="back">
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
            <path d="M20 12H4m7 7-7-7 7-7" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"/>
          </svg>
          Stories
        </button>
        <div class="heading"><h3 id="subject"></h3>${papers}</div>
        <time></time>
        <p></p>
      </article>
    </section>`

  const list = $('ol')
  const reader = $('article')
  const back = $('.back')
  let origin
  function open(story, button) {
    origin = button
    $('#subject').textContent = story.name
    $('p').textContent = story.latestDevelopment
    const time = $('time')
    time.dateTime = story.updatedAt
    time.textContent = new Date(story.updatedAt).toLocaleString('en-GB', {
      day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC',
    }) + ' UTC'
    list.inert = true
    reader.hidden = false
    reader.scrollTop = 0
    back.focus({preventScroll:true})
  }
  function close() {
    reader.hidden = true
    list.inert = false
    origin.focus({preventScroll:true})
  }
  back.onclick = close
  reader.onkeydown = event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  // Preserve feed order. Give the wordier of two adjacent tiles more width.
  function span(i) {
    if (i % 3 === 0 || (i % 3 === 1 && i === stories.length - 1)) return 12
    const story = stories[i]
    const other = stories[i + (i % 3 === 1 ? 1 : -1)]
    const weight = s => s.name.length * 2 + s.caption.length
    const difference = weight(story) - weight(other)
    if (Math.abs(difference) < 18) return 6
    return difference > 0 ? 7 : 5
  }

  stories.forEach((story, i) => {
    const item = document.createElement('li')
    item.style.gridColumn = 'span ' + span(i)
    const button = document.createElement('button')
    button.className = 'open'
    button.dataset.slug = story.storySlug
    const subject = document.createElement('span')
    subject.className = 'heading'
    const name = document.createElement('b')
    name.textContent = story.name
    subject.append(name)
    if (!i) subject.insertAdjacentHTML('beforeend', papers)

    const copy = document.createElement('span')
    copy.className = 'excerpt'
    const phrase = emphasis[story.storySlug]
    const text = story.caption
    if (phrase && text.includes(phrase)) {
      const strong = document.createElement('strong')
      strong.textContent = phrase
      const index = text.indexOf(phrase)
      copy.append(text.slice(0, index), strong, text.slice(index + phrase.length))
    } else copy.textContent = text

    button.append(subject, copy)
    button.onclick = () => (onStory || open)(story, button)
    item.append(button)
    list.append(item)
  })
}
window.registerB?.('BMosaic', mountBMosaic)
