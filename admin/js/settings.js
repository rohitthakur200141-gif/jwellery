'use strict';

(() => {
  let toastTimer = null;

  function escHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function showToast(message, isError = false) {
    const el = document.getElementById('settings-toast');
    if (!el) return;
    el.textContent = escHtml(message) ? message : '';
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function populateForm(settings, account) {
    const si = settings.storeInfo || {};
    document.getElementById('s-store-name').value = si.storeName || '';
    document.getElementById('s-support-email').value = si.supportEmail || '';
    document.getElementById('s-support-phone').value = si.supportPhone || '';
    document.getElementById('s-store-address').value = si.storeAddress || '';

    const sf = settings.storefront || {};
    document.getElementById('s-announcement-enabled').checked = Boolean(sf.announcementEnabled);
    document.getElementById('s-show-live-rates').checked = sf.showLiveRates !== false;
    document.getElementById('s-announcement-text').value = sf.announcementText || '';
    document.getElementById('s-announcement-link-label').value = sf.announcementLinkLabel ?? 'EXPLORE';
    document.getElementById('s-announcement-link-url').value = sf.announcementLinkUrl ?? '/collections.html';

    const od = settings.orders || {};
    document.getElementById('s-cod-enabled').checked = od.codEnabled !== false;
    document.getElementById('s-max-qty').value = od.maxQtyPerItem ?? 10;
    document.getElementById('s-default-order-status').value = od.defaultOrderStatus || 'CONFIRMED';

    const sh = settings.shipping || {};
    document.getElementById('s-shipping-charge').value = sh.shippingCharge ?? 0;
    document.getElementById('s-free-threshold').value = sh.freeShippingThreshold ?? 0;

    const tx = settings.tax || {};
    document.getElementById('s-gst-enabled').checked = Boolean(tx.gstEnabled);
    document.getElementById('s-gst-percent').value = tx.gstPercent ?? 3;

    const acc = account || {};
    document.getElementById('a-name').value = acc.name || '';
    document.getElementById('a-phone').value = acc.phone || '';
    document.getElementById('a-email').value = acc.email || '';
    document.getElementById('a-role').value = acc.role || 'admin';
  }

  async function loadSettings() {
    const loadingEl = document.getElementById('settings-loading');
    const errEl = document.getElementById('settings-error');
    const errTextEl = document.getElementById('settings-error-text');
    const stackEl = document.getElementById('settings-stack');

    if (loadingEl) loadingEl.hidden = false;
    if (errEl) errEl.hidden = true;
    if (stackEl) stackEl.hidden = true;

    try {
      const res = await fetch('/api/admin/settings', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401) {
        window.location.replace('/login.html?next=/admin/settings.html');
        return;
      }
      if (res.status === 403) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to load settings.');

      populateForm(data.settings || {}, data.account || {});
      if (loadingEl) loadingEl.hidden = true;
      if (stackEl) stackEl.hidden = false;
    } catch (err) {
      if (loadingEl) loadingEl.hidden = true;
      if (errTextEl) errTextEl.textContent = err.message || 'Unable to load settings.';
      if (errEl) errEl.hidden = false;
    }
  }

  async function saveRequest(url, payload, btn, defaultLabel) {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Saving…';
    }
    try {
      const res = await fetch(url, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.status === 401) {
        window.location.replace('/login.html?next=/admin/settings.html');
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to save settings.');
      showToast(data.message || 'Saved successfully.');
      return data;
    } catch (err) {
      showToast(err.message || 'Save failed.', true);
      return null;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = defaultLabel;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('settings-retry-btn')?.addEventListener('click', loadSettings);

    document.getElementById('save-store-info-btn')?.addEventListener('click', e => {
      const storeName = document.getElementById('s-store-name').value.trim();
      if (storeName.length < 2) {
        showToast('Store name must be at least 2 characters.', true);
        return;
      }
      saveRequest('/api/admin/settings', {
        storeInfo: {
          storeName,
          supportEmail: document.getElementById('s-support-email').value.trim(),
          supportPhone: document.getElementById('s-support-phone').value.trim(),
          storeAddress: document.getElementById('s-store-address').value.trim()
        }
      }, e.currentTarget, 'Save Store Info');
    });

    document.getElementById('save-storefront-btn')?.addEventListener('click', e => {
      saveRequest('/api/admin/settings', {
        storefront: {
          announcementEnabled: document.getElementById('s-announcement-enabled').checked,
          announcementText: document.getElementById('s-announcement-text').value.trim(),
          announcementLinkLabel: document.getElementById('s-announcement-link-label').value.trim(),
          announcementLinkUrl: document.getElementById('s-announcement-link-url').value.trim(),
          showLiveRates: document.getElementById('s-show-live-rates').checked
        }
      }, e.currentTarget, 'Save Storefront');
    });

    document.getElementById('save-orders-btn')?.addEventListener('click', e => {
      const maxQtyPerItem = Number(document.getElementById('s-max-qty').value);
      if (!Number.isInteger(maxQtyPerItem) || maxQtyPerItem < 1 || maxQtyPerItem > 20) {
        showToast('Maximum quantity per item must be an integer between 1 and 20.', true);
        return;
      }
      saveRequest('/api/admin/settings', {
        orders: {
          codEnabled: document.getElementById('s-cod-enabled').checked,
          maxQtyPerItem,
          defaultOrderStatus: document.getElementById('s-default-order-status').value
        }
      }, e.currentTarget, 'Save Order Settings');
    });

    document.getElementById('save-shipping-btn')?.addEventListener('click', e => {
      const shippingCharge = Number(document.getElementById('s-shipping-charge').value);
      const freeShippingThreshold = Number(document.getElementById('s-free-threshold').value);
      if (Number.isNaN(shippingCharge) || shippingCharge < 0 || Number.isNaN(freeShippingThreshold) || freeShippingThreshold < 0) {
        showToast('Shipping values must be non-negative numbers.', true);
        return;
      }
      saveRequest('/api/admin/settings', {
        shipping: { shippingCharge, freeShippingThreshold }
      }, e.currentTarget, 'Save Shipping');
    });

    document.getElementById('save-tax-btn')?.addEventListener('click', e => {
      const gstPercent = Number(document.getElementById('s-gst-percent').value);
      if (Number.isNaN(gstPercent) || gstPercent < 0 || gstPercent > 28) {
        showToast('GST percentage must be between 0 and 28.', true);
        return;
      }
      saveRequest('/api/admin/settings', {
        tax: {
          gstEnabled: document.getElementById('s-gst-enabled').checked,
          gstPercent
        }
      }, e.currentTarget, 'Save Tax / GST');
    });

    document.getElementById('save-account-btn')?.addEventListener('click', async e => {
      const name = document.getElementById('a-name').value.trim();
      const phone = document.getElementById('a-phone').value.trim();
      if (name.length < 2) {
        showToast('Name must be at least 2 characters.', true);
        return;
      }
      const data = await saveRequest('/api/admin/settings/account', { name, phone }, e.currentTarget, 'Save Account');
      if (data?.account) {
        const welcomeEl = document.getElementById('admin-welcome');
        const nameEl = document.getElementById('admin-name');
        if (welcomeEl) welcomeEl.textContent = `Welcome back, ${data.account.name.split(/\s+/)[0]}`;
        if (nameEl) nameEl.textContent = data.account.name;
      }
    });

    loadSettings();
  });
})();
