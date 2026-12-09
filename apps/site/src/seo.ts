// What search engines and link previews (WhatsApp, Instagram, iMessage, Google) see for each page. Both sites
// are single-page apps whose index.html is the same for every address, so the Worker fills in each page's own
// title, description, canonical address, preview image and structured data (schema.org) before sending it.
import { siteFor } from './routes.ts';

export type CataloguePhoto = { src: string; alt?: string };
export type CatalogueProduct = {
  id: string; name: string; description: string | null; type: string | null; section: string | null;
  priceMinor: number; offerPriceMinor: number | null; photos: CataloguePhoto[];
  colours?: { name: string; photos?: CataloguePhoto[]; sizes?: { availability: string }[] }[];
};
export type CatalogueCollection = { id: string; title: string; copy: string | null; cover: CataloguePhoto | null; photos?: CataloguePhoto[]; productIds?: string[] };
export type Catalogue = { currency?: string; products?: CatalogueProduct[]; collections?: CatalogueCollection[] };

export type PageMeta = {
  title: string;
  description: string;
  /** Path of the page's main address (canonical). */
  path: string;
  /** Absolute address or a site path. */
  image: string;
  type: 'website' | 'product';
  /** Private pages and unknown products stay out of search results. */
  noindex?: boolean;
  /** A product or collection that isn't in the catalogue. */
  notFound?: boolean;
  data: Record<string, unknown>[];
};

const BRAND = 'NY Atelier';
const HOME_IMAGE = '/images/home/for-him.webp';
const SHOP_IMAGE = '/products/product-amani.webp';
const SOCIAL = ['https://www.instagram.com/ny_atelier_/', 'https://www.tiktok.com/@nyatelier', 'https://web.facebook.com/profile.php?id=100063302764394'];
const titled = (name: string) => `${name} — ${BRAND}`;

const WEBSITE: Record<string, { title: string; description: string; image?: string }> = {
  '/': { title: `${BRAND} — Wear Your Story`, description: 'NY Atelier — contemporary African luxury, ready-to-wear fashion and bespoke services in Accra, Ghana.' },
  '/services': { title: titled('Services'), description: 'Bespoke tailoring, made-to-measure pieces, alterations and styling from NY Atelier in Accra, Ghana.', image: '/images/home/for-her.webp' },
  '/our-story': { title: titled('Our Story'), description: 'The house of NY: contemporary expressions in fashion, made with intention in Accra, Ghana.', image: '/images/home/our-story.webp' },
  '/appointment': { title: titled('Book an Appointment'), description: 'Book a fitting, consultation or bespoke appointment with NY Atelier, in person in Accra or by video call.' },
  '/contact': { title: titled('Contact'), description: 'Contact NY Atelier in Accra, Ghana: visit the store, call, or send us a message.' },
};
const SHOP_SECTIONS: Record<string, { title: string; description: string }> = {
  '/': { title: titled('Shop'), description: 'NY Atelier ready-to-wear: considered pieces from the house of NY, made in Accra, Ghana.' },
  '/all': { title: titled('All Pieces'), description: 'Every NY Atelier ready-to-wear piece: shirts, two-piece sets, trousers and more, made in Accra, Ghana.' },
  '/new': { title: titled('New Arrivals'), description: 'The newest NY Atelier ready-to-wear pieces, made in Accra, Ghana.' },
  '/men': { title: titled('Men'), description: 'NY Atelier ready-to-wear for men: shirts, two-piece sets and trousers, made in Accra, Ghana.' },
  '/women': { title: titled('Women'), description: 'NY Atelier ready-to-wear for women, made in Accra, Ghana.' },
  '/accessories': { title: titled('Accessories'), description: 'NY Atelier accessories, made in Accra, Ghana.' },
  '/collections': { title: titled('Collections'), description: 'NY Atelier ready-to-wear collections: each one a story told in cloth, made in Accra, Ghana.' },
};
const PRIVATE_WEBSITE = ['/account', '/appointment/reply'];
const PRIVATE_SHOP = ['/saved'];

const organization = (origin: string) => ({
  '@context': 'https://schema.org', '@type': 'Organization', name: BRAND, url: `${origin}/`,
  logo: `${origin}/ny-mark.svg`, sameAs: SOCIAL,
  address: { '@type': 'PostalAddress', addressLocality: 'Accra', addressCountry: 'GH' },
});

/** "1,200" for 120000 minor units; whole cedis are shown without pesewas, as in the shop. */
const amount = (minor: number) => (minor / 100).toLocaleString('en-GB', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 });
const shorten = (text: string, max = 160) => text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

function productMeta(product: CatalogueProduct, currency: string, origin: string): PageMeta {
  const price = product.offerPriceMinor ?? product.priceMinor;
  const colours = (product.colours ?? []).map(colour => colour.name).filter(Boolean);
  const sizes = (product.colours ?? []).flatMap(colour => colour.sizes ?? []);
  const inStock = sizes.length === 0 || sizes.some(size => size.availability !== 'sold_out');
  const kind = clean(product.type).toLowerCase();
  const description = shorten(clean(product.description)
    || `${product.name}${kind ? `, ${kind}` : ''} from NY Atelier ready-to-wear, made in Accra. ${currency} ${amount(price)}.${colours.length ? ` Available in ${colours.join(', ')}.` : ''}`);
  const images = [...product.photos, ...(product.colours ?? []).flatMap(colour => colour.photos ?? [])].map(photo => photo.src).filter(Boolean);
  const path = `/shop/product/${encodeURIComponent(product.id)}`;
  return {
    title: titled(product.name), description, path, image: images[0] ?? SHOP_IMAGE, type: 'product',
    data: [{
      '@context': 'https://schema.org', '@type': 'Product', name: product.name, description, sku: product.id,
      ...(images.length ? { image: images } : {}), ...(product.type ? { category: product.type } : {}),
      brand: { '@type': 'Brand', name: BRAND },
      offers: {
        '@type': 'Offer', url: `${origin}${path}`, priceCurrency: currency, price: (price / 100).toFixed(2),
        availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: BRAND },
      },
    }],
  };
}

