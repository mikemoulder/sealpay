// Osu Market catalogue. Makers and products are invented for the demo; prices are testnet CKB.
// Product pictures are drawn here as SVG: a silhouette filled with the cloth or material it is made of.

export const DELIVERY_FEE = 3; // CKB, paid to the courier on handover

export const DEPTS = [
  { id: 'clothing', name: 'Clothing' },
  { id: 'footwear', name: 'Footwear' },
  { id: 'accessories', name: 'Accessories' },
  { id: 'home', name: 'Home' },
  { id: 'beauty', name: 'Beauty' },
];

const SIZES = ['S', 'M', 'L', 'XL'];
const SHOE = ['38', '39', '40', '41', '42', '43', '44'];

export const PRODUCTS = [
  { slug: 'kente-stole', name: 'Kente stole', maker: 'Bonwire Weavers', dept: 'accessories', price: 12, shape: 'scarf', cloth: 'kente', bg: '#efe2c4',
    about: 'Strip-woven on a narrow loom, then sewn edge to edge. Gold, red and green on black, fringed at both ends. 180 by 30 cm.' },
  { slug: 'adinkra-shirt', name: 'Adinkra print shirt', maker: 'Osu Tailors', dept: 'clothing', price: 18, shape: 'shirt', cloth: 'adinkra', bg: '#e6dccb', sizes: SIZES,
    about: 'Cotton shirt stamped by hand with gye nyame and sankofa symbols. Short sleeves, camp collar, cut a little loose.' },
  { slug: 'leather-sandals', name: 'Hand-stitched leather sandals', maker: 'Kumasi Leatherworks', dept: 'footwear', price: 20, shape: 'sandal', cloth: 'leather', bg: '#eadfcd', sizes: SHOE,
    about: 'Vegetable-tanned cowhide on a stacked leather sole, stitched by hand. They darken and soften with wear.' },
  { slug: 'batik-wrap-dress', name: 'Batik wrap dress', maker: 'Aburi Studio', dept: 'clothing', price: 24, shape: 'dress', cloth: 'batik', bg: '#dfe5e8', sizes: SIZES,
    about: 'Wax-resist dyed cotton in indigo, tied at the waist. Every piece of cloth comes out of the dye bath a little different.' },
  { slug: 'bolga-basket', name: 'Bolga market basket', maker: 'Bolgatanga Weavers', dept: 'home', price: 15, shape: 'basket', cloth: 'weave', bg: '#eee3c9',
    about: 'Elephant grass, twisted and woven by hand, with a leather-wrapped handle. Strong enough for a full market run.' },
  { slug: 'krobo-beads', name: 'Krobo glass bead necklace', maker: 'Odumase Bead House', dept: 'accessories', price: 10, shape: 'beads', cloth: 'glass', bg: '#e3e6da',
    about: 'Recycled glass, crushed, fired in clay moulds and painted. Strung on waxed cotton, about 50 cm.' },
  { slug: 'raw-shea-butter', name: 'Raw shea butter set', maker: "Tamale Women's Co-op", dept: 'beauty', price: 8, shape: 'jar', cloth: 'shea', bg: '#f1e7d0',
    about: 'Unrefined grade A shea, cracked, roasted and kneaded by hand. Two 200 g jars, one plain, one with lemongrass.' },
  { slug: 'black-soap', name: 'African black soap', maker: "Tamale Women's Co-op", dept: 'beauty', price: 5, shape: 'soap', cloth: 'soap', bg: '#e7e1d6',
    about: 'Plantain skin ash, cocoa pod and shea, cured for two weeks. Three 150 g bars wrapped in paper.' },
  { slug: 'northern-smock', name: 'Northern smock', maker: 'Daboya Weavers', dept: 'clothing', price: 30, shape: 'smock', cloth: 'smock', bg: '#e9e0d1', sizes: SIZES,
    about: 'Hand-woven cotton strips in indigo and white, sewn into the wide, pleated smock worn across the north.' },
  { slug: 'wax-print-sneakers', name: 'Wax print sneakers', maker: 'Accra Sole', dept: 'footwear', price: 22, shape: 'sneaker', cloth: 'wax', bg: '#e8dfe4', sizes: SHOE,
    about: 'Canvas uppers covered in Dutch wax print, on a recycled rubber sole made in Kumasi.' },
  { slug: 'clay-cooking-pot', name: 'Clay cooking pot', maker: 'Vume Potters', dept: 'home', price: 9, shape: 'pot', cloth: 'clay', bg: '#eadccf',
    about: 'Coiled from Volta river clay and fired in an open pit. Holds heat for soups and stews. About 3 litres.' },
  { slug: 'ankara-tote', name: 'Ankara tote bag', maker: 'Jamestown Sewing Club', dept: 'accessories', price: 7, shape: 'tote', cloth: 'ankara', bg: '#f0e0d2',
    about: 'Heavy cotton lined with plain calico, with an inside pocket. Sewn from offcuts at a youth sewing club.' },
];

