// A fixed two-day scenario. All events, reports, prices, volume and quotes are illustrative.
const hours = 3600000
const base = Date.UTC(2027, 0, 24, 12)
const points = [
  56,55,55,56,56,57,56,55,54,54,55,55,54,55,56,55,56,56,57,56,56,57,58,58,57,57,56,56,57,57,56,57,57,58,57,57,56,57,57,58,58,59,61,61,60,62,61,63,63,62,62,63,63,64,63,64,64,65,64,64,63,63,64,63,64,64,65,64,65,64,63,64,64
]
const markets = [
  {
    id:'launch', question:gammaSamples.launch.title, topic:'Space', tags:'spacex rocket flight texas starbase',
    volume:1820000, close:1212, prices:[64,71], moves:[8,7], sizes:[[1260,850],[750,640]],
    rules:'Yes if a SpaceX Starship test flight lifts off from Starbase before March 16 at 00:00 UTC. A static fire or a countdown that stops on the pad does not count. A failure after liftoff still counts.',
    source:'SpaceX flight webcast and mission log',
    updates:[
      ['Launch window moved forward',2,'The launch team has penciled in January 29, two days earlier than planned. Final clearance is still outstanding. The change in market price can have other causes.'],
      ['Airspace notice covers January 29',9,'A temporary airspace reservation covers the new window. A reservation can be withdrawn, and only liftoff counts.']
    ]
  },
  {
    id:'bitcoin',question:'Bitcoin above $100,000 at 5 PM UTC today?',topic:'Crypto',tags:'bitcoin btc bitcoin price cryptocurrency',
    volume:3450000,close:5,prices:[58,100],moves:[-4,42],result:'Yes',sizes:[[3480,1870]],
    rules:'Yes if the BTC/USD reference is strictly above $100,000 at 17:00 UTC on January 24. A reading of exactly $100,000 settles No.',
    source:'BTC/USD reference at 17:00 UTC',final:'The January 24 reference was $100,420, above the $100,000 threshold.'
  },
  {
    id:'cricket',question:gammaSamples.cricket.title,topic:'Cricket',tags:'sports australia new zealand test match draw team',
    volume:940000,close:17,prices:[44,40],moves:[5,-4],
    sides:['Australia','Draw','New Zealand'],others:[[24,32],[29,31]],otherMoves:[-2,-3],sizes:[[920,470,640]],
    rules:'Choose the official Test match result. A draw or tie pays Draw. Only an outright victory pays the named team. Trading closes at the scheduled start. A canceled match is void in this demo.',
    source:'Official Test match scorecard'
  },
  {
    id:'fed',question:'Will the Fed cut rates in January?',topic:'Economy',tags:'politics fed central bank interest rates usa fomc',
    volume:2700000,close:79,prices:[31,28],moves:[-6,-3],sizes:[[2450,1940],[2180,3200]],
    rules:'Yes if the upper bound of the federal funds target range falls at the January meeting. An unchanged rate, a hike or a promise of a future cut settles No.',
    source:'Federal Reserve January meeting statement'
  },
  {
    id:'tennis',question:'Will Alcaraz win the Australian Open?',topic:'Tennis',tags:'sports carlos australia melbourne tennis mens',
    result:'Yes',final:'Alcaraz won the simulated final.',volume:725000,close:160,prices:[37,48],moves:[3,11],sizes:[[450,180],[720,490]],
    rules:'Yes if Carlos Alcaraz is named the men’s singles champion of the 2027 Australian Open. Reaching the final alone does not count.',
    source:'Official Australian Open results'
  },
  {
    id:'snow',question:'Will New York get 4 inches of snow this week?',topic:'Weather',tags:'nyc central park snowfall',
    volume:284000,close:185,prices:[29,16],moves:[-12,-13],sizes:[[110,90],[40,220]],
    rules:'Yes if the sum of daily snowfall measured at Central Park from January 25 through January 31 reaches at least 4 inches. Snow already on the ground is excluded.',
    source:'Daily climate reports for Central Park, New York'
  },
  {
    id:'awards',question:'Will an animated film win Best Picture?',topic:'Culture',tags:'film oscars awards movies cinema animation',
    volume:535000,close:1176,prices:[12,14],moves:[2,2],sizes:[[230,390],[450,110]],
    rules:'Yes if a film nominated for Animated Feature also wins Best Picture at the 2027 Oscars. Winning only the animation category settles No.',
    source:'Academy of Motion Picture Arts and Sciences'
  },
  {
    id:'oil',question:'Will Brent crude close above $85 on Friday?',topic:'Energy',tags:'finance economy oil commodities energy',
    volume:415000,close:127.5,prices:[46,42],moves:[7,-4],sizes:[[220,150],[80,135]],
    rules:'Yes if the front-month Brent crude futures contract has an official settlement strictly above $85 per barrel on Friday, January 29. Intraday highs do not count.',
    source:'ICE Brent futures settlement'
  }
]
