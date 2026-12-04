// ms.computer sites we know of, for the gallery and the showcase's chat pages.
// A maker who doesn't want a page here: add the address to HIDDEN.
export type Site = { title: string; author?: string; desc: string; url: string; tag: string; img?: string }

// img is set only where a live preview was captured — entries without one are
// hidden (their sites were unreachable when previews were generated).
export const SITES: Site[] = [
  { title: 'The 1024', author: 'Tian Yi', tag: 'Network', url: 'https://the-1024-g4125.ms.computer/', img: '/previews/the-1024.webp', desc: 'A live map of all 1,024 miner slots — which are serving, which failed and why — with a 3-day replay.' },
  { title: 'NEXUS24', author: 'Nutrix', tag: 'Network', url: 'https://nexus24-a9829.ms.computer/', img: '/previews/nexus24.webp', desc: 'A live SN24 dashboard: a 1,024-box map, a watchlist for your miners, UID lookup and fail breakdowns.' },
  { title: 'Deploy Doctor', author: 'drmixalis', tag: 'Tool', url: 'https://deploy-doctor-d1556.ms.computer/', img: '/previews/deploy-doctor.webp', desc: 'Paste a failed mscomputer log and an ER-style monitor tells you the cause and the exact fix commands.' },
  { title: 'TaoDrop', author: 'mo0haned', tag: 'Tool', url: 'https://taodrop-x2274.ms.computer/', img: '/previews/taodrop.webp', desc: 'Throw files device to device over WebRTC — no upload, no account, encrypted and checked with SHA-256.' },
  { title: 'TaoRadar', author: 'mo0haned', tag: 'Tool', url: 'https://taoradar-c3561.ms.computer/', img: '/previews/taoradar.webp', desc: 'A Bittensor scanner: live subnet prices, pools, registration burn and a prune radar, read in your browser.' },
  { title: 'Chrono', author: 'Lultime', tag: 'Tool', url: 'https://chrono-n2732.ms.computer/', img: '/previews/chrono.webp', desc: 'Your day as a 24-hour dial instead of a list — sculpt time blocks, spot gaps and export to .ics.' },
  { title: 'Calm Space', author: 'Nutrix', tag: 'Tool', url: 'https://calm-space-z5942.ms.computer/', img: '/previews/calm-space.webp', desc: 'A no-signup breathing and grounding tool for anxiety, running entirely in your browser.' },
  { title: 'ms.computer, explained', author: 'Starfish', tag: 'Learn', url: 'https://sn24-explained-x6656.ms.computer/', img: '/previews/sn24-explained.webp', desc: 'A scroll-through animated film that explains Subnet 24 from zero — miners, validators, how it all works.' },
  { title: 'Full Rack', author: 'Taylor', tag: 'Game', url: 'https://full-rack-h1272.ms.computer/', img: '/previews/full-rack.webp', desc: 'A daily scheduling puzzle: pack compute jobs onto four racks before they time out. Same shift for everyone.' },
  { title: 'Slime Dispatch', author: 'Lultime', tag: 'Game', url: 'https://slime-atlas-f8729.ms.computer/', img: '/previews/slime-dispatch.webp', desc: 'A living slime builds a road network in real time — cut and wall to push it past 94% MST efficiency.' },
  { title: 'One Line', author: 'Lultime', tag: 'Game', url: 'https://one-line-b7794.ms.computer/', img: '/previews/one-line.webp', desc: 'A one-stroke Eulerian drawing puzzle in a letterpress style, with a daily graph and shareable times.' },
  { title: 'Web Rewind', author: 'Giyu', tag: 'Creative', url: 'https://web-rewind-v0341.ms.computer/', img: '/previews/web-rewind.webp', desc: 'One fictional pizzeria, eight websites — drag the dial from 1996 table layouts to the AI web of today.' },
  { title: 'Imprint', author: 'drmixalis', tag: 'Creative', url: 'https://imprint-r4756.ms.computer/', img: '/previews/imprint.webp', desc: 'A letterpress in your browser: type a word, ink it, pull the lever, and download a debossed print.' },
  { title: 'Letter to the Future', author: 'ForesT', tag: 'Creative', url: 'https://letter-to-the-future-y2765.ms.computer/', img: '/previews/letter-to-the-future.webp', desc: 'Write a letter, pick a date — nobody can open it before then, locked with drand time-lock encryption.' },
  { title: 'Three Frames', author: 'Box', tag: 'Creative', url: 'https://three-frames-z4449.ms.computer/', img: '/previews/three-frames.webp', desc: 'A foldout studio: turn a paper lighthouse from day to night, hide a note, or print the illusion.' },
  { title: 'TaoNoise', author: 'mo0haned', tag: 'Creative', url: 'https://taonoise-m9728.ms.computer/', img: '/previews/taonoise.webp', desc: 'Make your own quiet — mix rain, fire, wind, ocean and 30 more sounds, synthesized live in the browser.' },
  { title: 'AgentMart', author: 'Nutrix', tag: 'Commerce', url: 'https://agentmart-e0613.ms.computer/', img: '/previews/agentmart.webp', desc: 'A shop built for AI agents — rent servers and GPUs, buy domains, pay with crypto. Demo prototype.' },
  { title: 'J Mercury', author: 'Giyu', tag: 'Business', url: 'https://jmercury-j7764.ms.computer/', img: '/previews/jmercury.webp', desc: 'Clear, managed websites for local service businesses — flip through live sample designs in the hero.' },
  { title: 'Hull Custom Landscape', author: 'Hull', tag: 'Business', url: 'https://hull-landscape-i4367.ms.computer/', desc: 'A modern rebuild for a real landscaping company — drone-video hero, service pages and real reviews.' },
  { title: 'Shipyard', author: 'mmdev94', tag: 'Tool', url: 'https://shipyard-h0413.ms.computer/', img: '/og.png', desc: 'GitHub to ms.computer on every push: checks, deploys, storage and this showcase. (This site.)' },
  { title: 'Dead Drop', tag: 'Tool', url: 'https://deaddrop-t6036.ms.computer/', desc: 'End-to-end encrypted group chat on three replicas that share nothing.' },
]

export const HIDDEN = new Set<string>([])
