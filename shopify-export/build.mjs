// Renders the Arrive Aruba Shopify theme (Liquid) into a static site for GitHub Pages.
//
// Usage:
//   node shopify-export/build.mjs --theme ../arrive-aruba-shopify-theme --out docs --base /arrive-aruba-store-preview
//
// Inputs:  the theme repository (morfemartin/arrive-aruba-shopify-theme) and
//          shopify-export/store-data.json (catalog snapshot from the Shopify Admin API).
// Output:  a folder of plain HTML pages + the theme assets, plus static-store.js, which
//          replaces the server-side features (cart, search, recommendations) in the browser.

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Liquid, Drop, Tag, Hash, evalToken } from 'liquidjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []),
);
const THEME = path.resolve(args.theme || path.join(here, '..', '..', 'arrive-aruba-shopify-theme'));
const OUT = path.resolve(args.out || path.join(here, '..', 'docs'));
const BASE = (args.base ?? '/arrive-aruba-store-preview').replace(/\/$/, '');
// Optional: replace the home page's video hero with the 3D window Journey from
// arrive-aruba-3d-journey. --journey points at that repository; --journey-url is
// where its files (figma-hero.css, journey-organic.*, vendor/, preview-assets/) are served.
const JOURNEY = args.journey ? path.resolve(args.journey) : null;
const JOURNEY_URL = (args['journey-url'] ?? `${BASE}/`).replace(/\/?$/, '/');
const data = JSON.parse(fs.readFileSync(path.join(here, 'store-data.json'), 'utf8'));
const LIVE = data.shop.url.replace(/\/$/, '');

// Content fingerprints for cache busting: GitHub Pages lets browsers keep files for
// 10 minutes, so every script and stylesheet URL carries a hash of its content.
const fingerprint = (...files) => {
  const hash = crypto.createHash('sha1');
  for (const file of files) if (fs.existsSync(file)) hash.update(fs.readFileSync(file));
  return hash.digest('hex').slice(0, 10);
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\*[\s\S]*?\*\/\s*/, ''));
const locale = readJson(path.join(THEME, 'locales/en.default.json'));
const settingsSchema = readJson(path.join(THEME, 'config/settings_schema.json'));
const settingsData = readJson(path.join(THEME, 'config/settings_data.json')).current;

// ---------------------------------------------------------------- data model

const cents = (amount) => Math.round(Number(amount) * 100);
const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ');
};

class ImageDrop extends Drop {
  constructor(img) {
    super();
    Object.assign(this, { src: img.url, url: img.url, width: img.width, height: img.height, alt: img.alt || '', id: img.id });
    this.aspect_ratio = img.width / img.height;
  }
  valueOf() { return this.src; }
}

class OptionValueDrop extends Drop {
  constructor(value, option) {
    super();
    this.name = value.name;
    this.label = value.name;
    this.option = option;
    this.swatch = value.swatch ? { color: { rgb: hexToRgb(value.swatch), hex: value.swatch }, image: null } : null;
    this.available = true;
  }
  valueOf() { return this.name; }
}

const url = (p) => `${BASE}${p}`;

const products = data.products.map((raw) => {
  const media = raw.media.map((m, i) => {
    const preview = new ImageDrop(m);
    return { id: m.id, alt: m.alt || '', media_type: 'image', position: i + 1, preview_image: preview, src: preview.src, width: m.width, height: m.height, aspect_ratio: preview.aspect_ratio };
  });
  const mediaById = Object.fromEntries(media.map((m) => [m.id, m]));
  const variants = raw.variants.map((v) => {
    const fm = v.media ? mediaById[v.media] : null;
    const variant = {
      id: v.id,
      title: v.options.join(' / '),
      name: `${raw.title} - ${v.options.join(' / ')}`,
      options: v.options,
      option1: v.options[0] ?? null,
      option2: v.options[1] ?? null,
      option3: v.options[2] ?? null,
      price: cents(v.price),
      compare_at_price: v.compare_at_price ? cents(v.compare_at_price) : null,
      available: v.available,
      sku: v.sku || '',
      featured_media: fm,
      featured_image: fm ? fm.preview_image : null,
      image: fm ? fm.preview_image : null,
      url: url(`/products/${raw.handle}?variant=${v.id}`),
    };
    return variant;
  });
  const options_with_values = raw.options.map((o, i) => {
    const option = { name: o.name, position: i + 1, selected_value: variants[0].options[i] };
    option.values = o.values.map((value) => new OptionValueDrop(value, option));
    return option;
  });
  const prices = variants.map((v) => v.price);
  const compare = variants.map((v) => v.compare_at_price || 0);
  const first = variants.find((v) => v.available) || variants[0];
  const product = {
    id: raw.id,
    handle: raw.handle,
    title: raw.title,
    url: url(`/products/${raw.handle}`),
    vendor: raw.vendor,
    type: raw.type,
    tags: raw.tags,
    description: raw.description,
    content: raw.description,
    price: Math.min(...prices),
    price_min: Math.min(...prices),
    price_max: Math.max(...prices),
    price_varies: Math.min(...prices) !== Math.max(...prices),
    compare_at_price: Math.max(...compare) || null,
    compare_at_price_max: Math.max(...compare),
    compare_at_price_min: Math.min(...compare),
    available: variants.some((v) => v.available),
    media,
    images: media.map((m) => m.preview_image),
    featured_media: media[0] || null,
    featured_image: media[0]?.preview_image || null,
    options: raw.options.map((o) => o.name),
    options_with_values,
    variants,
    selected_or_first_available_variant: first,
    first_available_variant: first,
    selected_variant: null,
    has_only_default_variant: false,
    metafields: { custom: {}, reviews: {}, judgeme: {} },
    object_type: 'product',
  };
  return product;
});
const productByHandle = Object.fromEntries(products.map((p) => [p.handle, p]));