export const bySlug = (s) => PRODUCTS.find((p) => p.slug === s);

// ---------- pictures ----------
let uid = 0;
const CLOTH = {
  kente: (id) => `<pattern id="${id}" width="36" height="48" patternUnits="userSpaceOnUse"><rect width="36" height="48" fill="#1f1b16"/><rect x="2" width="8" height="48" fill="#e2a72e"/><rect x="12" width="5" height="48" fill="#b8322a"/><rect x="19" width="8" height="48" fill="#2f7a4b"/><rect x="29" width="4" height="48" fill="#e2a72e"/><rect y="20" width="36" height="8" fill="#e2a72e"/><rect y="22" width="36" height="4" fill="#b8322a"/></pattern>`,
  adinkra: (id) => `<pattern id="${id}" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#f3ead8"/><circle cx="20" cy="20" r="9" fill="none" stroke="#3a2a1d" stroke-width="3"/><path d="M20 8v24M8 20h24" stroke="#3a2a1d" stroke-width="2"/><circle cx="0" cy="0" r="4" fill="#9f3128"/><circle cx="40" cy="40" r="4" fill="#9f3128"/><circle cx="40" cy="0" r="4" fill="#9f3128"/><circle cx="0" cy="40" r="4" fill="#9f3128"/></pattern>`,
  leather: (id) => `<pattern id="${id}" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#8a5530"/><path d="M0 12h24" stroke="#7a4826" stroke-width="2" stroke-dasharray="4 4"/></pattern>`,
  batik: (id) => `<pattern id="${id}" width="44" height="44" patternUnits="userSpaceOnUse"><rect width="44" height="44" fill="#22406b"/><circle cx="22" cy="22" r="12" fill="none" stroke="#9fc1dd" stroke-width="3"/><circle cx="22" cy="22" r="4" fill="#dbe8f2"/><circle cx="0" cy="0" r="6" fill="#4f78a3"/><circle cx="44" cy="0" r="6" fill="#4f78a3"/><circle cx="0" cy="44" r="6" fill="#4f78a3"/><circle cx="44" cy="44" r="6" fill="#4f78a3"/></pattern>`,
  weave: (id) => `<pattern id="${id}" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#d6b06a"/><path d="M0 5h10M10 15h10" stroke="#a6492f" stroke-width="6"/><path d="M0 15h10M10 5h10" stroke="#2f6e58" stroke-width="6"/></pattern>`,
  glass: (id) => `<pattern id="${id}" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#2a8a7b"/><circle cx="5" cy="5" r="2" fill="#f0c94a"/></pattern>`,
  shea: (id) => `<pattern id="${id}" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#f6edd6"/><path d="M0 22q7.5-6 15 0t15 0" fill="none" stroke="#e3cf9f" stroke-width="3"/></pattern>`,
  soap: (id) => `<pattern id="${id}" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#3b3128"/><circle cx="4" cy="5" r="1.4" fill="#5b4c3d"/><circle cx="11" cy="11" r="1.8" fill="#55473a"/></pattern>`,
  smock: (id) => `<pattern id="${id}" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#f0ebe0"/><rect width="6" height="24" fill="#243d63"/><rect x="12" width="3" height="24" fill="#243d63"/><rect x="18" width="2" height="24" fill="#9f3128"/></pattern>`,
  wax: (id) => `<pattern id="${id}" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#e1792d"/><circle cx="20" cy="20" r="11" fill="#1f3b73"/><circle cx="20" cy="20" r="5" fill="#f1c84b"/><path d="M0 0l40 40M40 0L0 40" stroke="#f6e7c9" stroke-width="2"/></pattern>`,
  clay: (id) => `<pattern id="${id}" width="30" height="14" patternUnits="userSpaceOnUse"><rect width="30" height="14" fill="#a5573a"/><path d="M0 7h30" stroke="#8c4630" stroke-width="2"/></pattern>`,
  ankara: (id) => `<pattern id="${id}" width="36" height="36" patternUnits="userSpaceOnUse"><rect width="36" height="36" fill="#b8322a"/><path d="M18 4l14 14-14 14L4 18z" fill="#f2b632"/><circle cx="18" cy="18" r="5" fill="#1f5e3e"/></pattern>`,
};

