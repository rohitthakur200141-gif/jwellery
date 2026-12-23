'use strict';

(() => {
  const FALLBACK_IMAGE = '/assets/alankar-emblem.png';

  function resolveImage(src) {
    if (!src || typeof src !== 'string') return FALLBACK_IMAGE;
    if (src.startsWith('/') || src.startsWith('http://') || src.startsWith('https://')) {
      return src;
    }
    return `/${src}`;
  }

  function escapeHtml(text) {
    const store = window.AlankarStorefront;
    if (store && typeof store.escHtml === 'function') {
      return store.escHtml(text);
    }
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  async function initCollectionsListing() {
    const loadingEl = document.getElementById('collections-loading');
    const emptyEl = document.getElementById('collections-empty');
    const gridEl = document.getElementById('collections-showcase-grid');
    if (!gridEl) return;

    try {
      const res = await fetch('/api/collections', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Unable to load collections.');
      const data = await res.json();
      const collections = Array.isArray(data.collections)
        ? data.collections.filter(c => c && c.active !== false)
        : [];

      loadingEl.hidden = true;
      if (!collections.length) {
        gridEl.hidden = true;
        emptyEl.hidden = false;
        return;
      }

      const store = window.AlankarStorefront;
      if (store && typeof store.mergeProducts === 'function') {
        for (const col of collections) {
          if (Array.isArray(col.products)) {
            store.mergeProducts(col.products);
          }
        }
      }

      emptyEl.hidden = true;
      gridEl.innerHTML = collections.map(c => {
        const count = Number(c.productCount ?? (Array.isArray(c.productIds) ? c.productIds.length : 0));
        const href = `/collection.html?id=${encodeURIComponent(c.id)}`;
        const banner = resolveImage(c.bannerImage);
        return `
          <a class="collection-story-card" href="${escapeHtml(href)}" title="${escapeHtml(c.name)}">
            <span class="collection-story-ring">
              <img src="${escapeHtml(banner)}" alt="${escapeHtml(c.name)}" loading="lazy" onerror="this.src='${FALLBACK_IMAGE}'">
              <span class="collection-story-count">${count}</span>
            </span>
            <span class="collection-story-name">${escapeHtml(c.name)}</span>
          </a>
        `;
      }).join('');
      gridEl.hidden = false;
    } catch {
      loadingEl.hidden = true;
      gridEl.hidden = true;
      emptyEl.hidden = false;
    }
  }

  async function initCollectionDetail() {
    const loadingEl = document.getElementById('collection-loading');
    const notFoundEl = document.getElementById('collection-not-found');
    const viewEl = document.getElementById('collection-detail-view');
    const gridEl = document.getElementById('collection-products-grid');
    const emptyProductsEl = document.getElementById('collection-products-empty');
    if (!viewEl || !gridEl) return;

    const params = new URLSearchParams(window.location.search);
    const collectionId = (params.get('id') || '').trim();
    if (!collectionId) {
      loadingEl.hidden = true;
      notFoundEl.hidden = false;
      return;
    }

    let collection = null;
    let assignedProducts = [];
    let activeFilter = 'all';

    function renderAssignedProducts() {
      const store = window.AlankarStorefront;
      if (!store) return;

      const sortVal = document.getElementById('collection-sort')?.value || 'featured';
      let list = assignedProducts.filter(p => store.matchesCategory(p, activeFilter));
      if (sortVal === 'price-low') list.sort((a, b) => a.price - b.price);
      if (sortVal === 'price-high') list.sort((a, b) => b.price - a.price);

      document.querySelectorAll('[data-coll-filter]').forEach(btn => {
        const isActive = btn.dataset.collFilter === activeFilter;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      });

      const countEl = document.getElementById('collection-filtered-count');
      if (countEl) {
        countEl.textContent = `${list.length} ${list.length === 1 ? 'piece' : 'pieces'}`;
      }

      if (!list.length) {
        gridEl.innerHTML = '';
        emptyProductsEl.hidden = false;
        return;
      }

      emptyProductsEl.hidden = true;
      gridEl.innerHTML = store.productCards(list);
    }

    try {
      const res = await fetch(`/api/collections/${encodeURIComponent(collectionId)}`, {
        credentials: 'same-origin'
      });
      if (!res.ok) {
        loadingEl.hidden = true;
        notFoundEl.hidden = false;
        return;
      }

      const data = await res.json();
      collection = data.collection;
      const rawProducts = Array.isArray(data.products) ? data.products : [];
      if (!collection) {
        loadingEl.hidden = true;
        notFoundEl.hidden = false;
        return;
      }

      const store = window.AlankarStorefront;
      if (store && typeof store.mergeProducts === 'function') {
        store.mergeProducts(rawProducts);
      }

      assignedProducts = rawProducts.map(raw => ({
        id: raw.id,
        name: raw.name || raw.id,
        category: raw.category || 'rings',
        price: Number(raw.discountPrice != null ? raw.discountPrice : raw.price) || 0,
        image: resolveImage(raw.image),
        material: raw.material || raw.finish || '',
        tag: raw.tag || collection.name || 'Curated edit',
        gem: raw.gem || '',
        high: Boolean(raw.high),
        description: raw.description || '',
        finish: raw.finish || 'Yellow gold',
        detail: raw.detail || raw.material || raw.name || '',
        sizes: Array.isArray(raw.sizes) && raw.sizes.length ? raw.sizes : ['One size']
      }));

      document.title = `${collection.name} — Alankar Jewellery`;
      document.getElementById('collection-banner-img').src = resolveImage(collection.bannerImage);
      document.getElementById('collection-banner-img').alt = collection.name;
      document.getElementById('collection-name').textContent = collection.name;
      document.getElementById('collection-description').textContent = collection.description || '';
      const totalCount = assignedProducts.length;
      document.getElementById('collection-piece-count').textContent = `${totalCount} ${totalCount === 1 ? 'Piece' : 'Pieces'}`;

      document.querySelectorAll('[data-coll-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          activeFilter = btn.dataset.collFilter || 'all';
          renderAssignedProducts();
        });
      });
      document.getElementById('collection-sort')?.addEventListener('change', renderAssignedProducts);
      document.getElementById('reset-coll-filter')?.addEventListener('click', () => {
        activeFilter = 'all';
        renderAssignedProducts();
      });
      document.addEventListener('alankar:storefront-updated', renderAssignedProducts);

      loadingEl.hidden = true;
      notFoundEl.hidden = true;
      viewEl.hidden = false;
      renderAssignedProducts();
    } catch {
      loadingEl.hidden = true;
      notFoundEl.hidden = false;
    }
  }

  async function initAllProductsOnCollections() {
    const gridEl = document.getElementById('all-products-grid');
    const statusEl = document.getElementById('all-products-status');
    const countEl = document.getElementById('all-products-count');
    const sortEl = document.getElementById('all-products-sort');
    if (!gridEl) return;

    let allProducts = [];
    let activeFilter = 'all';

    function renderAllProducts() {
      const store = window.AlankarStorefront;
      if (!store) return;

      const rec = typeof store.getRecommendedFilters === 'function' ? store.getRecommendedFilters() : null;
      const effectiveCat = rec ? rec.category : activeFilter;
      const minP = rec ? rec.minPrice : 0;
      const maxP = rec ? rec.maxPrice : Infinity;
      const purity = rec ? rec.purity : 'all';

      const sortVal = sortEl?.value || 'featured';
      let list = allProducts.filter(p =>
        store.matchesCategory(p, effectiveCat)
        && p.price >= minP
        && p.price <= maxP
        && (typeof store.matchesPurity === 'function' ? store.matchesPurity(p, purity) : true)
      );
      if (sortVal === 'price-low') list.sort((a, b) => a.price - b.price);
      if (sortVal === 'price-high') list.sort((a, b) => b.price - a.price);

      document.querySelectorAll('[data-all-filter]').forEach(btn => {
        const isActive = btn.dataset.allFilter === effectiveCat;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      });

      if (countEl) {
        countEl.textContent = `${list.length} ${list.length === 1 ? 'piece' : 'pieces'}`;
      }

      if (!list.length) {
        gridEl.innerHTML = '';
        if (statusEl) {
          statusEl.innerHTML = '<p class="eyebrow">Catalogue</p><h3>No pieces match this category or filter yet.</h3><p>Try selecting another category or resetting filters above.</p>';
          statusEl.hidden = false;
        }
        return;
      }

      if (statusEl) statusEl.hidden = true;
      gridEl.innerHTML = store.productCards(list);
    }

    try {
      const res = await fetch('/api/products', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('Unable to load products.');
      const data = await res.json();
      const rawProducts = Array.isArray(data.products) ? data.products : [];

      const store = window.AlankarStorefront;
      if (store && typeof store.mergeProducts === 'function') {
        store.mergeProducts(rawProducts);
      }

      allProducts = rawProducts.map(raw => {
        const regularPrice = Number(raw.price) || 0;
        const rawDp = raw.discountPrice != null && raw.discountPrice !== '' ? Number(raw.discountPrice) : null;
        const discountPrice = (rawDp != null && Number.isFinite(rawDp) && rawDp >= 0 && rawDp < regularPrice) ? rawDp : null;
        return {
          id: raw.id,
          name: raw.name || raw.id,
          category: raw.category || 'rings',
          price: discountPrice != null ? discountPrice : regularPrice,
          regularPrice,
          discountPrice,
          image: resolveImage(raw.image),
          material: raw.material || raw.finish || '',
          tag: raw.tag || 'Curated edit',
          gem: raw.gem || '',
          high: Boolean(raw.high),
          description: raw.description || '',
          finish: raw.finish || 'Yellow gold',
          detail: raw.detail || raw.material || raw.name || '',
          sizes: Array.isArray(raw.sizes) && raw.sizes.length ? raw.sizes : ['One size']
        };
      });

      document.querySelectorAll('[data-all-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          activeFilter = btn.dataset.allFilter || 'all';
          if (typeof store.setRecommendedCategory === 'function') {
            store.setRecommendedCategory(activeFilter);
          } else {
            renderAllProducts();
          }
        });
      });
      sortEl?.addEventListener('change', renderAllProducts);
      document.addEventListener('alankar:storefront-updated', renderAllProducts);
      document.addEventListener('alankar:rec-filter-change', renderAllProducts);
      renderAllProducts();
    } catch {
      if (countEl) countEl.textContent = 'Catalogue unavailable';
      if (statusEl) {
        statusEl.innerHTML = '<p class="eyebrow">Catalogue</p><h3>Unable to load jewellery pieces right now.</h3><p>Please refresh and try again.</p>';
        statusEl.hidden = false;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const mode = document.body.dataset.collectionsPage;
    if (mode === 'list') {
      initCollectionsListing();
      initAllProductsOnCollections();
    }
    if (mode === 'detail') initCollectionDetail();
  });
})();