const makeCollection = (handle, title, description, list) => ({
  id: handle,
  handle,
  title,
  description,
  url: url(`/collections/${handle}`),
  products: list,
  products_count: list.length,
  all_products_count: list.length,
  image: null,
  featured_image: list[0]?.featured_image || null,
  filters: [],
  sort_by: '',
  default_sort_by: 'manual',
  sort_options: [],
});
const collections = Object.fromEntries(
  data.collections.map((c) => [c.handle, makeCollection(c.handle, c.title, c.description, c.products.map((h) => productByHandle[h]).filter(Boolean))]),
);
collections.all = makeCollection('all', 'Products', '', products);

const linklists = Object.fromEntries(
  Object.entries(data.menus).map(([handle, links]) => [handle, { handle, links: links.map((l) => ({ title: l.title, url: l.url, links: [] })) }]),
);

const shopImage = (ref) => {
  const name = String(ref).replace('shopify://shop_images/', '');
  const img = data.shop_images[name];
  return img ? new ImageDrop(img) : null;
};

// Theme policies live in the theme repo; the privacy policy is Shopify's generated one.
const policyPages = [
  ['refund-policy', 'Refund & Returns Policy', 'docs/policies/refund-policy.html'],
  ['shipping-policy', 'Shipping Policy', 'docs/policies/shipping-policy.html'],
  ['terms-of-service', 'Terms of Service', 'docs/policies/terms-of-service.html'],
].filter(([, , file]) => fs.existsSync(path.join(THEME, file))).map(([handle, title, file]) => ({
  handle,
  title,
  url: url(`/policies/${handle}`),
  body: fs.readFileSync(path.join(THEME, file), 'utf8').replace(/^[\s\S]*<body[^>]*>|<\/body>[\s\S]*$/gi, ''),
}));
const policy = Object.fromEntries(policyPages.map((p) => [p.handle.replace(/-/g, '_'), p]));
// Shopify hosts the generated privacy policy publicly; link to it rather than copying it.
policy.privacy_policy = { title: 'Privacy Policy', url: data.shop.privacy_policy_url };

const shop = {
  name: data.shop.name,
  url: LIVE,
  domain: LIVE.replace(/^https?:\/\//, ''),
  email: data.shop.email,
  description: null,
  currency: data.shop.currency,
  customer_accounts_enabled: false,
  refund_policy: policy.refund_policy,
  shipping_policy: policy.shipping_policy,
  terms_of_service: policy.terms_of_service,
  privacy_policy: policy.privacy_policy,
  policies: policyPages,
};

const settings = {};
for (const group of settingsSchema) for (const s of group.settings || []) if (s.id) settings[s.id] = s.default ?? null;
Object.assign(settings, settingsData);
for (const group of settingsSchema) for (const s of group.settings || []) {
  if (s.type === 'image_picker') settings[s.id] = settings[s.id] ? shopImage(settings[s.id]) : null;
}
settings.type_body_font = { family: 'Work Sans', fallback_families: 'sans-serif' };

const routes = {
  root_url: `${BASE}/`,
  cart_url: url('/cart'),
  cart_add_url: url('/cart/add'),
  cart_change_url: url('/cart/change'),
  search_url: url('/search'),
  predictive_search_url: url('/search/suggest'),
  collections_url: url('/collections'),
  all_products_collection_url: url('/collections/all'),
  product_recommendations_url: url('/recommendations/products'),
  account_url: `${LIVE}/account`,
  account_login_url: `${LIVE}/account/login`,
};

const emptyCart = { item_count: 0, items: [], 'empty?': true, empty: true, total_price: 0, currency: { iso_code: data.shop.currency }, note: '' };

// ---------------------------------------------------------------- liquid engine

const engine = new Liquid({
  root: [path.join(THEME, 'snippets')],
  extname: '.liquid',
  strictFilters: false,
  strictVariables: false,
  jsTruthy: false,
  cache: true,
});

const lookup = (key) => key.split('.').reduce((node, part) => (node == null ? node : node[part]), locale);
const interpolate = (text, vars) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] ?? ''));

engine.registerFilter('t', (key, ...rest) => {
  const vars = Object.fromEntries(rest.filter(Array.isArray));
  let value = lookup(key);
  if (value && typeof value === 'object') value = vars.count === 1 ? (value.one ?? value.other) : (value.other ?? value.one);
  if (value == null) return key;
  return interpolate(String(value), vars);
});

const assetUrl = (name) => `${BASE}/assets/${name}?v=${fingerprint(path.join(THEME, 'assets', name))}`;
engine.registerFilter('asset_url', assetUrl);
engine.registerFilter('asset_img_url', assetUrl);
engine.registerFilter('file_url', (name) => assetUrl(name));

class ImageUrl extends Drop {
  constructor(image, width, height) {
    super();
    this.image = image;
    this.w = width;
    this.h = height;
  }
  build(width = this.w) {
    const src = String(this.image.src || this.image);
    if (!width) return src;
    return `${src}${src.includes('?') ? '&' : '?'}width=${width}${this.h ? `&height=${this.h}&crop=center` : ''}`;
  }
  valueOf() { return this.build(); }
  toString() { return this.build(); }
}

