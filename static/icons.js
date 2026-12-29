const SVG_NS = 'http://www.w3.org/2000/svg';

// Minimal Lucide-style linear icon paths (24x24, stroke=currentColor, MIT/ISC style).
const ICON_PATHS = {
  menu: ['<path d="M3 5h18M3 12h13M3 19h18"/>'],
  crest: ['<g transform="rotate(-10 11 12)"><rect x="4" y="3" width="13" height="18" rx="3"/><path d="M8 10h5v5H8zM10.5 7v11"/></g><path fill="currentColor" stroke="none" d="M19 0l1.2 3.8L24 5l-3.8 1.2L19 10l-1.2-3.8L14 5l3.8-1.2z"/>'],
  card: ['<rect x="3" y="5" width="15" height="16" rx="3"/><path d="m8 4 10-2 3 13M10.5 9l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/>'],
  home: ['<path d="M3 10.5 12 3l9 7.5"/>', '<path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>', '<path d="M9 21v-6h6v6"/>'],
  camera: ['<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/>', '<circle cx="12" cy="13" r="3.5"/>'],
  image: ['<rect x="3" y="3" width="18" height="18" rx="2"/>', '<circle cx="9" cy="9" r="2"/>', '<path d="m21 15-5-5L5 21"/>'],
  flask: ['<path d="M10 2v6l-5.2 9.4A2 2 0 0 0 6.5 20h11a2 2 0 0 0 1.7-2.6L14 8V2"/>', '<path d="M8.5 2h7M7 15h10"/>'],
  arrowLeft: ['<path d="m15 18-6-6 6-6"/>', '<path d="M9 12h10"/>'],
  rotateCw: ['<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/>', '<path d="M21 3v5h-5"/>'],
  plus: ['<path d="M12 5v14M5 12h14"/>'],
  trash: ['<path d="M3 6h18"/>', '<path d="M8 6V4h8v2"/>', '<path d="M19 6l-1 14H6L5 6"/>'],
  practice: ['<rect x="4" y="3" width="16" height="18" rx="3"/>', '<path d="M8 9h8M8 13h5M8 17h3"/>'],
  stats: ['<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'],
  review: ['<circle cx="11" cy="11" r="7"/>', '<path d="m20 20-3.8-3.8M11 8v6M8 11h6"/>'],
  book: ['<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>', '<path d="M8 7h8M8 11h6"/>'],
  external: ['<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', '<polyline points="15 3 21 3 21 9"/>', '<line x1="10" y1="14" x2="21" y2="3"/>'],
  refresh: ['<path d="M21 12a9 9 0 0 0-15.5-6.3L3 8"/>', '<path d="M3 3v5h5"/>', '<path d="M3 12a9 9 0 0 0 15.5 6.3L21 16"/>', '<path d="M21 21v-5h-5"/>'],
  link: ['<path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.4 4.5"/>', '<path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.4-1.4"/>'],
  unlink: ['<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>', '<path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', '<line x1="2" y1="2" x2="22" y2="22"/>'],
  sliders: ['<line x1="4" y1="21" x2="4" y2="14"/>', '<line x1="4" y1="10" x2="4" y2="3"/>', '<line x1="12" y1="21" x2="12" y2="12"/>', '<line x1="12" y1="8" x2="12" y2="3"/>', '<line x1="20" y1="21" x2="20" y2="16"/>', '<line x1="20" y1="12" x2="20" y2="3"/>', '<line x1="1" y1="14" x2="7" y2="14"/>', '<line x1="9" y1="8" x2="15" y2="8"/>', '<line x1="17" y1="16" x2="23" y2="16"/>'],
  chevronDown: ['<path d="m6 9 6 6 6-6"/>'],
  chevronUp: ['<path d="m18 15-6-6-6 6"/>'],
  close: ['<path d="M18 6 6 18M6 6l12 12"/>'],
  check: ['<path d="M20 6 9 17l-5-5"/>'],
  alert: ['<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>', '<path d="M12 9v4M12 17h.01"/>'],
  trophy: ['<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>', '<path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>', '<path d="M6 4h12v5a6 6 0 0 1-12 0V4Z"/>', '<path d="M12 15v5M8 20h8"/>'],
  shield: ['<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'],
  sparkle: ['<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>'],
  user: ['<circle cx="12" cy="8" r="4"/>', '<path d="M5 20a7 7 0 0 1 14 0"/>'],
};

export function icon(name, className = 'ic') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  const parts = ICON_PATHS[name];
  if (parts) svg.innerHTML = parts.join('');
  return svg;
}
