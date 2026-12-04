/**
 * Original line icons, 24×24, drawn with the current text colour. The markup is
 * a fixed set of constants; nothing from players or remote config reaches it.
 */
const PATHS = {
  heart: '<path d="M12 20s-7-4.6-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.4-7 10-7 10z"/>',
  bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6l1-8z"/>',
  chevrons: '<path d="m5 7 5 5-5 5M12 7l5 5-5 5"/>',
  burst:
    '<circle cx="12" cy="12" r="2.5"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  magnet: '<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4H6zM6 8h4M14 8h4"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M14.5 9.5a3.5 3.5 0 1 0 0 5"/>',
  volley:
    '<path d="M12 14V4M6.5 15 4 6M17.5 15 20 6"/><circle cx="12" cy="18.5" r="1.5"/><path d="m10 6 2-2 2 2M2.6 8.6 4 6l2.4 1.4M21.4 8.6 20 6l-2.4 1.4"/>',
  shield:
    '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.500 7-9V6l-7-3z"/><path d="M12 9v6M9 12h6"/>',
  might: '<path d="M12 21V6M7 11l5-5 5 5M8 3h8"/>',
  wing: '<path d="M3 16c6 0 9-3 11-9 1 3 4 4 7 4-2 6-8 9-18 5z"/>',
  coins:
    '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  slash: '<path d="M4 18A14 14 0 0 1 18 4M8 20A16 16 0 0 1 20 8"/>',
  arrow: '<path d="M5 19 19 5M11 5h8v8"/>',
  orbit:
    '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="9" ry="4.5" transform="rotate(-30 12 12)"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9L12 3z"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  flame: '<path d="M12 3c1 4 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
  trophy:
    '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M10 17h4"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** Which icon and accent colour each upgrade, weapon, and permanent upgrade uses. */
/**
 * Which icon and accent each upgrade, weapon, and permanent upgrade uses. The
 * tints are base accents from the design system (Primary-300, Sky-Blue-400,
 * Midnight-Blue-400, Yellow-300, Orange-300, Red-200).
 */
export const ICON_FOR: Record<string, { icon: IconName; tint: string }> = {
  swift: { icon: 'chevrons', tint: '#64D3FF' },
  steel: { icon: 'burst', tint: '#FF8E5B' },
  hardy: { icon: 'heart', tint: '#FF5F78' },
  magnet: { icon: 'magnet', tint: '#9BA7F3' },
  haste: { icon: 'bolt', tint: '#FFD133' },
  greed: { icon: 'coin', tint: '#FFD133' },
  volley: { icon: 'volley', tint: '#90B7FF' },
  vitality: { icon: 'shield', tint: '#FF5F78' },
  might: { icon: 'might', tint: '#FF8E5B' },
  fleet: { icon: 'wing', tint: '#64D3FF' },
  fortune: { icon: 'coins', tint: '#FFD133' },
  blaster: { icon: 'target', tint: '#90B7FF' },
  cleave: { icon: 'slash', tint: '#64D3FF' },
  dart: { icon: 'arrow', tint: '#90B7FF' },
  orbit: { icon: 'orbit', tint: '#9BA7F3' },
};

const FALLBACK = { icon: 'star', tint: '#90B7FF' } as const;

export function iconFor(id: string): { icon: IconName; tint: string } {
  return ICON_FOR[id] ?? FALLBACK;
}

export function iconMarkup(name: IconName): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}

/** A span holding one icon. */
export function iconElement(name: IconName, className = 'aq-icon'): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className;
  span.innerHTML = iconMarkup(name);
  return span;
}

/** Fills every `<span data-icon="name">` in the page with its icon. */
export function hydrateIcons(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>('[data-icon]')) {
    const name = node.dataset.icon;
    if (name && name in PATHS) {
      node.innerHTML = iconMarkup(name as IconName);
    }
  }
}
