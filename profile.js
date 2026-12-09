'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/profile.html';

  let savedAddresses = [];
  let editingAddressId = null;

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function showStatus(msg, type) {
    const el = document.getElementById('profile-status');
    if (!el) return;
    el.textContent = msg;
    el.className = `auth-status ${type}`;
    el.hidden = false;
  }

  function clearStatus() {
    const el = document.getElementById('profile-status');
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('profile-loading');
    const form = document.getElementById('profile-form');
    const saveBtn = document.getElementById('save-profile-btn');

    try {
      const res = await fetch('/api/profile', {
        method: 'GET',
        credentials: 'same-origin'
      });

      if (res.status === 401) {
        window.location.replace(LOGIN_REDIRECT);
        return;
      }

      const data = await res.json().catch(() => ({}));
      loadingEl.hidden = true;

      if (!res.ok || !data.profile) {
        showStatus(data.error || 'Unable to load your profile.', 'error');
        return;
      }

      const p = data.profile;
      const addr = p.savedAddress || {};
      document.getElementById('p-name').value = p.name || '';
      document.getElementById('p-email').value = p.email || '';
      document.getElementById('p-phone').value = p.phone || '';
      document.getElementById('p-street').value = addr.street || '';
      document.getElementById('p-city').value = addr.city || '';
      document.getElementById('p-state').value = addr.state || '';
      document.getElementById('p-pincode').value = addr.pincode || '';
      form.hidden = false;
      document.getElementById('saved-addresses-section').hidden = false;
      await loadSavedAddresses();
    } catch {
      loadingEl.hidden = true;
      showStatus('Network error while loading your profile.', 'error');
      return;
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      clearStatus();
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';

      const payload = {
        name: document.getElementById('p-name').value.trim(),
        phone: document.getElementById('p-phone').value.trim(),
        savedAddress: {
          street: document.getElementById('p-street').value.trim(),
          city: document.getElementById('p-city').value.trim(),
          state: document.getElementById('p-state').value.trim(),
          pincode: document.getElementById('p-pincode').value.trim()
        }
      };

      try {
        const res = await fetch('/api/profile', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.status === 401) {
          window.location.replace(LOGIN_REDIRECT);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showStatus(data.error || 'Could not update profile.', 'error');
          return;
        }
        showStatus('Profile updated successfully.', 'success');
        const chip = document.querySelector('.auth-user-chip');
        if (chip && data.profile?.name) {
          chip.textContent = data.profile.name.split(/\s+/)[0];
        }
      } catch {
        showStatus('Network error while saving your profile.', 'error');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Profile';
      }
    });
    document.getElementById('add-address-btn')?.addEventListener('click', () => openAddressModal(null));
    document.getElementById('close-address-modal')?.addEventListener('click', () => document.getElementById('address-modal').close());
    document.getElementById('address-form')?.addEventListener('submit', saveAddressForm);
  });

  function renderAddresses() {
    const listEl = document.getElementById('saved-addresses-list');
    if (!listEl) return;
    if (!savedAddresses.length) {
      listEl.innerHTML = '<p class="checkout-note">No saved addresses yet. Add one for faster checkout.</p>';
      return;
    }
    listEl.innerHTML = savedAddresses.map(a => `
      <div class="session-card" style="margin-bottom:0;">
        <div class="session-row">
          <span>${escapeHtml(a.label || 'Home')} ${a.isDefault ? '· Default' : ''}</span>
          <strong>${escapeHtml(a.pincode)}</strong>
        </div>
        <p style="font-size:13px; margin:4px 0 10px;">${escapeHtml([a.street, a.city, a.state].filter(Boolean).join(', '))}</p>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          ${a.isDefault ? '' : `<button type="button" class="auth-nav-link" data-default-addr="${escapeHtml(a.id)}">Set Default</button>`}
          <button type="button" class="auth-nav-link" data-edit-addr="${escapeHtml(a.id)}">Edit</button>
          <button type="button" class="auth-nav-link" data-del-addr="${escapeHtml(a.id)}">Delete</button>
        </div>
      </div>
    `).join('');

    listEl.onclick = async e => {
      const defBtn = e.target.closest('[data-default-addr]');
      if (defBtn) {
        const res = await fetch(`/api/profile/addresses/${encodeURIComponent(defBtn.dataset.defaultAddr)}`, {
          method: 'PUT', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isDefault: true })
        });
        if (res.ok) { const d = await res.json(); savedAddresses = d.addresses || []; renderAddresses(); }
        return;
      }
      const editBtn = e.target.closest('[data-edit-addr]');
      if (editBtn) {
        const addr = savedAddresses.find(x => x.id === editBtn.dataset.editAddr);
        if (addr) openAddressModal(addr);
        return;
      }
      const delBtn = e.target.closest('[data-del-addr]');
      if (delBtn) {
        const res = await fetch(`/api/profile/addresses/${encodeURIComponent(delBtn.dataset.delAddr)}`, {
          method: 'DELETE', credentials: 'same-origin'
        });
        if (res.ok) { const d = await res.json(); savedAddresses = d.addresses || []; renderAddresses(); }
      }
    };
  }

  async function loadSavedAddresses() {
    const res = await fetch('/api/profile/addresses', { method: 'GET', credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    savedAddresses = data.addresses || [];
    renderAddresses();
  }

  function openAddressModal(addr) {
    editingAddressId = addr ? addr.id : null;
    document.getElementById('address-modal-title').innerHTML = addr ? 'Edit <em>Address</em>' : 'Add <em>Address</em>';
    document.getElementById('address-form-error').hidden = true;
    document.getElementById('addr-label').value = addr?.label || 'Home';
    document.getElementById('addr-street').value = addr?.street || '';
    document.getElementById('addr-city').value = addr?.city || '';
    document.getElementById('addr-state').value = addr?.state || '';
    document.getElementById('addr-pincode').value = addr?.pincode || '';
    document.getElementById('addr-default').checked = Boolean(addr?.isDefault);
    document.getElementById('address-modal').showModal();
  }

  async function saveAddressForm(e) {
    e.preventDefault();
    const errEl = document.getElementById('address-form-error');
    errEl.hidden = true;
    const payload = {
      label: document.getElementById('addr-label').value.trim() || 'Home',
      street: document.getElementById('addr-street').value.trim(),
      city: document.getElementById('addr-city').value.trim(),
      state: document.getElementById('addr-state').value.trim(),
      pincode: document.getElementById('addr-pincode').value.trim(),
      isDefault: document.getElementById('addr-default').checked
    };
    const url = editingAddressId ? `/api/profile/addresses/${encodeURIComponent(editingAddressId)}` : '/api/profile/addresses';
    const method = editingAddressId ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errEl.textContent = data.error || 'Could not save address.';
      errEl.hidden = false;
      return;
    }
    savedAddresses = data.addresses || [];
    renderAddresses();
    document.getElementById('address-modal').close();
  }
})();
