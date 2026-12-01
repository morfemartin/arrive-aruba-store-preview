/*
 * Arrive Aruba — static storefront runtime.
 *
 * GitHub Pages only serves files, so the parts of the Shopify theme that talk to the
 * Shopify server (Ajax cart, predictive search, search results) are answered here, in
 * the browser. The theme's own theme.js runs unchanged: this file intercepts the same
 * endpoints it calls (/cart/add.js, /cart/change.js, /search/suggest) and replies with
 * the markup the theme's sections would have returned.
 *
 * The bag is kept in localStorage. "Check out" hands the bag to the real Shopify store
 * through a cart permalink (https://<store>/cart/<variant>:<qty>,...).
 */
(function () {
  'use strict';

  var DATA = /*__DATA__*/null;
  var STORAGE_KEY = 'arrive-static-cart';
  var nativeFetch = window.fetch.bind(window);

  // ------------------------------------------------------------ helpers
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var money = function (cents) {
    return '$' + (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  var t = function (path, vars) {
    var value = path.split('.').reduce(function (node, key) { return node == null ? node : node[key]; }, DATA.locale);
    if (value && typeof value === 'object') value = vars && vars.count === 1 ? (value.one || value.other) : (value.other || value.one);
    if (value == null) return path;
    return String(value).replace(/\{\{\s*(\w+)\s*\}\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  };
  var imageUrl = function (src, width) { return src ? src + (src.indexOf('?') > -1 ? '&' : '?') + 'width=' + width : ''; };

  // ------------------------------------------------------------ cart state
  var readCart = function () {
    try {
      var lines = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(lines) ? lines.filter(function (l) { return DATA.variants[l.id] && l.quantity > 0; }) : [];
    } catch (e) { return []; }
  };
  var saveCart = function (lines) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines)); } catch (e) { /* private mode */ }
  };
  var cartState = function () {
    var lines = readCart();
    var items = lines.map(function (line, i) {
      var v = DATA.variants[line.id];
      return { line: i + 1, id: line.id, quantity: line.quantity, variant: v, final_line_price: v.price * line.quantity };
    });
    return {
      items: items,
      item_count: items.reduce(function (n, i) { return n + i.quantity; }, 0),
      total_price: items.reduce(function (n, i) { return n + i.final_line_price; }, 0),
    };
  };

  // ------------------------------------------------------------ markup (mirrors the theme sections)
  var closeIcon = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 5 14 14M19 5 5 19" stroke="currentColor" stroke-width="1.5"/></svg>';
  var lineMedia = function (item, width) {
    if (!item.variant.image) return '<span class="cart-line-media product-placeholder"></span>';
    return '<img class="cart-line-media" src="' + esc(imageUrl(item.variant.image, width)) + '" alt="' + esc(item.variant.image_alt) + '" loading="lazy" width="' + width + '" height="' + width + '">';
  };

  var drawerHtml = function (sectionId, cart) {
    var body;
    if (!cart.items.length) {
      body = '<div class="cart-empty"><div><p class="serif-heading">' + esc(t('cart.empty')) + '</p><a class="button button--primary" href="' + DATA.base + '/collections/all">' + esc(t('cart.continue_shopping')) + '</a></div></div>';
    } else {
      body = '<div class="cart-lines">' + cart.items.map(function (item) {
        return '<article class="cart-line">' + lineMedia(item, 240) + '<div><a class="cart-line-title" href="' + esc(item.variant.url) + '">' + esc(item.variant.product_title) + '</a>'
          + '<p class="cart-line-meta">' + esc(item.variant.variant_title) + '</p><p>' + money(item.final_line_price) + '</p>'
          + '<div class="cart-line-actions"><div class="quantity quantity--compact"><button type="button" data-quantity-change="-1" aria-label="' + esc(t('products.product.decrease_quantity')) + '">&minus;</button>'
          + '<input type="number" min="0" value="' + item.quantity + '" data-cart-line-input data-line="' + item.line + '" aria-label="' + esc(t('cart.quantity', { product: item.variant.product_title })) + '">'
          + '<button type="button" data-quantity-change="1" aria-label="' + esc(t('products.product.increase_quantity')) + '">+</button></div>'
          + '<button class="link-button" type="button" data-cart-remove data-line="' + item.line + '">' + esc(t('cart.remove')) + '</button></div></div></article>';
      }).join('') + '</div>'
        + '<footer class="cart-drawer-footer"><div class="cart-subtotal"><span>' + esc(t('cart.subtotal')) + '</span><strong>' + money(cart.total_price) + ' USD</strong></div>'
        + '<form action="' + DATA.base + '/cart" method="post"><button class="button button--primary" type="submit" name="checkout">' + esc(t('cart.checkout')) + '</button></form>'
        + '<a class="button" href="' + DATA.base + '/cart">' + esc(t('cart.view_cart')) + '</a></footer>';
    }
    return '<div id="shopify-section-' + esc(sectionId) + '" class="shopify-section">'
      + '<div class="cart-drawer" data-drawer="cart" data-section-id="' + esc(sectionId) + '" aria-hidden="true">'
      + '<button class="drawer-scrim" type="button" data-close-drawer aria-label="Close"></button>'
      + '<div class="cart-drawer-panel" role="dialog" aria-modal="true" aria-label="' + esc(t('cart.title')) + '">'
      + '<header class="cart-drawer-header"><h2>' + esc(t('cart.title')) + '</h2><button class="icon-button" type="button" data-close-drawer aria-label="Close">' + closeIcon + '</button></header>'
      + body + '</div></div></div>';
  };

  var cartPageHtml = function (sectionId, cart) {
    var body;
    if (!cart.items.length) {
      body = '<div class="empty-state"><p class="serif-heading">' + esc(t('cart.empty')) + '</p><a class="button button--primary" href="' + DATA.base + '/collections/all">' + esc(t('cart.continue_shopping')) + '</a></div>';
    } else {
      body = '<div class="cart-page-lines">' + cart.items.map(function (item) {
        return '<article class="cart-line">' + lineMedia(item, 320) + '<div><a class="cart-line-title" href="' + esc(item.variant.url) + '">' + esc(item.variant.product_title) + '</a>'
          + '<p class="cart-line-meta">' + esc(item.variant.variant_title) + '</p><p>' + money(item.final_line_price) + '</p>'
          + '<label class="sr-only" for="CartQuantity-' + item.line + '">' + esc(t('cart.quantity', { product: item.variant.product_title })) + '</label>'
          + '<input id="CartQuantity-' + item.line + '" class="field cart-quantity" type="number" min="0" value="' + item.quantity + '" data-cart-line-input data-line="' + item.line + '"></div></article>';
      }).join('') + '</div>'
        + '<div class="cart-page-footer"><p>' + esc(t('cart.subtotal')) + ' <strong>' + money(cart.total_price) + ' USD</strong></p><p class="cart-line-meta">' + esc(t('cart.note')) + '</p>'
        + '<form action="' + DATA.base + '/cart" method="post"><button class="button button--primary" type="submit" name="checkout">' + esc(t('cart.checkout')) + '</button></form></div>';
    }
    return '<div id="shopify-section-' + esc(sectionId) + '" class="shopify-section"><section class="main-cart section-space" data-section-id="' + esc(sectionId) + '"><div class="page-width">'
      + '<header class="section-header"><div><p class="eyebrow">Arrive Aruba</p><h1 class="serif-heading">' + esc(t('cart.title')) + '</h1></div></header>'
      + body + '</div></section></div>';
  };

  var sectionsFor = function (requested, cart) {
    var out = {};
    var drawer = document.querySelector('[data-drawer="cart"]');
    var page = document.querySelector('.main-cart');
    String(requested || '').split(',').forEach(function (id) {
      if (!id) return;
      if (drawer && drawer.dataset.sectionId === id) out[id] = drawerHtml(id, cart);
      if (page && page.dataset.sectionId === id) out[id] = cartPageHtml(id, cart);
    });
    return out;
  };

  var updateCounts = function (cart) {
    document.querySelectorAll('.cart-link, .product-nav-cart').forEach(function (button) {
      var badge = button.querySelector('.cart-count');
      if (cart.item_count > 0) {
        if (!badge) { badge = document.createElement('span'); badge.className = 'cart-count'; button.appendChild(badge); }
        badge.textContent = cart.item_count;
      } else if (badge) {
        badge.remove();
      }
    });
  };

  var renderCartEverywhere = function () {
    var cart = cartState();
    var drawer = document.querySelector('[data-drawer="cart"]');
    var page = document.querySelector('.main-cart');
    var ids = [drawer && drawer.dataset.sectionId, page && page.dataset.sectionId].filter(Boolean).join(',');
    var html = sectionsFor(ids, cart);
    Object.keys(html).forEach(function (id) {
      var current = document.getElementById('shopify-section-' + id);
      if (!current) return;
      var next = new DOMParser().parseFromString(html[id], 'text/html').getElementById('shopify-section-' + id);
      if (next) current.replaceWith(next);
    });
    updateCounts(cart);
  };

  var jsonResponse = function (body, status) {
    return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  };

  // ------------------------------------------------------------ cart endpoints
  var addToCart = function (form) {
    var id = Number(form.get('id'));
    var quantity = Math.max(1, Number(form.get('quantity') || 1));
    if (!DATA.variants[id]) return jsonResponse({ status: 422, message: 'Cart Error', description: 'This piece is not available.' }, 422);
    var lines = readCart();
    var existing = lines.filter(function (l) { return l.id === id; })[0];
    if (existing) existing.quantity += quantity; else lines.push({ id: id, quantity: quantity });
    saveCart(lines);
    var cart = cartState();
    window.setTimeout(function () { updateCounts(cart); }, 0);
    var v = DATA.variants[id];
    return jsonResponse({ id: id, quantity: quantity, title: v.product_title, variant_title: v.variant_title, price: v.price, url: v.url, sections: sectionsFor(form.get('sections'), cart) });
  };

  var changeCart = function (payload) {
    var lines = readCart();
    var index = Number(payload.line) - 1;
    if (lines[index]) {
      if (Number(payload.quantity) <= 0) lines.splice(index, 1);
      else lines[index].quantity = Number(payload.quantity);
    }
    saveCart(lines);
    var cart = cartState();
    window.setTimeout(function () { updateCounts(cart); }, 0);
    return jsonResponse({ item_count: cart.item_count, total_price: cart.total_price, sections: sectionsFor(payload.sections, cart) });
  };

  // ------------------------------------------------------------ search
  var matches = function (query) {
    var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return DATA.search.filter(function (entry) { return words.every(function (w) { return entry.text.indexOf(w) > -1; }); });
  };

  var predictive = function (query) {
    var found = matches(query).slice(0, 4);
    var inner = found.length
      ? '<ul class="predictive-list" role="listbox">' + found.map(function (e) { return e.predictive; }).join('') + '</ul>'
      : '<p>' + esc(t('search.no_results')) + '</p>';
    return new Response('<div id="shopify-section-predictive-search" class="shopify-section">' + inner + '</div>', { headers: { 'Content-Type': 'text/html' } });
  };

  var renderSearchPage = function () {
    var section = document.querySelector('.main-search');
    if (!section) return;
    var query = new URLSearchParams(window.location.search).get('q');
    if (!query) return;
    var found = matches(query);
    var heading = section.querySelector('h1');
    if (heading) heading.textContent = t('search.results_for', { terms: query });
    var input = section.querySelector('input[name="q"]');
    if (input) input.value = query;
    var wrap = document.createElement('div');
    wrap.innerHTML = '<p>' + esc(t('search.result_count', { count: found.length })) + '</p>'
      + (found.length
        ? '<div class="product-grid search-grid">' + found.map(function (e) { return e.card; }).join('') + '</div>'
        : '<div class="empty-state"><p>' + esc(t('search.no_results')) + '</p></div>');
    section.querySelector('.page-width').append.apply(section.querySelector('.page-width'), Array.prototype.slice.call(wrap.childNodes));
  };

  // ------------------------------------------------------------ fetch bridge
  window.fetch = function (input, init) {
    var requestUrl = typeof input === 'string' ? input : (input && input.url) || '';
    var target;
    try { target = new URL(requestUrl, window.location.href); } catch (e) { return nativeFetch(input, init); }
    if (target.origin === window.location.origin && target.pathname.indexOf(DATA.base + '/') === 0) {
      var route = target.pathname.slice(DATA.base.length);
      if (route === '/cart/add.js' || route === '/cart/add') {
        var body = init && init.body;
        var form = body instanceof FormData ? body : new FormData();
        if (!(body instanceof FormData) && typeof body === 'string') {
          try { var parsed = JSON.parse(body); Object.keys(parsed).forEach(function (k) { form.append(k, parsed[k]); }); } catch (e) { /* ignore */ }
        }
        return Promise.resolve(addToCart(form));
      }
      if (route === '/cart/change.js' || route === '/cart/change') {
        var payload = {};
        try { payload = JSON.parse(init && init.body || '{}'); } catch (e) { /* ignore */ }
        return Promise.resolve(changeCart(payload));
      }
      if (route === '/cart.js') {
        var cart = cartState();
        return Promise.resolve(jsonResponse({ item_count: cart.item_count, total_price: cart.total_price, items: cart.items }));
      }
      if (route === '/search/suggest' || route === '/search/suggest.json') {
        return Promise.resolve(predictive(target.searchParams.get('q')));
      }
      if (route.indexOf('/recommendations/products') === 0) {
        return Promise.resolve(new Response('', { headers: { 'Content-Type': 'text/html' } }));
      }
    }
    return nativeFetch(input, init);
  };

  // ------------------------------------------------------------ checkout hand-off + no-JS fallbacks
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    var action = form.getAttribute('action') || '';
    if (action === DATA.base + '/cart' && event.submitter && event.submitter.name === 'checkout') {
      event.preventDefault();
      var lines = readCart();
      if (!lines.length) return;
      window.location.href = DATA.store + '/cart/' + lines.map(function (l) { return l.id + ':' + l.quantity; }).join(',');
      return;
    }
    if (action === DATA.base + '/cart/add' && !event.defaultPrevented) {
      event.preventDefault();
      addToCart(new FormData(form));
      window.location.href = DATA.base + '/cart';
    }
  });

  document.addEventListener('DOMContentLoaded', function () {
    renderCartEverywhere();
    renderSearchPage();
  });
})();
