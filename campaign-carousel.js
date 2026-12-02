(() => {
  const track = document.querySelector('.campaign-track');
  const header = document.getElementById('header');
  const view = track.querySelector('.campaign-view');
  const stage = track.querySelector('.campaign-window');
  const cards = Array.from(stage.querySelectorAll('figure'));
  const controls = track.querySelector('.campaign-controls');
  const [previous, next] = controls.querySelectorAll('button');
  const count = controls.querySelector('.campaign-count');
  const title = controls.querySelector('.hall-current');
  const marks = controls.querySelector('.hall-marks');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dots = cards.map(() => marks.appendChild(document.createElement('i')));
  const total = cards.length;
  const wrap = n => ((n % total) + total) % total;
  let position = 0, target = 0, offset = 0, active = -1, frame = 0, cardWidth = 0;
  let drag = null;
  let stickyTop = 0;

  function scrollStep() {
    const bounds = track.getBoundingClientRect();
    header.classList.toggle('over-hall', bounds.top < stickyTop + 1 && bounds.bottom > stickyTop);
    if (reduced.matches) return 0;
    const travel = Math.max(1, track.offsetHeight - view.offsetHeight);
    return Math.min(1, Math.max(0, (stickyTop - bounds.top) / travel)) * (total - 1);
  }

  function paint() {
    cards.forEach((card, i) => {
      // The centre panel sits furthest away. Panels curve towards the viewer on both sides.
      const distance = wrap(i - position + total / 2) - total / 2;
      const angle = distance * .19;
      const radius = cardWidth * 6.16;
      const x = Math.sin(angle) * radius;
      const depth = (1 - Math.cos(angle)) * radius;
      card.style.visibility = Math.abs(distance) > 3.65 ? 'hidden' : 'visible';
      card.style.transform = 'translateX(-50%) translate3d(' + x + 'px,0,' + depth + 'px) rotateY(' + (-angle) + 'rad)';
    });
    const index = wrap(Math.round(position));
    if (index === active) return;
    active = index;
    count.textContent = String(index + 1).padStart(2, '0') + ' / ' + total;
    title.textContent = cards[index].querySelector('figcaption').textContent;
    cards.forEach((card, i) => {
      card.setAttribute('aria-hidden', String(i !== index));
      dots[i].classList.toggle('active', i === index);
    });
  }

  function tick() {
    const delta = target - position;
    position = reduced.matches || Math.abs(delta) < .002 ? target : position + delta * .2;
    paint();
    frame = position === target ? 0 : requestAnimationFrame(tick);
  }
  function animate() { if (!frame) frame = requestAnimationFrame(tick); }
  function syncScroll() { if (!drag) { target = scrollStep() + offset; animate(); } }
  function moveTo(value) { offset = value - scrollStep(); target = value; animate(); }
  function advance(direction) { moveTo(Math.round(target) + direction); }
  function measure() {
    stickyTop = parseFloat(getComputedStyle(view).top) || 0;
    cardWidth = cards[0].offsetWidth;
    target = scrollStep() + offset;
    position = target;
    paint();
  }

  previous.addEventListener('click', () => advance(-1));
  next.addEventListener('click', () => advance(1));
  view.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    advance(event.key === 'ArrowLeft' ? -1 : 1);
  });
  stage.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: position, horizontal: false };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (!drag.horizontal && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(event.clientY - drag.y)) drag.horizontal = true;
    if (drag.horizontal) moveTo(drag.start - dx / (cardWidth * 1.15));
  });
  function endDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (drag.horizontal && event.type === 'pointerup') {
      const travel = dx / (cardWidth * 1.15);
      const steps = Math.abs(dx) > 28 && Math.abs(travel) < .5 ? Math.sign(travel) : Math.round(travel);
      moveTo(Math.round(drag.start) - steps);
    }
    if (event.type === 'pointercancel' && drag.horizontal) moveTo(Math.round(target));
    drag = null;
    syncScroll();
  }
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  window.addEventListener('scroll', syncScroll, { passive: true });
  window.addEventListener('resize', measure);
  reduced.addEventListener('change', () => { offset = active - scrollStep(); measure(); });
  track.classList.add('is-ready');
  controls.hidden = false;
  measure();
})();