function collectionMeta(collection: CatalogueCollection, catalogue: Catalogue, origin: string): PageMeta {
  const path = `/shop/collections/${encodeURIComponent(collection.id)}`;
  const description = shorten(clean(collection.copy) || `The ${collection.title} collection from NY Atelier ready-to-wear, made in Accra, Ghana.`);
  const pieces = (collection.productIds ?? []).map(id => catalogue.products?.find(product => product.id === id)).filter(product => product !== undefined);
  return {
    title: titled(collection.title), description, path, image: collection.cover?.src ?? collection.photos?.[0]?.src ?? SHOP_IMAGE, type: 'website',
    data: [{
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: collection.title, description, url: `${origin}${path}`,
      ...(pieces.length ? { mainEntity: { '@type': 'ItemList', itemListElement: pieces.map((product, index) => ({ '@type': 'ListItem', position: index + 1, url: `${origin}/shop/product/${encodeURIComponent(product.id)}`, name: product.name })) } } : {}),
    }],
  };
}

/** Whether this page needs the catalogue (a product or collection page). */
export const needsCatalogue = (pathname: string) => /^\/shop\/(product|collections)\/[^/]+\/?$/.test(pathname);

/** The details for one page. `catalogue` is null when it wasn't needed or couldn't be read. */
export function pageMeta(pathname: string, origin: string, catalogue: Catalogue | null): PageMeta {
  const { site, inner } = siteFor(pathname);
  const path = inner.length > 1 ? inner.replace(/\/+$/, '') : inner;
  if (site === 'website') {
    const page = WEBSITE[path];
    const noindex = PRIVATE_WEBSITE.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
    const base = page ?? WEBSITE['/'];
    return { title: base.title, description: base.description, path: page ? path : '/', image: base.image ?? HOME_IMAGE, type: 'website', noindex: noindex || !page,
      data: path === '/' ? [organization(origin), { '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND, url: `${origin}/` }] : [] };
  }
  const shopPath = (page: string) => page === '/' ? '/shop' : `/shop${page}`;
  const product = path.match(/^\/product\/([^/]+)$/);
  const collection = path.match(/^\/collections\/([^/]+)$/);
  if (product || collection) {
    const id = decodeURIComponent((product ?? collection)![1]);
    const found = product ? catalogue?.products?.find(item => item.id === id) : catalogue?.collections?.find(item => item.id === id);
    if (found) return product ? productMeta(found as CatalogueProduct, catalogue?.currency ?? 'GHS', origin) : collectionMeta(found as CatalogueCollection, catalogue!, origin);
    // Unknown id: say so only when the catalogue was read; otherwise send the shop's general details.
    const base = SHOP_SECTIONS['/'];
    return { ...base, path: shopPath(path), image: SHOP_IMAGE, type: 'website', noindex: catalogue !== null, notFound: catalogue !== null, data: [] };
  }
  const section = SHOP_SECTIONS[path];
  const base = section ?? SHOP_SECTIONS['/'];
  return { title: base.title, description: base.description, path: section ? shopPath(path) : '/shop', image: SHOP_IMAGE, type: 'website',
    noindex: !section || PRIVATE_SHOP.includes(path), data: [] };
}

const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON inside a <script> tag: "<" is escaped so the text can never close the tag. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
const absolute = (url: string, origin: string) => /^https?:\/\//.test(url) ? url : `${origin}${url.startsWith('/') ? '' : '/'}${url}`;

/** Puts the page's details into its index.html: replaces the title and description, adds the rest before </head>. */
export function applyMeta(html: string, meta: PageMeta, origin: string, indexable: boolean): string {
  if (!html.includes('</head>')) return html;
  const url = `${origin}${meta.path}`, image = absolute(meta.image, origin);
  const tags = [
    `<link rel="canonical" href="${attr(url)}" />`,
    ...(meta.noindex || !indexable ? ['<meta name="robots" content="noindex" />'] : []),
    `<meta property="og:site_name" content="${BRAND}" />`,
    `<meta property="og:type" content="${meta.type === 'product' ? 'product' : 'website'}" />`,
    `<meta property="og:title" content="${attr(meta.title)}" />`,
    `<meta property="og:description" content="${attr(meta.description)}" />`,
    `<meta property="og:url" content="${attr(url)}" />`,
    `<meta property="og:image" content="${attr(image)}" />`,
    '<meta property="og:locale" content="en_GB" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${attr(meta.title)}" />`,
    `<meta name="twitter:description" content="${attr(meta.description)}" />`,
    `<meta name="twitter:image" content="${attr(image)}" />`,
    ...meta.data.map(item => `<script type="application/ld+json">${scriptJson(item)}</script>`),
  ];
  return html
    // Replacement functions: a string replacement would expand $&, $` and $' found in paths or catalogue text.
    .replace(/<title>[^<]*<\/title>/, () => `<title>${attr(meta.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${attr(meta.description)}" />`)
    .replace('</head>', () => `    ${tags.join('\n    ')}\n  </head>`);
}
