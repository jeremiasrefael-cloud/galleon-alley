/** Original token art. Strokes use currentColor so a player color can tint them. */
export function tokenSvg(id) {
  const body = {
    wand: `
      <path d="M14 50 L46 16" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
      <path d="M44 10l4 8 8-2-6 6 4 8-8-4-6 6 2-8-8-2 8-4z" fill="currentColor"/>`,
    owl: `
      <ellipse cx="32" cy="40" rx="16" ry="14" fill="currentColor"/>
      <circle cx="32" cy="24" r="12" fill="currentColor"/>
      <path d="M20 18l-6-8 8 4M44 18l6-8-8 4" fill="currentColor"/>
      <circle cx="27" cy="24" r="2.4" fill="#1a140c"/>
      <circle cx="37" cy="24" r="2.4" fill="#1a140c"/>
      <path d="M32 27l-3 4h6z" fill="#1a140c"/>`,
    broom: `
      <path d="M8 40 H40" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
      <path d="M36 28c10 4 16 8 18 12-8 2-16 2-22 0 2-6 4-10 4-12z" fill="currentColor"/>
      <path d="M34 36h8" stroke="#1a140c" stroke-width="3"/>`,
    snitch: `
      <ellipse cx="32" cy="32" rx="8" ry="8" fill="currentColor"/>
      <path d="M24 32c-8-10-16-10-20-6 6 2 12 6 20 6zM40 32c8-10 16-10 20-6-6 2-12 6-20 6z" fill="currentColor"/>
      <path d="M24 34c-8 8-16 10-20 6 6-1 12-4 20-6zM40 34c8 8 16 10 20 6-6-1-12-4-20-6z" fill="currentColor" opacity=".85"/>`,
    hat: `
      <path d="M32 8c8 10 10 18 8 28H24c-2-10 0-18 8-28z" fill="currentColor"/>
      <ellipse cx="32" cy="40" rx="20" ry="7" fill="currentColor"/>
      <rect x="24" y="30" width="16" height="5" rx="1" fill="#1a140c" opacity=".35"/>`,
    cauldron: `
      <path d="M16 28h32l-4 22a12 12 0 0 1-24 0z" fill="currentColor"/>
      <path d="M14 28h36" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
      <circle cx="26" cy="20" r="3" fill="currentColor"/>
      <circle cx="34" cy="16" r="2.4" fill="currentColor"/>
      <circle cx="40" cy="22" r="2" fill="currentColor"/>`,
  }[id] || ''
  return `<svg class="token-svg" viewBox="0 0 64 64" aria-hidden="true">${body}</svg>`
}
