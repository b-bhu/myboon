(() => {
  const screens = {
    feed: {
      title: 'What changed?',
      text: 'Scan Latest for new updates. Open Stories for context or check Calendar for what comes next.',
      alt: 'The Feed with today’s updates, a developing story and market calendar',
    },
    apps: {
      title: 'Keep the market close.',
      text: 'Explore markets in Phoenix, Meteora and Polymarket, or choose the shortcuts you want to follow.',
      alt: 'The Apps directory with Polymarket, Meteora and Phoenix',
    },
    wallet: {
      title: 'Where do you stand?',
      text: 'Check your balances across apps and see what you already hold. If you decide to swap, you can do that here too.',
      alt: 'The Wallet showing a sample SOL to USDC swap and a portfolio breakdown',
    },
  }
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', 'Inside MyBoon')
  dialog.innerHTML = `
    <button class="close" aria-label="Close preview">×</button>
    <div class="tour">
      <div>
        <div class="row" role="group" aria-label="App screen">
          <button data-screen="feed">Feed</button>
          <button data-screen="apps">Apps</button>
          <button data-screen="wallet">Wallet</button>
        </div>
        <div aria-live="polite" aria-atomic="true"><h2></h2><p></p></div>
        <a class="action" href="https://myboon.tech/downloads">Solana dApp Store ↗</a>
      </div>
      <figure><div class="tour-screen"><iframe title="App preview"></iframe></div><figcaption>App preview · Sample data</figcaption></figure>
    </div>`
  document.body.append(dialog)
  // The review page embeds each prototype. External sites may block framing.
  if (window.top !== window) {
    document.querySelectorAll('a[href^="https:"]').forEach(link => {
      link.target = '_blank'
      link.rel = 'noopener'
    })
  }
  const tabs = dialog.querySelectorAll('[data-screen]')
  function show(name) {
    const screen = screens[name]
    tabs.forEach(tab => tab.setAttribute('aria-pressed', tab.dataset.screen === name))
    dialog.querySelector('h2').textContent = screen.title
    dialog.querySelector('p').textContent = screen.text
    const preview = dialog.querySelector('iframe')
    preview.title = screen.alt
    preview.src = '../' + name + '.html?embed=1'
  }
  document.querySelectorAll('[data-tour]').forEach(button => {
    button.setAttribute('aria-haspopup', 'dialog')
    button.onclick = () => {
      show(button.dataset.tour)
      dialog.showModal()
      dialog.scrollTop = 0
    }
  })
  tabs.forEach(tab => tab.onclick = () => show(tab.dataset.screen))
  dialog.querySelector('.close').onclick = () => dialog.close()
  dialog.onclick = event => {
    if (event.target === dialog) dialog.close()
  }
})()
