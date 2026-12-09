'use strict';

(() => {
  const BAG_KEY = 'AURIELLE-bag';
  /* Legacy hardcoded checkout metadata kept for reference after MongoDB migration:
  const CATALOG_META = {
    solene: { name: 'Solène', price: 48500, image: 'assets/ring.webp' },
    verdant: { name: 'Verdant', price: 62500, image: 'assets/necklace.webp' },
    lumiere: { name: 'Lumière', price: 38900, image: 'assets/earrings.webp' },
    'ÉÉternelle': { name: 'ÉÉternelle', price: 285000, image: 'assets/diamond-campaign.webp' },
    celeste: { name: 'Céleste', price: 425000, image: 'assets/diamond-necklace.webp' },
    infinite: { name: 'Infinite', price: 185000, image: 'assets/diamond-bracelet.webp' }
  };
  */
  const PRODUCT_ID_ALIASES = {
    eternelle: 'ÉÉternelle',
    ternelle: 'ÉÉternelle'
  };

  let bag = [];
  let currentUserId = null;
  let maxQtyPerItem = 10;
  let codEnabled = true;
  let razorpayEnabled = false;
  let catalogMap = new Map();
  let productsLoading = true;
  let productsError = '';
  let isSubmitting = false;

  function newRequestId() {
    return window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  let requestId = newRequestId();

  function loadBagFromStorage(userId) {
    if (!userId) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(`${BAG_KEY}:${userId}`) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter(x => x && typeof x.id === 'string' && Number.isInteger(x.qty) && x.qty > 0);
    } catch {
      return [];
    }
  }

  function formatMoney(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN');
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function resolveProductMeta(id) {
    if (!id || typeof id !== 'string') return null;
    if (catalogMap.has(id)) return catalogMap.get(id);
    const alias = PRODUCT_ID_ALIASES[id.toLowerCase()];
    return alias ? (catalogMap.get(alias) || null) : null;
  }

  function renderSummary() {
    const itemsEl = document.getElementById('checkout-items');
    const totalEl = document.getElementById('checkout-total');
    const submitBtn = document.getElementById('place-order-btn');

    if (productsLoading) {
      itemsEl.innerHTML = '<p class="checkout-status">Loading order summary…</p>';
      totalEl.textContent = '—';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    if (productsError) {
      itemsEl.innerHTML = `<p class="checkout-status">${escapeHtml(productsError)}</p>`;
      totalEl.textContent = '—';
      if (submitBtn) submitBtn.disabled = true;
      showError(productsError);
      return;
    }

    let total = 0;
    let hasUnavailable = false;
    let exceedsMaxQty = false;

    itemsEl.innerHTML = bag.map(item => {
      const meta = resolveProductMeta(item.id);
      if (!meta) {
        hasUnavailable = true;
        return `
          <div class="checkout-item checkout-item-unavailable">
            <img src="assets/alankar-emblem.png" alt="${escapeHtml(item.id)}">
            <div>
              <strong>${escapeHtml(item.id)}</strong>
              <small>Size: ${escapeHtml(item.size || 'One size')} · Qty: ${item.qty} · No longer available</small>
            </div>
            <strong>—</strong>
          </div>
        `;
      }

      const lineTotal = meta.price * item.qty;
      total += lineTotal;
      const qtyWarn = item.qty > maxQtyPerItem ? ` · Exceeds max (${maxQtyPerItem})` : '';
      if (item.qty > maxQtyPerItem) exceedsMaxQty = true;
      const stockNote = !meta.inStock ? ' · Out of stock' : '';
      if (!meta.inStock) hasUnavailable = true;
      return `
        <div class="checkout-item">
          <img src="${escapeHtml(meta.image)}" alt="${escapeHtml(meta.name)}" onerror="this.src='assets/alankar-emblem.png'">
          <div>
            <strong>${escapeHtml(meta.name)}</strong>
            <small>Size: ${escapeHtml(item.size || 'One size')} · Qty: ${item.qty}${escapeHtml(stockNote)}${escapeHtml(qtyWarn)}</small>
          </div>
          <strong>${formatMoney(lineTotal)}</strong>
        </div>
      `;
    }).join('');

    totalEl.textContent = formatMoney(total);
    const anyPaymentEnabled = codEnabled || razorpayEnabled;
    if (submitBtn) submitBtn.disabled = isSubmitting || !anyPaymentEnabled;
    if (!anyPaymentEnabled) {
      showError('No payment methods are currently available. Please contact support.');
    } else if (exceedsMaxQty) {
      showError(`Maximum ${maxQtyPerItem} units per item allowed per order.`);
    } else if (hasUnavailable) {
      showError('One or more items in your selection are currently unavailable or out of stock.');
    }
  }

  async function loadCatalogProducts() {
    productsLoading = true;
    productsError = '';
    renderSummary();
    try {
      const res = await fetch('/api/products', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load products');
      const data = await res.json();
      if (!data || !Array.isArray(data.products)) throw new Error('Invalid products response');

      const nextMap = new Map();
      for (const raw of data.products) {
        if (!raw || typeof raw.id !== 'string' || !raw.id) continue;
        const regularPrice = Number(raw.price) || 0;
        const rawDp = raw.discountPrice != null && raw.discountPrice !== '' ? Number(raw.discountPrice) : null;
        const discountPrice = (rawDp != null && Number.isFinite(rawDp) && rawDp >= 0 && rawDp < regularPrice) ? rawDp : null;
        const effectivePrice = discountPrice != null ? discountPrice : regularPrice;
        nextMap.set(raw.id, {
          id: raw.id,
          name: raw.name || raw.id,
          price: effectivePrice,
          regularPrice,
          discountPrice,
          image: raw.image || 'assets/alankar-emblem.png',
          inStock: raw.inStock !== undefined ? Boolean(raw.inStock) : Number(raw.stockQuantity ?? 0) > 0,
          stockQuantity: Number(raw.stockQuantity ?? 0)
        });
      }
      catalogMap = nextMap;
      productsLoading = false;
      productsError = '';
      renderSummary();
    } catch {
      productsLoading = false;
      productsError = 'Unable to load current product details. Please refresh and try again.';
      renderSummary();
    }
  }

  function showError(msg) {
    const el = document.getElementById('checkout-error');
    el.textContent = msg;
    el.hidden = false;
  }

  function clearError() {
    const el = document.getElementById('checkout-error');
    el.textContent = '';
    el.hidden = true;
  }

  function applyAddressToForm(addr) {
    if (!addr) return;
    document.getElementById('c-street').value = addr.street || '';
    document.getElementById('c-city').value = addr.city || '';
    document.getElementById('c-state').value = addr.state || '';
    document.getElementById('c-pincode').value = addr.pincode || '';
  }

  async function loadLoggedInAddresses() {
    try {
      const [profRes, addrRes] = await Promise.all([
        fetch('/api/profile', { method: 'GET', credentials: 'same-origin' }),
        fetch('/api/profile/addresses', { method: 'GET', credentials: 'same-origin' })
      ]);
      if (profRes.ok) {
        const profData = await profRes.json().catch(() => ({}));
        const p = profData.profile;
        if (p) {
          if (!document.getElementById('c-name').value) document.getElementById('c-name').value = p.name || '';
          if (!document.getElementById('c-email').value) document.getElementById('c-email').value = p.email || '';
          if (!document.getElementById('c-phone').value) document.getElementById('c-phone').value = p.phone || '';
        }
      }
      if (!addrRes.ok) return;
      const addrData = await addrRes.json().catch(() => ({}));
      const list = addrData.addresses || [];
      if (!list.length) return;

      const box = document.getElementById('saved-addresses-box');
      const sel = document.getElementById('saved-address-select');
      if (!box || !sel) return;

      sel.innerHTML = list.map(a =>
        `<option value="${escapeHtml(a.id)}" ${a.isDefault ? 'selected' : ''}>${escapeHtml(a.label || 'Home')} — ${escapeHtml(a.street)}, ${escapeHtml(a.city)} (${escapeHtml(a.pincode)})</option>`
      ).join('') + '<option value="">Enter a different address</option>';

      const def = list.find(a => a.isDefault) || list[0];
      if (def) applyAddressToForm(def);

      sel.addEventListener('change', () => {
        const chosen = list.find(a => a.id === sel.value);
        if (chosen) applyAddressToForm(chosen);
      });
      box.hidden = false;
    } catch {
      // Guest checkout continues normally without saved addresses
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const emptyEl = document.getElementById('checkout-empty');
    const shellEl = document.getElementById('checkout-shell');
    const confEl = document.getElementById('checkout-confirmation');

    try {
      const meRes = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      const meData = meRes.ok ? await meRes.json().catch(() => null) : null;
      if (!meData?.authenticated || !meData.user?.id) {
        window.location.href = `/login.html?next=${encodeURIComponent('/checkout.html')}`;
        return;
      }
      currentUserId = String(meData.user.id);
    } catch {
      window.location.href = `/login.html?next=${encodeURIComponent('/checkout.html')}`;
      return;
    }

    try {
      const setRes = await fetch('/api/settings/public', { credentials: 'same-origin', cache: 'no-store' });
      if (setRes.ok) {
        const setData = await setRes.json().catch(() => null);
        const rawMax = setData?.orders?.maxQtyPerItem;
        if (Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 20) {
          maxQtyPerItem = rawMax;
        }
        if (typeof setData?.orders?.codEnabled === 'boolean') {
          codEnabled = setData.orders.codEnabled;
        }
        if (typeof setData?.orders?.razorpayEnabled === 'boolean') {
          razorpayEnabled = setData.orders.razorpayEnabled;
        }
      }
    } catch {}

    const codOpt = document.getElementById('payment-opt-cod');
    const rzOpt = document.getElementById('payment-opt-razorpay');
    const codRadio = document.querySelector('input[name="paymentMethod"][value="COD"]');
    const rzRadio = document.querySelector('input[name="paymentMethod"][value="RAZORPAY"]');
    const unavailMsg = document.getElementById('payment-unavailable-msg');
    const submitBtn = document.getElementById('place-order-btn');

    function getSelectedPaymentMethod() {
      const checked = document.querySelector('input[name="paymentMethod"]:checked');
      if (!checked || checked.disabled) return null;
      return checked.value;
    }

    function updateSubmitButtonLabel() {
      if (!submitBtn || isSubmitting) return;
      const method = getSelectedPaymentMethod();
      submitBtn.textContent = method === 'RAZORPAY' ? 'Proceed to Pay' : 'Place Order';
    }

    function syncPaymentOptions() {
      if (codOpt) codOpt.hidden = !codEnabled;
      if (rzOpt) rzOpt.hidden = false;
      if (codRadio) {
        codRadio.disabled = !codEnabled;
        if (!codEnabled) codRadio.checked = false;
      }
      if (rzRadio) {
        rzRadio.disabled = false;
      }
      const rzNote = document.getElementById('razorpay-opt-note');
      if (rzNote) {
        rzNote.textContent = razorpayEnabled
          ? 'Cards, UPI, Netbanking & Wallets — secured by Razorpay'
          : 'Currently unavailable — online payment is not configured yet';
      }

      const current = getSelectedPaymentMethod();
      if (!current) {
        if (codEnabled && codRadio) codRadio.checked = true;
        else if (rzRadio) rzRadio.checked = true;
      }

      const anyEnabled = codEnabled || razorpayEnabled;
      if (unavailMsg) unavailMsg.hidden = anyEnabled;
      if (submitBtn && !isSubmitting) submitBtn.disabled = !anyEnabled;
      updateSubmitButtonLabel();
    }

    document.querySelectorAll('input[name="paymentMethod"]').forEach(radio => {
      radio.addEventListener('change', () => {
        clearError();
        if (radio.value === 'RAZORPAY' && radio.checked && !razorpayEnabled) {
          showError('Online payment (Razorpay) is currently unavailable. Please choose Cash on Delivery.');
        }
        updateSubmitButtonLabel();
      });
    });

    syncPaymentOptions();

    bag = loadBagFromStorage(currentUserId);
    try {
      const stateRes = await fetch('/api/profile/storefront-state', { credentials: 'same-origin', cache: 'no-store' });
      if (stateRes.ok) {
        const stateData = await stateRes.json().catch(() => null);
        if (Array.isArray(stateData?.bag)) {
          bag = stateData.bag.filter(x => x && typeof x.id === 'string' && Number.isInteger(x.qty) && x.qty > 0);
        }
      }
    } catch {}

    if (!bag.length) {
      emptyEl.hidden = false;
      return;
    }

    shellEl.hidden = false;
    loadCatalogProducts();
    loadLoggedInAddresses();

    const form = document.getElementById('checkout-form');

    function clearCartAndShowConfirmation(order) {
      try {
        if (currentUserId) localStorage.removeItem(`${BAG_KEY}:${currentUserId}`);
        localStorage.removeItem(BAG_KEY);
      } catch {}
      fetch('/api/profile/storefront-state', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bag: [] })
      }).catch(() => {});

      shellEl.hidden = true;
      confEl.hidden = false;
      document.getElementById('conf-order-id').textContent = order?.orderId || '—';
      document.getElementById('conf-order-total').textContent = formatMoney(order?.totalAmount || 0);

      const subtitleEl = document.getElementById('conf-subtitle');
      const statusEl = document.getElementById('conf-payment-status');
      const pidRow = document.getElementById('conf-payment-id-row');
      const pidEl = document.getElementById('conf-payment-id');

      if (order?.paymentMethod === 'RAZORPAY') {
        if (subtitleEl) subtitleEl.textContent = 'Your online payment has been verified and your Alankar Jewellery order is confirmed.';
        if (statusEl) statusEl.textContent = `Online Payment (${order.paymentStatus || 'PAID'})`;
        if (pidRow && pidEl && order.razorpayPaymentId) {
          pidEl.textContent = order.razorpayPaymentId;
          pidRow.hidden = false;
        }
      } else {
        if (subtitleEl) subtitleEl.textContent = 'Your Alankar Jewellery order has been placed via Cash on Delivery.';
        if (statusEl) statusEl.textContent = `Cash on Delivery (${order?.paymentStatus || 'PENDING'})`;
        if (pidRow) pidRow.hidden = true;
      }
    }

    async function cancelPendingRazorpayOrder(rzOrderId, reqId) {
      try {
        await fetch('/api/orders/razorpay/cancel', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ razorpayOrderId: rzOrderId, requestId: reqId })
        });
      } catch {}
      requestId = newRequestId();
    }

    function resetSubmittingState() {
      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = !(codEnabled || razorpayEnabled);
      updateSubmitButtonLabel();
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (isSubmitting) return;
      clearError();

      const selectedMethod = getSelectedPaymentMethod();
      if (!selectedMethod) {
        showError('Please select an available payment method.');
        return;
      }
      if (selectedMethod === 'COD' && !codEnabled) {
        showError('Cash on Delivery (COD) is currently unavailable.');
        return;
      }
      if (selectedMethod === 'RAZORPAY' && !razorpayEnabled) {
        showError('Online payment (Razorpay) is currently unavailable. Please choose Cash on Delivery.');
        return;
      }

      const overLimit = bag.find(x => x.qty > maxQtyPerItem);
      if (overLimit) {
        showError(`Maximum ${maxQtyPerItem} units per item allowed per order.`);
        return;
      }

      const customer = {
        name: document.getElementById('c-name').value.trim(),
        email: document.getElementById('c-email').value.trim(),
        phone: document.getElementById('c-phone').value.trim()
      };
      const address = {
        street: document.getElementById('c-street').value.trim(),
        city: document.getElementById('c-city').value.trim(),
        state: document.getElementById('c-state').value.trim(),
        pincode: document.getElementById('c-pincode').value.trim()
      };
      const items = bag.map(x => ({ id: x.id, size: x.size || 'One size', qty: x.qty }));

      if (selectedMethod === 'COD') {
        isSubmitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = 'Placing order…';
        try {
          const res = await fetch('/api/orders', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, paymentMethod: 'COD', customer, address, items })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            showError(data.error || 'Unable to place your order. Please try again.');
            return;
          }
          clearCartAndShowConfirmation(data.order);
        } catch {
          showError('Network error while placing your order. Please try again.');
        } finally {
          resetSubmittingState();
        }
        return;
      }

      if (typeof window.Razorpay !== 'function') {
        showError('Online payment gateway could not be loaded. Please refresh or choose Cash on Delivery.');
        return;
      }

      isSubmitting = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Initiating payment…';

      let createData;
      try {
        const res = await fetch('/api/orders/razorpay/create', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestId, customer, address, items })
        });
        createData = await res.json().catch(() => ({}));
        if (!res.ok || !createData?.razorpayOrderId || !createData?.keyId) {
          showError(createData?.error || 'Unable to initiate online payment. Please try again.');
          resetSubmittingState();
          return;
        }
      } catch {
        showError('Network error while initiating payment. Please try again.');
        resetSubmittingState();
        return;
      }

      const activeRzOrderId = createData.razorpayOrderId;
      const activeReqId = requestId;
      let paymentHandled = false;

      const rzp = new window.Razorpay({
        key: createData.keyId,
        amount: createData.amount,
        currency: createData.currency || 'INR',
        name: 'Alankar Jewellery',
        description: `Order ${createData.order?.orderId || ''}`.trim(),
        order_id: activeRzOrderId,
        prefill: {
          name: customer.name,
          email: customer.email,
          contact: customer.phone
        },
        notes: {
          orderId: createData.order?.orderId || ''
        },
        theme: { color: '#2C104A' },
        handler: async response => {
          paymentHandled = true;
          submitBtn.disabled = true;
          submitBtn.textContent = 'Verifying payment…';
          try {
            const vRes = await fetch('/api/orders/razorpay/verify', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_order_id: response?.razorpay_order_id || activeRzOrderId,
                razorpay_payment_id: response?.razorpay_payment_id || '',
                razorpay_signature: response?.razorpay_signature || ''
              })
            });
            const vData = await vRes.json().catch(() => ({}));
            if (!vRes.ok) {
              showError(vData.error || 'Payment verification failed. Please contact support if amount was debited.');
              resetSubmittingState();
              return;
            }
            clearCartAndShowConfirmation(vData.order);
          } catch {
            showError('Network error while verifying your payment. Please refresh or check your orders.');
            resetSubmittingState();
          }
        },
        modal: {
          ondismiss: async () => {
            if (paymentHandled) return;
            paymentHandled = true;
            await cancelPendingRazorpayOrder(activeRzOrderId, activeReqId);
            showError('Payment was cancelled. Your bag is preserved — you may retry or choose another payment method.');
            resetSubmittingState();
          }
        }
      });

      if (typeof rzp.on === 'function') {
        rzp.on('payment.failed', async failResp => {
          if (paymentHandled) return;
          paymentHandled = true;
          try {
            if (typeof rzp.close === 'function') rzp.close();
          } catch {}
          await cancelPendingRazorpayOrder(activeRzOrderId, activeReqId);
          const desc = failResp?.error?.description || 'Payment failed. Please try again or choose another payment method.';
          showError(desc);
          resetSubmittingState();
        });
      }

      try {
        submitBtn.textContent = 'Awaiting payment…';
        rzp.open();
      } catch {
        await cancelPendingRazorpayOrder(activeRzOrderId, activeReqId);
        showError('Unable to open payment window. Please try again.');
        resetSubmittingState();
      }
    });
  });
})();