engine.registerFilter('image_url', (image, ...rest) => {
  if (!image) return '';
  const opts = Object.fromEntries(rest.filter(Array.isArray));
  const img = typeof image === 'string' ? { src: image } : image.preview_image || image;
  return new ImageUrl(img, opts.width, opts.height);
});
engine.registerFilter('img_url', (image) => (image ? String(image.src || image) : ''));

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Shopify marks generated tags as HTML-safe: a trailing `| escape` (as in
// `image_tag: alt: x | escape`) leaves them intact. Reproduce that.
class SafeHtml extends Drop {
  constructor(html) { super(); this.html = html; }
  valueOf() { return this.html; }
  toString() { return this.html; }
}
const htmlEscape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
engine.registerFilter('escape', (v) => (v instanceof SafeHtml ? v : htmlEscape(v instanceof Drop ? v.valueOf() : v)));
engine.registerFilter('default', (v, fallback, ...rest) => {
  const allowFalse = rest.some((r) => Array.isArray(r) && r[0] === 'allow_false' && r[1]);
  const raw = v instanceof Drop ? v.valueOf() : v;
  const empty = raw == null || raw === '' || (Array.isArray(raw) && !raw.length) || (raw === false && !allowFalse);
  return empty ? fallback : v;
});
engine.registerFilter('image_tag', (input, ...rest) => {
  if (!input) return '';
  const opts = Object.fromEntries(rest.filter(Array.isArray));
  const iu = input instanceof ImageUrl ? input : new ImageUrl({ src: String(input) });
  const img = iu.image;
  const width = iu.w || img.width;
  const ratio = img.width && img.height ? img.height / img.width : null;
  const attrs = {};
  if (opts.class) attrs.class = opts.class;
  attrs.src = iu.build();
  if (opts.widths) {
    attrs.srcset = String(opts.widths).split(',').map((w) => w.trim()).filter(Boolean)
      .filter((w) => !img.width || Number(w) <= img.width)
      .map((w) => `${iu.build(Number(w))} ${w}w`).join(', ');
    if (!attrs.srcset) delete attrs.srcset;
  }
  if (opts.sizes) attrs.sizes = opts.sizes;
  attrs.alt = opts.alt ?? img.alt ?? '';
  if (width) attrs.width = img.width ? Math.min(width, img.width) : width;
  if (attrs.width && ratio) attrs.height = Math.round(attrs.width * ratio);
  for (const [k, v] of Object.entries(opts)) {
    if (['class', 'widths', 'sizes', 'alt', 'width', 'height', 'preload'].includes(k)) continue;
    attrs[k] = v;
  }
  if (!attrs.loading) attrs.loading = 'lazy';
  return new SafeHtml(`<img ${Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}>`);
});

engine.registerFilter('stylesheet_tag', (href, ...rest) => {
  const opts = Object.fromEntries(rest.filter(Array.isArray));
  const preload = opts.preload ? `<link rel="preload" href="${href}" as="style">` : '';
  return `${preload}<link href="${href}" rel="stylesheet" type="text/css" media="all">`;
});
engine.registerFilter('script_tag', (src) => `<script src="${src}" type="text/javascript"></script>`);

const money = (c) => `$${(Number(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
engine.registerFilter('money', money);
engine.registerFilter('money_with_currency', (c) => `${money(c)} ${data.shop.currency}`);
engine.registerFilter('money_without_currency', (c) => (Number(c || 0) / 100).toFixed(2));
engine.registerFilter('money_without_trailing_zeros', (c) => money(c).replace(/\.00$/, ''));

const toPlain = (value, seen = new WeakSet()) => {
  if (value instanceof ImageUrl) return value.build();
  if (value instanceof Drop && typeof value.valueOf === 'function' && !(value instanceof ImageDrop) && !(value instanceof OptionValueDrop)) return value.valueOf();
  if (Array.isArray(value)) return value.map((v) => toPlain(v, seen));
  if (value && typeof value === 'object') {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) if (k !== 'option') out[k] = toPlain(v, seen);
    seen.delete(value);
    return out;
  }
  return value;
};
engine.registerFilter('json', (value) => JSON.stringify(toPlain(value) ?? null));
engine.registerFilter('handle', (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
engine.registerFilter('handleize', (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
engine.registerFilter('metafield_tag', (field) => (field && field.value != null ? String(field.value) : String(field ?? '')));
engine.registerFilter('metafield_text', (field) => (field && field.value != null ? String(field.value) : String(field ?? '')));
engine.registerFilter('default_errors', () => '');
engine.registerFilter('payment_button', () => '');
engine.registerFilter('font_face', () => '');
engine.registerFilter('font_url', () => '');
engine.registerFilter('video_tag', () => '');
engine.registerFilter('external_video_tag', () => '');
engine.registerFilter('model_viewer_tag', () => '');
engine.registerFilter('link_to', (text, href) => `<a href="${href}">${text}</a>`);
engine.registerFilter('within', (u) => u);
engine.registerFilter('structured_data', (product) => {
  if (!product) return '{}';
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    url: `${LIVE}/products/${product.handle}`,
    image: product.images.map((i) => i.src),
    description: String(product.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    brand: { '@type': 'Brand', name: product.vendor },
    offers: product.variants.map((v) => ({
      '@type': 'Offer',
      price: (v.price / 100).toFixed(2),
      priceCurrency: data.shop.currency,
      availability: v.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: `${LIVE}/products/${product.handle}?variant=${v.id}`,
    })),
  });
});

// Tags that only matter inside Shopify.
const rawBlockTag = (end, render = () => '') => ({
  parse(token, remainTokens) {
    this.tpl = [];
    let closed = false;
    while (remainTokens.length) {
      const t = remainTokens.shift();
      if (t.name === end) { closed = true; break; }
      this.tpl.push(t.getText());
    }
    if (!closed) throw new Error(`tag ${token.name} not closed`);
  },
  * render() { return render(this.tpl.join('')); },
});
engine.registerTag('schema', rawBlockTag('endschema'));
engine.registerTag('doc', rawBlockTag('enddoc'));
engine.registerTag('javascript', rawBlockTag('endjavascript', (js) => `<script>${js}</script>`));
engine.registerTag('stylesheet', rawBlockTag('endstylesheet', (css) => `<style>${css}</style>`));

const blockWithBody = (endName, wrap) => ({
  parse(token, remainTokens) {
    this.args = token.args;
    this.templates = [];
    const stream = this.liquid.parser.parseStream(remainTokens)
      .on(`tag:${endName}`, () => stream.stop())
      .on('template', (tpl) => this.templates.push(tpl))
      .on('end', () => { throw new Error(`tag ${token.getText()} not closed`); });
    stream.start();
  },
  * render(ctx, emitter) {
    yield* wrap.call(this, ctx, emitter);
  },
});

engine.registerTag('style', blockWithBody('endstyle', function* (ctx, emitter) {
  const html = yield this.liquid.renderer.renderTemplates(this.templates, ctx);
  emitter.write(`<style data-shopify>${html}</style>`);
}));

// {% form 'type', object, key: value %}
engine.registerTag('form', blockWithBody('endform', function* (ctx, emitter) {
  const tokenizerArgs = this.args;
  const [typeExpr, ...restParts] = tokenizerArgs.split(',');
  const type = yield this.liquid.evalValue(typeExpr.trim(), ctx);
  const rest = restParts.join(',');
  const firstPart = restParts[0]?.trim() || '';
  let attrSource = rest;
  if (firstPart && !firstPart.includes(':')) attrSource = restParts.slice(1).join(',');
  const hash = new Hash(attrSource.trim().replace(/^,/, ''));
  const attrs = yield hash.render(ctx);
  const actions = {
    product: { action: routes.cart_add_url, extra: 'data-type="add-to-cart-form" enctype="multipart/form-data"' },
    contact: { action: `${LIVE}/contact#contact_form` },
    customer: { action: `${LIVE}/contact#contact_form` },
    localization: { action: `${LIVE}/localization` },
  };
  const conf = actions[type] || { action: `${LIVE}/` };
  const attrHtml = Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ');
  emitter.write(`<form method="post" action="${conf.action}" accept-charset="UTF-8" ${conf.extra || ''} ${attrHtml}><input type="hidden" name="form_type" value="${esc(type)}"><input type="hidden" name="utf8" value="✓">`);
  ctx.push({ form: { errors: null, 'posted_successfully?': false, posted_successfully: false, email: '', id: attrs.id || '' } });
  const html = yield this.liquid.renderer.renderTemplates(this.templates, ctx);
  ctx.pop();
  emitter.write(`${html}</form>`);
}));

