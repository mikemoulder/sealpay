// Osu Market catalogue: real pieces from independent brands, listed at demo prices in testnet CKB.
// The data is the Tollmark store catalogue, converted by tools/build-catalog.py. Photos stay on
// the brands' own CDN and every piece links back to its real listing.
import { ITEMS } from '/catalog-data.js';

export const DELIVERY_FEE = 3; // CKB, paid to the courier on handover

export const DEPTS = [
  { id: 'tees', name: 'T-shirts and tops' }, { id: 'shirts', name: 'Shirts' }, { id: 'knitwear', name: 'Hoodies and knitwear' },
  { id: 'jackets', name: 'Jackets and coats' }, { id: 'dresses', name: 'Dresses and skirts' }, { id: 'trousers', name: 'Trousers and jeans' },
  { id: 'shorts', name: 'Shorts' }, { id: 'shoes', name: 'Shoes' }, { id: 'accessories', name: 'Accessories' },
].filter((d) => ITEMS.some((p) => p.dept === d.id));

// Header navigation, as in Tollmark: who it is for, then the two departments people look for first.
export const NAV = [
  { label: 'Women', href: '/shop?for=women' }, { label: 'Men', href: '/shop?for=men' },
  { label: 'Shoes', href: '/shop?dept=shoes' }, { label: 'Accessories', href: '/shop?dept=accessories' },
  { label: 'Everything', href: '/shop' },
];

export const PRODUCTS = ITEMS;
export const bySlug = (s) => PRODUCTS.find((p) => p.slug === s);
export const BRANDS = [...new Set(PRODUCTS.map((p) => p.maker))];

const attr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function art(p, label = true, i = 0) {
  return `<img src="${attr(p.img[i] || p.img[0])}" alt="${label ? attr(`${p.name} by ${p.maker}`) : ''}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
}
