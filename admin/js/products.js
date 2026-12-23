'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/products.html';
  const FALLBACK_IMAGE = '/assets/alankar-emblem.png';

  let currentProducts = [];
  let editingProductId = null;
  let deletingProductId = null;
  let toastTimer = null;
  let searchTimer = null;
  let cachedMetalRates = null;

  function showToast(msg) {
    const el = document.getElementById('admin-toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3000);
  }

  function handleAuthStatus(res) {
    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return false;
    }
    if (res.status === 403) {
      document.getElementById('admin-shell').hidden = true;
      document.getElementById('admin-loading').hidden = true;
      document.getElementById('admin-denied').hidden = false;
      return false;
    }
    return true;
  }

  async function verifyAdminSession() {
    const res = await fetch('/api/admin/health', { method: 'GET', credentials: 'same-origin' });
    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return false;
    }
    if (res.status === 403 || !res.ok) return null;
    return true;
  }

  async function fetchCurrentUser() {
    const res = await fetch('/api/auth/me', { method: 'GET', credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.authenticated ? data.user : null;
  }

  async function performLogout(btn) {
    if (btn) btn.disabled = true;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }
      });
    } finally {
      window.location.replace('/login.html');
    }
  }

  function initSidebarToggle() {
    const sidebar = document.getElementById('admin-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle');
    const closeBtn = document.getElementById('sidebar-close');
    if (!sidebar || !backdrop || !toggleBtn) return;

    function setOpen(open) {
      sidebar.classList.toggle('open', open);
      backdrop.hidden = !open;
      toggleBtn.setAttribute('aria-expanded', String(open));
    }

    toggleBtn.addEventListener('click', () => setOpen(true));
    closeBtn?.addEventListener('click', () => setOpen(false));
    backdrop.addEventListener('click', () => setOpen(false));
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function formatPrice(val) {
    return '₹' + Number(val || 0).toLocaleString('en-IN');
  }

  function resolveImageSrc(path) {
    if (!path) return FALLBACK_IMAGE;
    if (path.startsWith('/') || path.startsWith('http://') || path.startsWith('https://')) return path;
    return '/' + path;
  }

  function renderProducts(list) {
    const loading = document.getElementById('products-loading');
    const empty = document.getElementById('products-empty');
    const wrap = document.getElementById('products-table-wrap');
    const tbody = document.getElementById('products-tbody');

    loading.hidden = true;
    if (!list.length) {
      empty.hidden = false;
      wrap.hidden = true;
      tbody.innerHTML = '';
      return;
    }

    empty.hidden = true;
    wrap.hidden = false;
    tbody.innerHTML = list.map(p => {
      const metalTag = p.pricingMode === 'live_metal'
        ? `<div class="prod-sub" style="color:#4b2078; font-weight:600;">LIVE ${escapeHtml(String(p.metalType || '').toUpperCase())} · ${escapeHtml(String(p.weightGrams || 0))}g</div>`
        : '';
      const priceHtml = p.discountPrice !== null && p.discountPrice !== undefined
        ? `<strong>${formatPrice(p.discountPrice)}</strong> <span class="prod-sub"><s>${formatPrice(p.price)}</s></span>${metalTag}`
        : `<strong>${formatPrice(p.price)}</strong>${metalTag}`;
      const stockBadge = p.inStock
        ? `<span class="badge-pill badge-in">In Stock (${p.stockQuantity})</span>`
        : `<span class="badge-pill badge-out">Out of Stock (0)</span>`;
      const highBadge = p.high ? '<span class="badge-pill badge-gold">Diamonds</span>' : '';

      return `
        <tr>
          <td>
            <div class="prod-cell">
              <img class="prod-thumb" src="${escapeHtml(resolveImageSrc(p.image))}" alt="${escapeHtml(p.name)}">
              <div>
                <span class="prod-name">${escapeHtml(p.name)}</span>
                <span class="prod-sub">${escapeHtml(p.material || p.finish || '')}</span>
              </div>
            </div>
          </td>
          <td><code class="sku-code">${escapeHtml(p.sku)}</code></td>
          <td>${escapeHtml(p.category)}${highBadge}</td>
          <td>${priceHtml}</td>
          <td>${stockBadge}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit="${escapeHtml(p.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete="${escapeHtml(p.id)}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function loadProducts() {
    const params = new URLSearchParams();
    const search = document.getElementById('prod-search').value.trim();
    const category = document.getElementById('prod-category').value;
    const stock = document.getElementById('prod-stock').value;
    const sort = document.getElementById('prod-sort').value;

    if (search) params.set('search', search);
    if (category && category !== 'all') params.set('category', category);
    if (stock && stock !== 'all') params.set('inStock', stock);
    if (sort) params.set('sort', sort);

    document.getElementById('products-loading').hidden = false;
    document.getElementById('products-empty').hidden = true;
    document.getElementById('products-table-wrap').hidden = true;

    const res = await fetch(`/api/admin/products?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json();
    if (!res.ok) {
      document.getElementById('products-loading').textContent = data.error || 'Failed to load products.';
      return;
    }
    currentProducts = data.products || [];
    if (Array.isArray(data.categories)) {
      syncCategoryOptions(data.categories);
    }
    renderProducts(currentProducts);
  }

  function formatCategoryLabel(slug) {
    const known = {
      'watch-accessories': 'Watch Accessories',
      'gold-coins': 'Gold Coins',
      'kids-jewellery': 'Kids Jewellery',
      'nose-pins': 'Nose Pins',
      'mens-jewellery': "Men's Jewellery"
    };
    if (known[slug]) return known[slug];
    return String(slug || '')
      .split('-')
      .filter(Boolean)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  function syncCategoryOptions(categories) {
    const filterSel = document.getElementById('prod-category');
    const formSel = document.getElementById('f-category');
    if (filterSel) {
      const prev = filterSel.value;
      const diamondsOpt = filterSel.querySelector('option[value="diamonds"]');
      for (const slug of categories) {
        if (!filterSel.querySelector(`option[value="${CSS.escape(slug)}"]`)) {
          const opt = document.createElement('option');
          opt.value = slug;
          opt.textContent = formatCategoryLabel(slug);
          filterSel.insertBefore(opt, diamondsOpt || null);
        }
      }
      filterSel.value = prev;
    }
    if (formSel) {
      const prev = formSel.value;
      const customOpt = formSel.querySelector('option[value="__custom__"]');
      for (const slug of categories) {
        if (!formSel.querySelector(`option[value="${CSS.escape(slug)}"]`)) {
          const opt = document.createElement('option');
          opt.value = slug;
          opt.textContent = formatCategoryLabel(slug);
          formSel.insertBefore(opt, customOpt || null);
        }
      }
      if (prev) formSel.value = prev;
    }
  }

  function toggleCustomCategoryInput() {
    const sel = document.getElementById('f-category');
    const customInput = document.getElementById('f-custom-category');
    if (!sel || !customInput) return;
    const isCustom = sel.value === '__custom__';
    customInput.hidden = !isCustom;
    customInput.required = isCustom;
    if (!isCustom) {
      customInput.value = '';
    } else {
      customInput.focus();
    }
  }

  function openProductModal(product = null) {
    const modal = document.getElementById('product-modal');
    const errEl = document.getElementById('product-form-error');
    errEl.hidden = true;
    errEl.textContent = '';

    editingProductId = product ? product.id : null;
    document.getElementById('product-modal-title').textContent = product ? `Edit ${product.name}` : 'Add Product';
    document.getElementById('f-name').value = product?.name || '';
    document.getElementById('f-sku').value = product?.sku || '';
    const catSel = document.getElementById('f-category');
    const prodCat = product?.category || 'rings';
    if (catSel && !catSel.querySelector(`option[value="${CSS.escape(prodCat)}"]`)) {
      const opt = document.createElement('option');
      opt.value = prodCat;
      opt.textContent = formatCategoryLabel(prodCat);
      catSel.insertBefore(opt, catSel.querySelector('option[value="__custom__"]') || null);
    }
    catSel.value = prodCat;
    toggleCustomCategoryInput();
    document.getElementById('f-price').value = product?.basePrice ?? product?.price ?? '';
    document.getElementById('f-discountPrice').value = product?.discountPrice ?? '';
    document.getElementById('f-pricingMode').value = product?.pricingMode || 'fixed';
    document.getElementById('f-metalType').value = product?.metalType || 'gold22';
    document.getElementById('f-weightGrams').value = product?.weightGrams || '';
    document.getElementById('f-makingCharge').value = product?.makingCharge ?? 0;
    document.getElementById('f-stoneCharge').value = product?.stoneCharge ?? 0;
    syncPricingModeUI();
    document.getElementById('f-stockQuantity').value = product?.stockQuantity ?? 0;
    document.getElementById('f-finish').value = product?.finish || 'Yellow gold';
    document.getElementById('f-sizes').value = Array.isArray(product?.sizes) ? product.sizes.join(', ') : 'One size';
    document.getElementById('f-material').value = product?.material || '';
    document.getElementById('f-gem').value = product?.gem || '';
    document.getElementById('f-tag').value = product?.tag || '';
    document.getElementById('f-detail').value = product?.detail || '';
    document.getElementById('f-image').value = product?.image || '';
    document.getElementById('f-image-preview').src = resolveImageSrc(product?.image || '');
    document.getElementById('f-image-file').value = '';
    document.getElementById('f-description').value = product?.description || '';
    document.getElementById('f-high').checked = Boolean(product?.high);
    document.getElementById('f-featured').checked = Boolean(product?.featured);

    modal.showModal();
  }

  function syncPricingModeUI() {
    const mode = document.getElementById('f-pricingMode')?.value || 'fixed';
    const isLive = mode === 'live_metal';
    const liveBox = document.getElementById('live-metal-fields');
    const priceInput = document.getElementById('f-price');
    const dpGroup = document.getElementById('f-discount-group');
    if (liveBox) liveBox.hidden = !isLive;
    if (dpGroup) dpGroup.hidden = isLive;
    if (priceInput) {
      priceInput.required = !isLive;
    }
    updateLivePricePreview();
  }

  function updateLivePricePreview() {
    const previewEl = document.getElementById('f-live-price-preview');
    const mode = document.getElementById('f-pricingMode')?.value || 'fixed';
    if (!previewEl || mode !== 'live_metal') {
      if (previewEl) previewEl.textContent = '';
      return;
    }
    const metal = document.getElementById('f-metalType')?.value || 'gold22';
    const weight = Number(document.getElementById('f-weightGrams')?.value || 0);
    const making = Number(document.getElementById('f-makingCharge')?.value || 0);
    const stone = Number(document.getElementById('f-stoneCharge')?.value || 0);
    const rate = cachedMetalRates && typeof cachedMetalRates[metal] === 'number' ? cachedMetalRates[metal] : 0;

    if (rate > 0 && weight > 0) {
      const est = Math.round((weight * rate) + Math.max(0, making) + Math.max(0, stone));
      previewEl.textContent = `Live calculated price: ${formatPrice(est)} (${weight}g × ${formatPrice(rate)}/gm + ${formatPrice(making + stone)} charges)`;
      const priceInput = document.getElementById('f-price');
      if (priceInput) priceInput.value = String(est);
    } else if (rate > 0) {
      previewEl.textContent = `Current ${metal.toUpperCase()} rate: ${formatPrice(rate)}/gm — enter net weight in grams to preview live price.`;
    } else {
      previewEl.textContent = 'Live metal rate unavailable right now — enter a fallback Price (₹) above.';
    }
  }

  async function loadMetalRatesForPreview() {
    try {
      const res = await fetch('/api/rates', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.rates) {
        cachedMetalRates = data.rates;
        updateLivePricePreview();
      }
    } catch {}
  }

  async function handleImageUpload(file) {
    const errEl = document.getElementById('product-form-error');
    errEl.hidden = true;
    const formData = new FormData();
    formData.append('image', file);

    const res = await fetch('/api/admin/products/upload', {
      method: 'POST',
      credentials: 'same-origin',
      body: formData
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errEl.textContent = data.error || 'Image upload failed.';
      errEl.hidden = false;
      return;
    }
    document.getElementById('f-image').value = data.url;
    document.getElementById('f-image-preview').src = resolveImageSrc(data.url);
    showToast('Image uploaded successfully.');
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('product-form-error');
    const saveBtn = document.getElementById('save-product-btn');
    errEl.hidden = true;

    const sizesRaw = document.getElementById('f-sizes').value;
    const sizes = sizesRaw.split(',').map(s => s.trim()).filter(Boolean);
    const dpRaw = document.getElementById('f-discountPrice').value.trim();
    const skuRaw = document.getElementById('f-sku').value.trim();

    const selectedCategory = document.getElementById('f-category').value;
    const customCategory = document.getElementById('f-custom-category').value.trim();
    const resolvedCategory = selectedCategory === '__custom__' ? customCategory : selectedCategory;
    if (!resolvedCategory) {
      errEl.textContent = 'Please enter a category name.';
      errEl.hidden = false;
      return;
    }

    const pricingMode = document.getElementById('f-pricingMode').value;
    const isLive = pricingMode === 'live_metal';
    const weightGrams = Number(document.getElementById('f-weightGrams').value || 0);
    const makingCharge = Number(document.getElementById('f-makingCharge').value || 0);
    const stoneCharge = Number(document.getElementById('f-stoneCharge').value || 0);
    const priceRaw = document.getElementById('f-price').value.trim();

    if (isLive && (!Number.isFinite(weightGrams) || weightGrams <= 0)) {
      errEl.textContent = 'Please enter a valid net weight (grams) greater than 0 for live gold/silver pricing.';
      errEl.hidden = false;
      return;
    }

    const payload = {
      name: document.getElementById('f-name').value.trim(),
      category: resolvedCategory,
      pricingMode,
      metalType: isLive ? document.getElementById('f-metalType').value : '',
      weightGrams: isLive ? weightGrams : 0,
      makingCharge: isLive ? makingCharge : 0,
      stoneCharge: isLive ? stoneCharge : 0,
      price: priceRaw === '' ? 0 : Number(priceRaw),
      discountPrice: isLive || dpRaw === '' ? null : Number(dpRaw),
      stockQuantity: Number(document.getElementById('f-stockQuantity').value),
      finish: document.getElementById('f-finish').value.trim(),
      sizes: sizes.length ? sizes : ['One size'],
      material: document.getElementById('f-material').value.trim(),
      gem: document.getElementById('f-gem').value.trim(),
      tag: document.getElementById('f-tag').value.trim(),
      detail: document.getElementById('f-detail').value.trim(),
      image: document.getElementById('f-image').value.trim(),
      description: document.getElementById('f-description').value.trim(),
      high: document.getElementById('f-high').checked,
      featured: document.getElementById('f-featured').checked
    };

    if (skuRaw) {
      payload.sku = skuRaw;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      const url = editingProductId
        ? `/api/admin/products/${encodeURIComponent(editingProductId)}`
        : '/api/admin/products';
      const method = editingProductId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'Could not save product.';
        errEl.hidden = false;
        return;
      }

      document.getElementById('product-modal').close();
      showToast(editingProductId ? 'Product updated.' : 'Product created.');
      await loadProducts();
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Product';
    }
  }

  async function confirmDelete() {
    if (!deletingProductId) return;
    const btn = document.getElementById('confirm-delete-btn');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/admin/products/${encodeURIComponent(deletingProductId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Failed to delete product.');
        return;
      }
      document.getElementById('delete-modal').close();
      showToast('Product deleted.');
      await loadProducts();
    } finally {
      deletingProductId = null;
      btn.disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('admin-loading');
    const deniedEl = document.getElementById('admin-denied');
    const shellEl = document.getElementById('admin-shell');

    const deniedLogoutBtn = document.getElementById('denied-logout-btn');
    const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');
    const topbarLogoutBtn = document.getElementById('topbar-logout-btn');

    deniedLogoutBtn?.addEventListener('click', () => performLogout(deniedLogoutBtn));
    sidebarLogoutBtn?.addEventListener('click', () => performLogout(sidebarLogoutBtn));
    topbarLogoutBtn?.addEventListener('click', () => performLogout(topbarLogoutBtn));

    try {
      const authorized = await verifyAdminSession();
      if (authorized === false) return;
      if (authorized === null) {
        loadingEl.hidden = true;
        deniedEl.hidden = false;
        return;
      }

      const user = await fetchCurrentUser();
      const adminName = user?.name || user?.email || 'Administrator';
      document.getElementById('admin-welcome').textContent = `Welcome back, ${adminName.split(/\s+/)[0]}`;
      document.getElementById('admin-name').textContent = adminName;

      loadingEl.hidden = true;
      shellEl.hidden = false;
      initSidebarToggle();

      document.getElementById('add-product-btn').addEventListener('click', () => openProductModal(null));
      document.getElementById('close-product-modal').addEventListener('click', () => document.getElementById('product-modal').close());
      document.getElementById('cancel-product-modal').addEventListener('click', () => document.getElementById('product-modal').close());
      document.getElementById('product-form').addEventListener('submit', handleFormSubmit);

      document.getElementById('f-image').addEventListener('input', e => {
        document.getElementById('f-image-preview').src = resolveImageSrc(e.target.value.trim());
      });
      document.getElementById('f-image-file').addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (file) handleImageUpload(file);
      });

      document.getElementById('products-tbody').addEventListener('click', e => {
        const editBtn = e.target.closest('[data-edit]');
        if (editBtn) {
          const prod = currentProducts.find(p => p.id === editBtn.dataset.edit);
          if (prod) openProductModal(prod);
          return;
        }
        const delBtn = e.target.closest('[data-delete]');
        if (delBtn) {
          const prod = currentProducts.find(p => p.id === delBtn.dataset.delete);
          if (!prod) return;
          deletingProductId = prod.id;
          document.getElementById('delete-modal-text').textContent = `Delete "${prod.name}" (${prod.sku})? This action cannot be undone.`;
          document.getElementById('delete-modal').showModal();
        }
      });

      document.getElementById('cancel-delete-btn').addEventListener('click', () => {
        deletingProductId = null;
        document.getElementById('delete-modal').close();
      });
      document.getElementById('confirm-delete-btn').addEventListener('click', confirmDelete);

      document.getElementById('prod-search').addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadProducts, 250);
      });
      document.getElementById('prod-category').addEventListener('change', loadProducts);
      document.getElementById('f-category').addEventListener('change', toggleCustomCategoryInput);
      document.getElementById('f-pricingMode').addEventListener('change', syncPricingModeUI);
      ['f-metalType', 'f-weightGrams', 'f-makingCharge', 'f-stoneCharge'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updateLivePricePreview);
        document.getElementById(id)?.addEventListener('change', updateLivePricePreview);
      });
      loadMetalRatesForPreview();
      document.getElementById('prod-stock').addEventListener('change', loadProducts);
      document.getElementById('prod-sort').addEventListener('change', loadProducts);

      await loadProducts();
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();