engine.registerTag('paginate', blockWithBody('endpaginate', function* (ctx, emitter) {
  ctx.push({ paginate: { pages: 1, current_page: 1, current_offset: 0, items: 0, parts: [], next: null, previous: null, page_size: 50 } });
  const html = yield this.liquid.renderer.renderTemplates(this.templates, ctx);
  ctx.pop();
  emitter.write(html);
}));

engine.registerTag('sections', {
  parse(token) { this.value = token.args.trim(); },
  * render(ctx, emitter) {
    const name = yield this.liquid.evalValue(this.value, ctx);
    const group = readJson(path.join(THEME, 'sections', `${name}.json`));
    const out = [];
    for (const id of group.order) {
      const conf = group.sections[id];
      if (conf.disabled) continue;
      out.push(yield renderSection(conf.type, `sections--${THEME_ID}__${id}`, conf, ctx.getAll(), `shopify-section-group-${name}`));
    }
    emitter.write(out.join('\n'));
  },
});

engine.registerTag('section', {
  parse(token) { this.value = token.args.trim(); },
  * render(ctx, emitter) {
    const name = yield this.liquid.evalValue(this.value, ctx);
    emitter.write(yield renderSection(name, name, { settings: {} }, ctx.getAll()));
  },
});

engine.registerTag('content_for', { parse() {}, * render() { return ''; } });

// ---------------------------------------------------------------- sections

const THEME_ID = '166292815920';
const sectionCache = new Map();
const loadSection = (type) => {
  if (sectionCache.has(type)) return sectionCache.get(type);
  const file = path.join(THEME, 'sections', `${type}.liquid`);
  if (!fs.existsSync(file)) { sectionCache.set(type, null); return null; }
  let source = fs.readFileSync(file, 'utf8');
  const schemaMatch = source.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
  const schema = schemaMatch ? JSON.parse(schemaMatch[1]) : {};
  // App blocks (Judge.me) need the Shopify app runtime; they render nothing here.
  source = source.replace(/\{%-?\s*render\s+block\s*-?%\}/g, '');
  const entry = { tpl: engine.parse(source, file), schema };
  sectionCache.set(type, entry);
  return entry;
};

