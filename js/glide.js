// The highlight behind the chosen tab slides to the next one, like a drop of glass.
// In browsers that can bend what's behind an element, the floating bars also refract it at their edges.
const marked = '[aria-current=page], [aria-pressed=true]';
for (const box of document.querySelectorAll('nav, .switch')) {
  const pill = document.createElement('i');
  pill.className = 'pill'; pill.setAttribute('aria-hidden', 'true');
  const move = () => {
    const on = [...box.querySelectorAll(marked)].find(e => e !== pill);
    pill.hidden = !on || !on.offsetWidth;
    if (pill.hidden) { box.classList.remove('gliding'); return; }
    Object.assign(pill.style, { width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, translate: `${on.offsetLeft}px ${on.offsetTop}px` });
    if (!box.classList.contains('gliding')) { pill.getBoundingClientRect(); box.classList.add('gliding'); } // appears in place, slides from then on
  };
  box.prepend(pill); box.classList.add('glides');
  new MutationObserver(move).observe(box, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-pressed'] });
  const sizes = new ResizeObserver(move);
  for (const e of [box, ...box.children]) if (e !== pill) sizes.observe(e);
}

const bends = navigator.userAgentData?.brands?.some(b => b.brand === 'Chromium') && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
if (bends) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', 0); svg.setAttribute('height', 0); svg.setAttribute('aria-hidden', 'true'); svg.style.position = 'absolute';
  document.body.append(svg);
  const lens = (box, i) => {
    let made = '';
    new ResizeObserver(() => {
      const w = Math.round(box.offsetWidth), h = Math.round(box.offsetHeight), key = `${w}x${h}`;
      if (!w || !h || key === made) return;
      made = key;
      // Red says how far to shift sideways and green up or down: only near the rim, stronger towards the edge.
      const c = document.createElement('canvas'), g = c.getContext('2d'), img = g.createImageData(c.width = w, c.height = h), r = Math.min(h / 2, parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0), rim = Math.min(22, h / 2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const px = Math.max(r - x, 0, x - (w - 1 - r)), py = Math.max(r - y, 0, y - (h - 1 - r)), corner = px && py ? r - Math.hypot(px, py) : Math.min(x, y, w - 1 - x, h - 1 - y);
        const k = Math.max(0, 1 - Math.max(0, corner) / rim) ** 2.2, dx = px && py ? Math.sign(x - w / 2) * px / Math.hypot(px, py) : Math.min(x, w - 1 - x) < Math.min(y, h - 1 - y) ? Math.sign(x - w / 2) : 0, dy = px && py ? Math.sign(y - h / 2) * py / Math.hypot(px, py) : dx ? 0 : Math.sign(y - h / 2), o = (y * w + x) * 4;
        img.data[o] = 128 - dx * k * 127; img.data[o + 1] = 128 - dy * k * 127; img.data[o + 2] = 128; img.data[o + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      svg.querySelector(`#lens-${i}`)?.remove();
      svg.insertAdjacentHTML('beforeend', `<filter id="lens-${i}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" result="map"/><feDisplacementMap in="SourceGraphic" in2="map" scale="46" xChannelSelector="R" yChannelSelector="G"/></filter>`);
      box.style.setProperty('--lens', `url(#lens-${i})`); box.classList.add('lens');
    }).observe(box);
  };
  [document.querySelector('.top'), document.querySelector('nav')].forEach(lens);
}