const SHAPE = {
  scarf: (f) => `<g fill="${f}"><rect x="70" y="26" width="34" height="168" rx="4" transform="rotate(-9 87 110)"/><rect x="98" y="40" width="34" height="168" rx="4" transform="rotate(8 115 124)"/></g><g stroke="#1f1b16" stroke-width="2">${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${103 + i * 6} 210v10"/>`).join('')}</g>`,
  shirt: (f) => `<path fill="${f}" d="M70 42 L94 32 Q100 46 106 32 L130 42 L160 70 L144 90 L130 78 L130 206 L70 206 L70 78 L56 90 L40 70 Z"/><path d="M100 46v160" stroke="#3a2a1d" stroke-width="1.5" opacity=".5"/>`,
  sandal: (f) => `<path fill="#c79a6b" d="M84 30 C116 26 132 66 128 118 C124 170 120 212 100 214 C80 216 72 182 72 132 C72 82 62 34 84 30 Z"/><g fill="${f}"><rect x="66" y="74" width="68" height="20" rx="8"/><rect x="66" y="112" width="68" height="20" rx="8"/></g>`,
  dress: (f) => `<path fill="${f}" d="M86 30 h28 l6 34 l-8 22 l46 124 h-116 l46 -124 l-8 -22 z"/><path d="M80 86h40" stroke="#dbe8f2" stroke-width="5"/>`,
  basket: (f) => `<path d="M58 112 C58 38 142 38 142 112" fill="none" stroke="#5b3a22" stroke-width="9"/><path fill="${f}" d="M38 108 h124 l-14 86 q-48 18 -96 0 z"/>`,
  beads: (f) => `<g fill="${f}" stroke="#1f1b16" stroke-width="1">${Array.from({ length: 22 }, (_, i) => { const a = Math.PI * (0.06 + 0.88 * i / 21); return `<circle cx="${(100 - 66 * Math.cos(a)).toFixed(1)}" cy="${(70 + 92 * Math.sin(a)).toFixed(1)}" r="9"/>`; }).join('')}<ellipse cx="100" cy="186" rx="13" ry="17"/></g>`,
  jar: (f) => `<rect x="58" y="96" width="84" height="108" rx="20" fill="${f}" stroke="#d6c18e" stroke-width="2"/><rect x="54" y="74" width="92" height="28" rx="8" fill="#6b4a2c"/><rect x="74" y="132" width="52" height="34" rx="4" fill="#fffdf9"/>`,
  soap: (f) => `<rect x="46" y="142" width="108" height="56" rx="14" fill="${f}"/><rect x="58" y="96" width="92" height="52" rx="14" fill="${f}" transform="rotate(-6 104 122)"/><rect x="66" y="60" width="78" height="44" rx="12" fill="#f3ead8" stroke="#c9b48a"/>`,
  smock: (f) => `<path fill="${f}" d="M62 48 L92 36 Q100 50 108 36 L138 48 L180 90 L160 112 L142 96 L148 206 L52 206 L58 96 L40 112 L20 90 Z"/>`,
  sneaker: (f) => `<path fill="${f}" d="M26 150 C26 122 56 114 78 102 L106 80 C118 98 140 112 170 124 C186 130 190 150 186 160 L30 160 C27 158 26 154 26 150 Z"/><rect x="24" y="158" width="166" height="16" rx="6" fill="#f6f2ea" stroke="#1f1b16" stroke-width="2"/><path d="M92 98l20 16M100 90l20 16" stroke="#f6f2ea" stroke-width="3"/>`,
  pot: (f) => `<path fill="${f}" d="M50 108 C50 80 150 80 150 108 C172 158 142 208 100 208 C58 208 28 158 50 108 Z"/><ellipse cx="100" cy="96" rx="44" ry="11" fill="#6d3422"/>`,
  tote: (f) => `<path d="M72 98 C72 46 128 46 128 98" fill="none" stroke="#1f1b16" stroke-width="7"/><rect x="46" y="90" width="108" height="118" rx="8" fill="${f}"/>`,
};

export function art(p, label = true) {
  const id = `c${++uid}`;
  return `<svg class="art-svg" viewBox="0 0 200 240" preserveAspectRatio="xMidYMid slice" role="img" ${label ? `aria-label="${p.name}"` : 'aria-hidden="true"'}><defs>${CLOTH[p.cloth](id)}</defs><rect width="200" height="240" fill="${p.bg}"/><ellipse cx="100" cy="222" rx="70" ry="7" fill="#1f1b16" opacity=".08"/>${SHAPE[p.shape](`url(#${id})`)}</svg>`;
}