const resolveSetting = (def, value) => {
  if (value === undefined) value = def.default;
  if (value === undefined || value === null) return def.type === 'checkbox' ? false : null;
  switch (def.type) {
    case 'collection': return value ? collections[value] || null : null;
    case 'product': return value ? productByHandle[value] || null : null;
    case 'link_list': return value ? linklists[value] || null : null;
    case 'image_picker': return value ? shopImage(value) : null;
    case 'video': return null;
    case 'url': return value || '';
    default: return value;
  }
};
const resolveSettings = (defs = [], values = {}) => {
  const out = { ...values };
  for (const def of defs) if (def.id) out[def.id] = resolveSetting(def, values[def.id]);
  return out;
};

async function renderSection(type, id, conf, scope, groupClass = '') {
  const entry = loadSection(type);
  if (!entry) return '';
  const { schema } = entry;
  const blocks = (conf.block_order || Object.keys(conf.blocks || {}))
    .map((bid) => ({ id: bid, ...conf.blocks[bid] }))
    .filter((b) => b && !b.disabled && !String(b.type).startsWith('shopify://'))
    .map((b) => {
      const def = (schema.blocks || []).find((d) => d.type === b.type) || {};
      return { id: b.id, type: b.type, settings: resolveSettings(def.settings, b.settings), shopify_attributes: '' };
    });
  const section = { id, type, settings: resolveSettings(schema.settings, conf.settings || {}), blocks, location: 'template', index: 1 };
  const html = await engine.render(entry.tpl, { section }, { globals: scope });
  const tag = schema.tag || 'div';
  const cls = ['shopify-section', groupClass, schema.class].filter(Boolean).join(' ');
  return `<${tag} id="shopify-section-${id}" class="${cls}">\n${html}\n</${tag}>`;
}

const layoutTpl = engine.parse(fs.readFileSync(path.join(THEME, 'layout/theme.liquid'), 'utf8'));

async function renderPage({ template, templateName, suffix = '', pageType, pathName, scope = {}, title, description }) {
  const tplFile = path.join(THEME, 'templates', `${template}.json`);
  const tpl = readJson(tplFile);
  const baseScope = {
    shop, settings, routes, collections, linklists, cart: emptyCart,
    all_products: productByHandle,
    pages: Object.fromEntries(data.pages.map((p) => [p.handle, p])),
    localization: { available_countries: [], available_languages: [], country: { iso_code: 'AW', currency: { iso_code: 'USD' } }, language: { iso_code: 'en' } },
    request: { locale: { iso_code: 'en' }, page_type: pageType, path: pathName, host: shop.domain, design_mode: false },
    template: { name: templateName || pageType, suffix: suffix || null, directory: null },
    canonical_url: `${LIVE}${pathName === '/' ? '/' : pathName}`,
    page_title: title || '',
    page_description: description || '',
    content_for_header: `<script>window.ArriveStatic=${JSON.stringify({ base: BASE, store: LIVE })};</script><script src="${BASE}/static-store.js?v=${fingerprint(path.join(here, 'static-store.js'), path.join(here, 'store-data.json'), path.join(here, 'build.mjs'))}"></script>`,
    ...scope,
  };
  const useJourney = JOURNEY && pageType === 'index';
  if (useJourney) baseScope.content_for_header += journeyHead();
  const parts = [];
  let journeyOpen = false;
  let handoffSections = 0;
  for (const id of tpl.order) {
    const conf = tpl.sections[id];
    if (conf.disabled) continue;
    if (useJourney && conf.type === 'hero-video') {
      // The Journey's CSS hands off to the next scene through `.aa-figma-hero + #shop`.
      parts.push(journeyHero(), '<div id="shop">');
      journeyOpen = true;
      continue;
    }
    let html = await renderSection(conf.type, `template--${THEME_ID}__${id}`, conf, baseScope);
    if (journeyOpen && handoffSections < 2) {
      // The first scenes after the flash enter with the handoff animation instead of the theme's reveal.
      html = html.replace(/ data-reveal(?=[\s>])/g, ' data-handoff-reveal');
      // The orange band is the first thing the store draws after the white: it opens the scene.
      if (conf.type === 'ticker') html = html.replace('<section class="ticker"', '<section class="ticker" data-handoff-band');
      handoffSections += 1;
    }
    parts.push(html);
  }
  if (journeyOpen) parts.push('</div>');
  const html = await engine.render(layoutTpl, { content_for_layout: parts.join('\n') }, { globals: baseScope });
  return html;
}

// ---------------------------------------------------------------- 3D Journey hero

const journeySource = () => fs.readFileSync(path.join(JOURNEY, 'Arrive Aruba - Homepage.dc.html'), 'utf8');

