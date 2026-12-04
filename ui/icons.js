// Line icons drawn for Dusk (24px grid, stroke = currentColor).
const svg = (body, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

window.I = {
  logo: (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7a6cb"/><stop offset="1" stop-color="#faaa6e"/></linearGradient></defs><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" fill="url(#lg)"/><circle cx="17.5" cy="6.5" r="1.4" fill="#f7a6cb"/></svg>`,
  grid: (s) => svg('<rect x="4" y="4" width="6" height="6" rx="2"/><rect x="14" y="4" width="6" height="6" rx="2"/><rect x="4" y="14" width="6" height="6" rx="2"/><rect x="14" y="14" width="6" height="6" rx="2"/>', s),
  wifi: (s) => svg('<path d="M3 9a14 14 0 0 1 18 0"/><path d="M6.5 12.5a9 9 0 0 1 11 0"/><path d="M10 16a4 4 0 0 1 4 0"/><circle cx="12" cy="19" r=".6" fill="currentColor"/>', s),
  ether: (s) => svg('<rect x="6" y="4" width="12" height="11" rx="2"/><path d="M9 15v3M15 15v3M12 15v5M9 8v3M12 8v3M15 8v3"/>', s),
  offline: (s) => svg('<path d="M3 9a14 14 0 0 1 5-3M21 9a14 14 0 0 0-8-3.4"/><path d="M4 4l16 16"/><circle cx="12" cy="19" r=".6" fill="currentColor"/>', s),
  vol: (s) => svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>', s),
  volLow: (s) => svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>', s),
  mute: (s) => svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 5M22 9l-5 5"/>', s),
  sliders: (s) => svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>', s),
  play: (s) => svg('<path d="M8 5v14l11-7z" fill="currentColor"/>', s),
  pause: (s) => svg('<path d="M8 5v14M16 5v14" stroke-width="3"/>', s),
  next: (s) => svg('<path d="M6 5v14l9-7z" fill="currentColor"/><path d="M18 5v14"/>', s),
  prev: (s) => svg('<path d="M18 5v14L9 12z" fill="currentColor"/><path d="M6 5v14"/>', s),
  music: (s) => svg('<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>', s),
  search: (s) => svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>', s),
  lock: (s) => svg('<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', s),
  moon: (s) => svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', s),
  restart: (s) => svg('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>', s),
  power: (s) => svg('<path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>', s),
  logout: (s) => svg('<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>', s),
  folder: (s) => svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', s),
  terminal: (s) => svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9l3 3-3 3M13 15h4"/>', s),
  gear: (s) => svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 6.5l2.6 1.5M17.2 16l2.6 1.5M4.2 17.5l2.6-1.5M17.2 8l2.6-1.5"/>', s),
  image: (s) => svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>', s),
  widgets: (s) => svg('<rect x="3" y="3" width="8" height="10" rx="2"/><rect x="13" y="3" width="8" height="6" rx="2"/><rect x="13" y="11" width="8" height="10" rx="2"/><rect x="3" y="15" width="8" height="6" rx="2"/>', s),
  reload: (s) => svg('<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>', s),
  x: (s) => svg('<path d="M6 6l12 12M18 6L6 18"/>', s),
  pin: (s) => svg('<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z"/><path d="M12 14v6"/>', s),
  plus: (s) => svg('<path d="M12 5v14M5 12h14"/>', s),
  activity: (s) => svg('<path d="M3 12h4l3-8 4 16 3-8h4"/>', s),
  app: (s) => svg('<rect x="4" y="4" width="16" height="16" rx="4"/>', s),
};

// file path -> URL usable in <img>
window.fileUrl = (p) => (p ? 'file:///' + p.replace(/\\/g, '/').replace(/#/g, '%23') : '');
