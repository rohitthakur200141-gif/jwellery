'use strict';

(() => {
  const MAX_HERO_SLIDES = 3;
  let heroSlides = [];
  let pendingUploadCallback = null;
  let toastTimer = null;

  function escHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function resolvePreviewSrc(path) {
    const raw = String(path || '').trim();
    if (!raw) return '/assets/alankar-emblem.png';
    if (raw.startsWith('/') || raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    return `/${raw}`;
  }

  function showToast(msg, isError = false) {
    const el = document.getElementById('hc-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function syncHeroAddButton() {
    const addBtn = document.getElementById('hero-add-slide-btn');
    if (!addBtn) return;
    addBtn.disabled = heroSlides.length >= MAX_HERO_SLIDES;
    addBtn.title = heroSlides.length >= MAX_HERO_SLIDES ? 'Maximum 3 slides allowed' : 'Add a hero slide';
  }

  function renderHeroSlides() {
    const listEl = document.getElementById('hero-slides-list');
    if (!listEl) return;
    syncHeroAddButton();

    if (!heroSlides.length) {
      listEl.innerHTML = '<div class="empty-panel"><p>No slides configured. Click "+ Add Slide" to add up to 3 slides.</p></div>';
      return;
    }

    listEl.innerHTML = heroSlides.map((slide, idx) => `
      <article class="hc-slide-card" data-slide-idx="${idx}">
        <div class="hc-slide-head">
          <strong>Slide ${idx + 1}</strong>
          <div class="hc-slide-controls">
            <label class="hc-toggle">
              <input type="checkbox" data-slide-field="enabled" ${slide.enabled !== false ? 'checked' : ''}>
              <span>Enabled</span>
            </label>
            <button type="button" class="btn btn-outline btn-sm" data-slide-move="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move slide up">↑</button>
            <button type="button" class="btn btn-outline btn-sm" data-slide-move="1" ${idx === heroSlides.length - 1 ? 'disabled' : ''} aria-label="Move slide down">↓</button>
            <button type="button" class="btn btn-outline btn-sm hc-remove-btn" data-slide-remove aria-label="Remove slide">Remove</button>
          </div>
        </div>
        <div class="hc-form-grid">
          <div class="field-group hc-span-2">
            <label>Slide Image</label>
            <div class="hc-image-row">
              <img class="hc-preview" data-slide-preview src="${escHtml(resolvePreviewSrc(slide.image))}" alt="Slide ${idx + 1} preview" onerror="this.src='/assets/alankar-emblem.png'">
              <input type="text" data-slide-field="image" value="${escHtml(slide.image || '')}" placeholder="assets/alankar-showroom.webp">
              <button type="button" class="btn btn-outline btn-sm" data-slide-upload>Upload Image</button>
            </div>
          </div>
          <div class="field-group">
            <label>Heading</label>
            <input type="text" data-slide-field="heading" value="${escHtml(slide.heading || '')}" maxlength="160" required>
          </div>
          <div class="field-group">
            <label>Subtitle</label>
            <input type="text" data-slide-field="subtitle" value="${escHtml(slide.subtitle || '')}" maxlength="240">
          </div>
          <div class="field-group">
            <label>Button Label</label>
            <input type="text" data-slide-field="buttonLabel" value="${escHtml(slide.buttonLabel || '')}" maxlength="60" required>
          </div>
          <div class="field-group">
            <label>Button Destination URL</label>
            <input type="text" data-slide-field="buttonUrl" value="${escHtml(slide.buttonUrl || '')}" maxlength="300" placeholder="#signature or /collections.html" required>
          </div>
        </div>
      </article>
    `).join('');
  }

  function populateSections(sections) {
    const hero = sections.hero_banner || {};
    document.getElementById('hero-enabled').checked = hero.enabled !== false;
    document.getElementById('hero-video-enabled').checked = hero.backgroundVideoEnabled !== false;
    document.getElementById('hero-video-url').value = hero.backgroundVideoUrl || 'assets/alankar-showroom.mp4';
    heroSlides = Array.isArray(hero.slides) ? hero.slides.slice(0, MAX_HERO_SLIDES).map((s, i) => ({ ...s, order: i + 1 })) : [];
    renderHeroSlides();

    const weave = sections.weave_of_the_month || {};
    document.getElementById('weave-enabled').checked = weave.enabled !== false;
    document.getElementById('weave-image').value = weave.image || '';
    document.getElementById('weave-preview').src = resolvePreviewSrc(weave.image);
    document.getElementById('weave-name').value = weave.weaveName || '';
    document.getElementById('weave-heading').value = weave.heading || '';
    document.getElementById('weave-description').value = weave.description || '';
    document.getElementById('weave-btn-label').value = weave.buttonLabel || '';
    document.getElementById('weave-btn-url').value = weave.buttonUrl || '';

    const seasonal = sections.seasonal_highlight || {};
    document.getElementById('seasonal-enabled').checked = seasonal.enabled !== false;
    document.getElementById('seasonal-image').value = seasonal.image || '';
    document.getElementById('seasonal-preview').src = resolvePreviewSrc(seasonal.image);
    document.getElementById('seasonal-title').value = seasonal.title || '';
    document.getElementById('seasonal-description').value = seasonal.description || '';
    document.getElementById('seasonal-btn-label').value = seasonal.buttonLabel || '';
    document.getElementById('seasonal-btn-url').value = seasonal.buttonUrl || '';
  }

  async function loadContent() {
    const loadingEl = document.getElementById('hc-loading');
    const errorEl = document.getElementById('hc-error');
    const errorTextEl = document.getElementById('hc-error-text');
    const stackEl = document.getElementById('hc-sections');

    if (loadingEl) loadingEl.hidden = false;
    if (errorEl) errorEl.hidden = true;
    if (stackEl) stackEl.hidden = true;

    try {
      const res = await fetch('/api/admin/homepage-content', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401 || res.status === 403) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to load homepage content.');

      populateSections(data.sections || {});
      if (loadingEl) loadingEl.hidden = true;
      if (stackEl) stackEl.hidden = false;
    } catch (err) {
      if (loadingEl) loadingEl.hidden = true;
      if (errorTextEl) errorTextEl.textContent = err.message || 'Unable to load homepage content.';
      if (errorEl) errorEl.hidden = false;
    }
  }

  async function saveSection(sectionKey, payload, btnEl, originalLabel) {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Saving…';
    }
    try {
      const res = await fetch(`/api/admin/homepage-content/${encodeURIComponent(sectionKey)}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to save section.');
      showToast(data.message || 'Section saved successfully.');
    } catch (err) {
      showToast(err.message || 'Unable to save section.', true);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = originalLabel;
      }
    }
  }

  function triggerUpload(onSuccess) {
    const input = document.getElementById('hc-image-uploader');
    if (!input) return;
    pendingUploadCallback = onSuccess;
    input.value = '';
    input.click();
  }

  async function handleFileSelected(e) {
    const file = e.target.files?.[0];
    if (!file || !pendingUploadCallback) return;
    const cb = pendingUploadCallback;
    pendingUploadCallback = null;

    const formData = new FormData();
    formData.append('image', file);
    showToast('Uploading image…');

    try {
      const res = await fetch('/api/admin/homepage-content/upload', {
        method: 'POST',
        credentials: 'same-origin',
        body: formData
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || 'Image upload failed.');
      cb(data.url);
      showToast('Image uploaded successfully.');
    } catch (err) {
      showToast(err.message || 'Image upload failed.', true);
    }
  }

  async function handleVideoSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('video', file);
    showToast('Uploading video…');
    try {
      const res = await fetch('/api/admin/homepage-content/upload-video', {
        method: 'POST',
        credentials: 'same-origin',
        body: formData
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || 'Video upload failed.');
      document.getElementById('hero-video-url').value = data.url;
      showToast('Video uploaded successfully.');
    } catch (err) {
      showToast(err.message || 'Video upload failed.', true);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('hc-retry-btn')?.addEventListener('click', loadContent);
    document.getElementById('hc-image-uploader')?.addEventListener('change', handleFileSelected);
    document.getElementById('hc-video-uploader')?.addEventListener('change', handleVideoSelected);
    document.getElementById('hero-video-default-btn')?.addEventListener('click', () => {
      document.getElementById('hero-video-url').value = 'assets/alankar-showroom.mp4';
    });
    document.getElementById('hero-video-upload-btn')?.addEventListener('click', () => {
      const inp = document.getElementById('hc-video-uploader');
      if (inp) { inp.value = ''; inp.click(); }
    });

    // Live image previews for Weave & Seasonal
    document.getElementById('weave-image')?.addEventListener('input', e => {
      document.getElementById('weave-preview').src = resolvePreviewSrc(e.target.value);
    });
    document.getElementById('seasonal-image')?.addEventListener('input', e => {
      document.getElementById('seasonal-preview').src = resolvePreviewSrc(e.target.value);
    });

    document.querySelector('[data-upload-target="weave"]')?.addEventListener('click', () => {
      triggerUpload(url => {
        document.getElementById('weave-image').value = url;
        document.getElementById('weave-preview').src = resolvePreviewSrc(url);
      });
    });

    document.querySelector('[data-upload-target="seasonal"]')?.addEventListener('click', () => {
      triggerUpload(url => {
        document.getElementById('seasonal-image').value = url;
        document.getElementById('seasonal-preview').src = resolvePreviewSrc(url);
      });
    });

    // Hero slide list delegation
    const slidesList = document.getElementById('hero-slides-list');
    slidesList?.addEventListener('input', e => {
      const card = e.target.closest('[data-slide-idx]');
      if (!card) return;
      const idx = Number(card.dataset.slideIdx);
      const field = e.target.dataset.slideField;
      if (!heroSlides[idx] || !field || field === 'enabled') return;
      heroSlides[idx][field] = e.target.value;
      if (field === 'image') {
        const img = card.querySelector('[data-slide-preview]');
        if (img) img.src = resolvePreviewSrc(e.target.value);
      }
    });

    slidesList?.addEventListener('change', e => {
      const card = e.target.closest('[data-slide-idx]');
      if (!card) return;
      const idx = Number(card.dataset.slideIdx);
      if (!heroSlides[idx]) return;
      if (e.target.dataset.slideField === 'enabled') {
        heroSlides[idx].enabled = e.target.checked;
      }
    });

    slidesList?.addEventListener('click', e => {
      const card = e.target.closest('[data-slide-idx]');
      if (!card) return;
      const idx = Number(card.dataset.slideIdx);
      if (!heroSlides[idx]) return;

      if (e.target.hasAttribute('data-slide-remove')) {
        heroSlides.splice(idx, 1);
        heroSlides.forEach((s, i) => { s.order = i + 1; });
        renderHeroSlides();
        return;
      }

      if (e.target.hasAttribute('data-slide-move')) {
        const delta = Number(e.target.dataset.slideMove);
        const target = idx + delta;
        if (target < 0 || target >= heroSlides.length) return;
        const [moved] = heroSlides.splice(idx, 1);
        heroSlides.splice(target, 0, moved);
        heroSlides.forEach((s, i) => { s.order = i + 1; });
        renderHeroSlides();
        return;
      }

      if (e.target.hasAttribute('data-slide-upload')) {
        triggerUpload(url => {
          heroSlides[idx].image = url;
          renderHeroSlides();
        });
      }
    });

    document.getElementById('hero-add-slide-btn')?.addEventListener('click', () => {
      if (heroSlides.length >= MAX_HERO_SLIDES) {
        showToast('Hero Banner supports a maximum of 3 slides.', true);
        return;
      }
      heroSlides.push({
        image: 'assets/alankar-showroom.webp',
        heading: 'New Hero Slide',
        subtitle: 'Crafted in gold and light.',
        buttonLabel: 'Explore collections',
        buttonUrl: '#signature',
        enabled: true,
        order: heroSlides.length + 1
      });
      renderHeroSlides();
    });

    // Independent Save handlers
    document.getElementById('save-hero-btn')?.addEventListener('click', e => {
      if (heroSlides.length > MAX_HERO_SLIDES) {
        showToast('Hero Banner supports a maximum of 3 slides.', true);
        return;
      }
      for (let i = 0; i < heroSlides.length; i++) {
        const s = heroSlides[i];
        if (!String(s.image || '').trim() || !String(s.heading || '').trim() || !String(s.buttonLabel || '').trim() || !String(s.buttonUrl || '').trim()) {
          showToast(`Slide ${i + 1}: image, heading, button label, and URL are required.`, true);
          return;
        }
      }
      const videoUrl = document.getElementById('hero-video-url').value.trim() || 'assets/alankar-showroom.mp4';
      const payload = {
        enabled: document.getElementById('hero-enabled').checked,
        backgroundVideoEnabled: document.getElementById('hero-video-enabled').checked,
        backgroundVideoUrl: videoUrl,
        slides: heroSlides.map((s, i) => ({
          image: String(s.image || '').trim(),
          heading: String(s.heading || '').trim(),
          subtitle: String(s.subtitle || '').trim(),
          buttonLabel: String(s.buttonLabel || '').trim(),
          buttonUrl: String(s.buttonUrl || '').trim(),
          enabled: s.enabled !== false,
          order: i + 1
        }))
      };
      saveSection('hero_banner', payload, e.currentTarget, 'Save Hero Banner');
    });

    document.getElementById('save-weave-btn')?.addEventListener('click', e => {
      const payload = {
        enabled: document.getElementById('weave-enabled').checked,
        image: document.getElementById('weave-image').value.trim(),
        weaveName: document.getElementById('weave-name').value.trim(),
        heading: document.getElementById('weave-heading').value.trim(),
        description: document.getElementById('weave-description').value.trim(),
        buttonLabel: document.getElementById('weave-btn-label').value.trim(),
        buttonUrl: document.getElementById('weave-btn-url').value.trim()
      };
      if (!payload.image || !payload.weaveName || !payload.heading || !payload.description || !payload.buttonLabel || !payload.buttonUrl) {
        showToast('Please fill in all Weave of the Month fields.', true);
        return;
      }
      saveSection('weave_of_the_month', payload, e.currentTarget, 'Save Weave of the Month');
    });

    document.getElementById('save-seasonal-btn')?.addEventListener('click', e => {
      const payload = {
        enabled: document.getElementById('seasonal-enabled').checked,
        image: document.getElementById('seasonal-image').value.trim(),
        title: document.getElementById('seasonal-title').value.trim(),
        description: document.getElementById('seasonal-description').value.trim(),
        buttonLabel: document.getElementById('seasonal-btn-label').value.trim(),
        buttonUrl: document.getElementById('seasonal-btn-url').value.trim()
      };
      if (!payload.image || !payload.title || !payload.description || !payload.buttonLabel || !payload.buttonUrl) {
        showToast('Please fill in all Seasonal Highlight fields.', true);
        return;
      }
      saveSection('seasonal_highlight', payload, e.currentTarget, 'Save Seasonal Highlight');
    });

    loadContent();
  });
})();