function journeyHero() {
  const html = journeySource();
  const start = html.indexOf('<section\n  class="aa-figma-hero');
  const end = html.indexOf('</section>', start);
  if (start < 0 || end < 0) throw new Error('Journey hero section not found in the 3D homepage');
  return html.slice(start, end + '</section>'.length)
    .replace(/onClick="\{\{[^}]*\}\}"/g, '')
    .replace(/href="index\.html\?view=web"/g, `href="${BASE}/"`)
    .replace(/(src|srcset|href|data-manifest|data-fallback-poster|poster)="preview-assets\//g, `$1="${JOURNEY_URL}preview-assets/`);
}

function journeyHead() {
  const html = journeySource();
  const version = (file) => (html.match(new RegExp(`${file.replace('.', '\\.')}\\?v=([\\w.-]+)`)) || [])[1];
  const v = (file) => (version(file) ? `?v=${version(file)}` : '');
  return `
<link rel="preload" as="image" href="${JOURNEY_URL}preview-assets/figma-hero/atmosphere-desktop.png" fetchpriority="high">
<link rel="preload" as="image" href="${JOURNEY_URL}preview-assets/journey-organic/mobile/poster.webp" fetchpriority="high">
<link rel="stylesheet" href="${JOURNEY_URL}figma-hero.css?v=${fingerprint(path.join(JOURNEY, 'figma-hero.css'))}">
<link rel="stylesheet" href="${JOURNEY_URL}journey-organic.css?v=${fingerprint(path.join(JOURNEY, 'journey-organic.css'))}">
<script src="${JOURNEY_URL}vendor/gsap.min.js" defer></script>
<script src="${JOURNEY_URL}vendor/ScrollTrigger.min.js" defer></script>
<script src="${BASE}/journey-organic.storefront.js?v=${fingerprint(path.join(JOURNEY, 'journey-organic.js'), path.join(here, 'build.mjs'))}" defer></script>
<script src="${BASE}/journey-autoplay.js?v=${fingerprint(path.join(here, 'journey-autoplay.js'))}" defer></script>
<style>
  /* The store header stays on screen through the Journey, light over the sky and
     cream once the Journey has handed off — as in the 3D prototype's own header. */
  .template-index .site-header--overlay { position: fixed; z-index: 100; background: linear-gradient(to bottom, rgba(5,12,18,.26) 0%, rgba(5,12,18,0) 100%); }
  .template-index .site-header--overlay.is-scrolled { background: linear-gradient(to bottom, rgba(240,240,229,.42) 0%, rgba(240,240,229,.16) 54%, rgba(240,240,229,0) 100%); }
  .template-index .shopify-section-group-header-group { z-index: 100; }
  #shop > .shopify-section:first-child { position: relative; }
  /* Phones land at the very end of the Journey: leave the header's height above the band. */
  @media (max-width: 760px) {
    html .aa-figma-hero + #shop { padding-top: 92px !important; }
  }

  /* ── Handoff: overexposure flash instead of the misty descent ─────────────
     journey-organic.js writes the scroll progress of the Journey (0→1) to
     --aa-progress. The last rendered frames turn misty from ~0.58, so the flash
     starts there: the window burns brighter (--aa-flash-exposure), a bloom grows
     from the aperture until the frame is pure white (--aa-flash-white), and the
     white settles into Cannoli Cream for the store (--aa-flash-cream). */
  .aa-figma-hero[data-journey-organic] {
    --aa-flash-exposure: clamp(0, calc((var(--aa-progress, 0) - 0.56) / 0.22), 1);
    --aa-flash-white: clamp(0, calc((var(--aa-progress, 0) - 0.64) / 0.10), 1);
    --aa-flash-cream: clamp(0, calc((var(--aa-progress, 0) - 0.74) / 0.06), 1);
  }
  .aa-figma-hero[data-journey-organic][data-return-banner="true"] { --aa-flash-exposure: 0; --aa-flash-white: 0; --aa-flash-cream: 0; }
  .aa-figma-hero[data-journey-organic] .aa-cloud-descent { display: none !important; }
  @media (min-width: 761px) {
    /* Phones keep the prototype's filter-free visual for performance; the bloom covers them. */
    .aa-figma-hero[data-journey-organic] .aa-figma-hero__window .aa-organic-visual {
      filter:
        brightness(calc(1 + var(--aa-flash-exposure) * 2.4))
        saturate(calc(1 - var(--aa-flash-exposure) * 0.5))
        contrast(calc(1 - var(--aa-flash-exposure) * 0.2)) !important;
    }
  }
  .aa-figma-hero[data-journey-organic] .aa-figma-hero__window::after {
    opacity: calc(var(--aa-flash-exposure) * 0.95);
    transform: scale(calc(0.8 + var(--aa-flash-exposure) * 0.35));
  }
  .aa-figma-hero[data-journey-organic] .aa-figma-hero__sticky::before {
    inset: -30%;
    background: radial-gradient(ellipse 48% 56% at 50% 48%, #fff 0%, rgba(255,255,255,.92) 30%, rgba(255,253,246,.55) 58%, rgba(255,253,246,0) 80%);
    mix-blend-mode: normal;
    opacity: min(1, calc(var(--aa-flash-exposure) * 1.3));
    transform: scale(calc(0.4 + var(--aa-flash-exposure) * 1.3));
  }
  .aa-figma-hero[data-journey-organic] .aa-figma-hero__sticky::after {
    background: color-mix(in srgb, #f0f0e5 calc(var(--aa-flash-cream) * 100%), #ffffff);
    opacity: max(var(--aa-flash-white), var(--aa-portal-white, 0));
  }

  /* ── Store entrance after the flash ─────────────────────────────────────
     One choreographed scene, played once the white has settled:
       0 ms     the orange band draws open from the centre, like a horizon line
       300 ms   its words rise in and the marquee starts moving
       260 ms   section title
       420 ms+  product cards, 90 ms apart
     The band opens horizontally; everything else rises vertically. --handoff-delay
     is set per element by the script below. */
  [data-handoff-band] {
    clip-path: inset(0 50% 0 50%);
    transition: clip-path .8s cubic-bezier(.83,0,.17,1) var(--handoff-delay, 0s);
  }
  [data-handoff-band].is-handoff-in { clip-path: inset(0 0 0 0); }
  [data-handoff-band] .ticker-track {
    animation-play-state: paused;
    opacity: 0;
    translate: 0 6px;
    transition: opacity .6s ease calc(var(--handoff-delay, 0s) + .3s), translate .7s cubic-bezier(.16,.84,.24,1) calc(var(--handoff-delay, 0s) + .3s);
  }
  [data-handoff-band].is-handoff-in .ticker-track { animation-play-state: running; opacity: 1; translate: 0 0; }
  [data-handoff-reveal] {
    opacity: 0;
    transform: translateY(42px) scale(.965);
    filter: blur(8px);
    transition:
      opacity .9s ease var(--handoff-delay, 0s),
      transform 1.1s cubic-bezier(.16,.84,.24,1) var(--handoff-delay, 0s),
      filter .9s ease var(--handoff-delay, 0s);
  }
  [data-handoff-reveal].is-handoff-in { opacity: 1; transform: none; filter: none; }
  @media (prefers-reduced-motion: reduce) {
    [data-handoff-band] { clip-path: none; transition: none; }
    [data-handoff-band] .ticker-track { animation-play-state: running; opacity: 1; translate: none; transition: none; }
    [data-handoff-reveal] { opacity: 1; transform: none; filter: none; transition: none; }
  }
</style>
<script>
  document.addEventListener('DOMContentLoaded', function () {
    var header = document.querySelector('[data-header].site-header--overlay');
    var hero = document.querySelector('.aa-figma-hero');
    if (header && hero) {
      // Over the white flash the light logo would vanish, so the header turns blue as the frame whitens.
      var update = function () {
        var progress = Number(hero.style.getPropertyValue('--aa-progress') || 0);
        var white = hero.getAttribute('data-return-banner') !== 'true' && progress >= 0.74;
        header.classList.toggle('is-scrolled', white || hero.getBoundingClientRect().bottom < 76);
      };
      new MutationObserver(update).observe(hero, { attributes: true, attributeFilter: ['style', 'data-return-banner'] });
      window.addEventListener('scroll', update, { passive: true });
      window.addEventListener('resize', update);
      update();
    }

    // ── Store entrance scene ──
    var band = document.querySelector('[data-handoff-band]');
    var reveals = Array.prototype.slice.call(document.querySelectorAll('[data-handoff-reveal]'));
    var scene = (band ? [band] : []).concat(reveals);
    if (!scene.length) return;
    var reveal = function (el, delayMs) {
      el.style.setProperty('--handoff-delay', (delayMs / 1000).toFixed(2) + 's');
      el.classList.add('is-handoff-in');
    };
    if (!('IntersectionObserver' in window)) { scene.forEach(function (el) { reveal(el, 0); }); return; }

    // Timing of each element within the scene: band, title, then cards.
    var cardIndex = 0;
    var timing = scene.map(function (el) {
      if (el === band) return 0;
      if (el.classList.contains('product-card')) return 420 + 90 * cardIndex++;
      return 260;
    });

    var flashDone = function () {
      if (!hero) return true;
      if (hero.getAttribute('data-return-banner') === 'true') return true;
      var progress = Number(hero.style.getPropertyValue('--aa-progress') || 0);
      return progress >= 0.8 || hero.getBoundingClientRect().bottom < window.innerHeight * 0.5;
    };
    var onScreen = function (el) {
      var rect = el.getBoundingClientRect();
      return rect.top < window.innerHeight * 0.94;
    };

    // Pieces still below the screen when the scene plays wait to be scrolled to,
    // then enter in a short stagger of their own — never animate where no one sees it.
    var late = new IntersectionObserver(function (entries) {
      var step = 0;
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        reveal(entry.target, 90 * step++);
        late.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -6% 0px' });

    // While the Journey plays by itself, the scene waits for its landing cue.
    var landed = false;
    document.addEventListener('aa:journey-landing', function () { landed = true; play(); });
    var played = false;
    var play = function () {
      if (played || !flashDone()) return;
      if (window.__aaJourneyAutoplay && !landed) return;
      var anchor = band || scene[0];
      if (!onScreen(anchor)) return;
      played = true;
      scene.forEach(function (el, i) {
        if (onScreen(el)) reveal(el, timing[i]);
        else late.observe(el);
      });
      window.removeEventListener('scroll', play);
    };
    window.addEventListener('scroll', play, { passive: true });
    if (hero) {
      var watcher = new MutationObserver(function () { play(); if (played) watcher.disconnect(); });
      watcher.observe(hero, { attributes: true, attributeFilter: ['style', 'data-return-banner'] });
    }
    play();
  });
</script>`;
}

// ---------------------------------------------------------------- output

const write = (rel, html) => {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

// Links stored as root-relative store paths in theme settings ("/collections/all")
// need the GitHub Pages base path in front of them.
const fixLinks = (html) => html.replace(/(href|action)="\/(?!\/)([^"]*)"/g, (m, attr, rest) => {
  if (rest.startsWith(BASE.replace(/^\//, '') + '/') || `/${rest}` === BASE) return m;
  return `${attr}="${BASE}/${rest}"`;
});

const pageJobs = [];
pageJobs.push(['index.html', { template: 'index', pageType: 'index', pathName: '/' }]);
pageJobs.push(['collections/index.html', { template: 'list-collections', templateName: 'list-collections', pageType: 'list-collections', pathName: '/collections', title: 'Collections' }]);
for (const c of Object.values(collections)) {
  pageJobs.push([`collections/${c.handle}/index.html`, { template: 'collection', pageType: 'collection', pathName: `/collections/${c.handle}`, scope: { collection: c } }]);
}
for (const p of products) {
  const others = products.filter((o) => o.handle !== p.handle);
  pageJobs.push([`products/${p.handle}/index.html`, {
    template: 'product', pageType: 'product', pathName: `/products/${p.handle}`,
    scope: { product: p, recommendations: { 'performed?': true, performed: true, products: others, products_count: others.length } },
  }]);
}
for (const pg of data.pages) {
  const template = pg.template_suffix && fs.existsSync(path.join(THEME, 'templates', `page.${pg.template_suffix}.json`)) ? `page.${pg.template_suffix}` : 'page';
  pageJobs.push([`pages/${pg.handle}/index.html`, {
    template, templateName: 'page', suffix: pg.template_suffix, pageType: 'page', pathName: `/pages/${pg.handle}`,
    scope: { page: { ...pg, content: pg.body, url: url(`/pages/${pg.handle}`) } },
  }]);
}
for (const pol of policyPages) {
  pageJobs.push([`policies/${pol.handle}/index.html`, {
    template: 'page', pageType: 'policy', templateName: 'policy', pathName: `/policies/${pol.handle}`, title: `${pol.title} | Arrive Aruba`,
    scope: { page: { handle: pol.handle, title: pol.title, content: pol.body, url: pol.url } },
  }]);
}
pageJobs.push(['cart/index.html', { template: 'cart', pageType: 'cart', pathName: '/cart', title: 'Your bag' }]);
pageJobs.push(['search/index.html', { template: 'search', pageType: 'search', pathName: '/search', title: 'Search', scope: { search: { performed: false, terms: '', results: [], results_count: 0 } } }]);
pageJobs.push(['404.html', { template: '404', pageType: '404', pathName: '/404', title: 'Page not found' }]);

// --in-place writes into a folder that also holds other files (e.g. the root of
// arrive-aruba-3d-journey): only the paths this build generates are replaced.
const GENERATED = ['index.html', '404.html', 'collections', 'products', 'pages', 'policies', 'cart', 'search', 'static-store.js', 'journey-organic.storefront.js', 'journey-autoplay.js'];
if ('in-place' in args) {
  for (const entry of GENERATED) fs.rmSync(path.join(OUT, entry), { recursive: true, force: true });
} else {
  fs.rmSync(OUT, { recursive: true, force: true });
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
for (const [rel, job] of pageJobs) {
  write(rel, fixLinks(await renderPage(job)));
  console.log('page', rel);
}

// Search data for the browser (search page + predictive search), rendered with the theme's own card snippet.
const cardTpl = engine.parse(`{% render 'product-card', product: product, show_wishlist: true, delay: 0 %}`);
const predictiveTpl = engine.parse(`<li><a class="predictive-card" href="{{ product.url }}">{% if product.featured_media %}{{ product.featured_media.preview_image | image_url: width: 240 | image_tag: loading: 'lazy', alt: product.title | escape }}{% else %}<span class="product-placeholder"></span>{% endif %}<span><strong>{{ product.title }}</strong><br>{{ product.price | money }}</span></a></li>`);
const searchIndex = [];
for (const p of products) {
  searchIndex.push({
    handle: p.handle,
    text: [p.title, p.vendor, p.type, p.tags.join(' '), p.options_with_values.map((o) => o.values.map(String).join(' ')).join(' '), p.description.replace(/<[^>]+>/g, ' ')].join(' ').toLowerCase(),
    card: fixLinks(await engine.render(cardTpl, { product: p }, { globals: { settings, routes, shop, request: { page_type: 'search' } } })),
    predictive: fixLinks(await engine.render(predictiveTpl, { product: p })),
  });
}
const variantIndex = {};
for (const p of products) for (const v of p.variants) {
  variantIndex[v.id] = { product_title: p.title, handle: p.handle, url: v.url, variant_title: v.title, price: v.price, image: (v.featured_image || p.featured_image)?.src || null, image_alt: p.title };
}

// Theme assets, untouched.
fs.cpSync(path.join(THEME, 'assets'), path.join(OUT, 'assets'), { recursive: true });
const runtime = fs.readFileSync(path.join(here, 'static-store.js'), 'utf8')
  .replace('/*__DATA__*/null', JSON.stringify({ base: BASE, store: LIVE, locale: { cart: locale.cart, search: locale.search, products: { product: { decrease_quantity: locale.products?.product?.decrease_quantity, increase_quantity: locale.products?.product?.increase_quantity } } }, variants: variantIndex, search: searchIndex }));
fs.writeFileSync(path.join(OUT, 'static-store.js'), runtime);

if (JOURNEY) {
  // The storefront's copy of the Journey exposes its instance on the root element,
  // so journey-autoplay.js can play the second half of it by itself.
  const source = fs.readFileSync(path.join(JOURNEY, 'journey-organic.js'), 'utf8');
  const hook = 'instances.set(root, new OrganicJourney(root));';
  if (!source.includes(hook)) throw new Error('journey-organic.js changed: mount hook not found');
  fs.writeFileSync(
    path.join(OUT, 'journey-organic.storefront.js'),
    '/* Generated by shopify-export/build.mjs from journey-organic.js — do not edit. */\n' +
      source.replace(hook, `${hook}\n    root.__aaJourney = instances.get(root);`),
  );
  fs.copyFileSync(path.join(here, 'journey-autoplay.js'), path.join(OUT, 'journey-autoplay.js'));
}
console.log(`done → ${OUT} (base ${BASE})`);
