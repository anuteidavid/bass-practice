// Real refraction for the few small pieces of glass that float over the page. The look itself is all in the stylesheet:
// this only swaps the blur behind an element for one that also bends what is behind it at the rim, the way a thick edge does.
// Chromium alone can run an SVG filter on a backdrop. The others say they support it and then draw nothing, so ask who it is.
const NS = 'http://www.w3.org/2000/svg';
const chromium = /Chrom(e|ium)\/\d/.test(globalThis.navigator?.userAgent || '') && !!globalThis.CSS?.supports?.('backdrop-filter', 'url(#a) blur(1px)');
const solid = globalThis.matchMedia?.('(prefers-reduced-transparency: reduce)');
const maps = new Map(); // drawn once per size and shape
let sheet, count = 0;

const el = (name, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  e.append(...kids);
  return e;
};

// Where each point of the glass looks: straight through in the middle, further and further inward towards the rim.
// Red carries the sideways shift and green the up and down one, with 128 for none. Blue says how much of the calm middle shows.
function profile(w, h, r, bezel) {
  const key = `${w} ${h} ${r} ${bezel}`;
  if (maps.has(key)) return maps.get(key);
  const c = document.createElement('canvas'), g = c.getContext('2d'), img = new ImageData(w, h), px = img.data;
  c.width = w; c.height = h;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const dx = x + .5 - w / 2, dy = y + .5 - h / 2, ax = Math.abs(dx) - (w / 2 - r), ay = Math.abs(dy) - (h / 2 - r);
    let nx = 0, ny = 0, deep; // deep: how far inside the edge; nx, ny: straight out to it
    if (ax > 0 && ay > 0) { const l = Math.hypot(ax, ay) || 1; deep = r - l; nx = ax / l; ny = ay / l; }
    else if (ax > ay) { deep = r - ax; nx = 1; }
    else { deep = r - ay; ny = 1; }
    const t = Math.max(0, Math.min(1, deep / bezel)), bend = 1 - Math.sqrt(1 - (1 - t) ** 2); // a round edge
    px[i] = Math.round(128 - 127 * bend * nx * Math.sign(dx));
    px[i + 1] = Math.round(128 - 127 * bend * ny * Math.sign(dy));
    px[i + 2] = Math.round(255 * t * t * (3 - 2 * t)); px[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (maps.size > 24) maps.delete(maps.keys().next().value);
  const url = c.toDataURL();
  maps.set(key, url);
  return url;
}

// Gives an element a lens of its own size. Returns a function that takes it away again.
// bezel: how wide the bent rim is. bend: how far in its very edge looks. split: how far apart the colours land there, 0 for not at all.
// calm: how soft the middle is, where the words are. blur: what happens to all of it first.
export function lens(target, { bezel = 20, bend = 30, split = .07, calm = 8, blur = 'blur(1.5px) saturate(1.6)' } = {}) {
  if (!chromium || solid?.matches || !target) return () => {};
  const id = `lens-${++count}`, filter = el('filter', { id, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  if (!sheet) { sheet = el('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' }); document.body.append(sheet); }
  sheet.append(filter);
  let size = '', timer;
  const build = () => {
    const w = Math.round(target.offsetWidth), h = Math.round(target.offsetHeight);
    if (!w || !h) return; // hidden: it keeps the last one
    const r = Math.min(parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0, w / 2, h / 2), now = `${w} ${h} ${r}`;
    if (now === size) return;
    size = now;
    const box = { x: 0, y: 0, width: w, height: h }, edge = Math.min(bezel, h / 2 - 1);
    for (const k in box) filter.setAttribute(k, box[k]);
    const shift = (scale, result) => el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G', result });
    const only = (from, row, result) => el('feColorMatrix', { in: from, values: [0, 1, 2].map(i => i === row ? [0, 1, 2, 3, 4].map(j => +(j === i)).join(' ') : '0 0 0 0 0').join(' ') + ' 0 0 0 1 0', result });
    const map = el('feImage', { ...box, href: profile(w, h, r, edge), preserveAspectRatio: 'none', result: 'map' });
    filter.replaceChildren(map, ...(split ? [
      shift(2 * bend * (1 + split), 'far'), only('far', 0, 'red'),
      shift(2 * bend, 'mid'), only('mid', 1, 'green'),
      shift(2 * bend * (1 - split), 'near'), only('near', 2, 'blue'),
      el('feBlend', { in: 'red', in2: 'green', mode: 'screen', result: 'warm' }), el('feBlend', { in: 'warm', in2: 'blue', mode: 'screen', result: 'rim' }),
    ] : [shift(2 * bend, 'rim')]),
      el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: calm, result: 'soft' }),
      el('feColorMatrix', { in: 'map', values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0', result: 'inside' }),
      el('feComposite', { in: 'soft', in2: 'inside', operator: 'in', result: 'middle' }),
      el('feMerge', {}, el('feMergeNode', { in: 'rim' }), el('feMergeNode', { in: 'middle' })));
    target.style.backdropFilter = `${blur} url(#${id})`;
  };
  build();
  const watch = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(build, size ? 120 : 0); });
  watch.observe(target);
  return () => { watch.disconnect(); clearTimeout(timer); filter.remove(); target.style.backdropFilter = ''; };
}

// The bar at the top and the message at the bottom. Nothing that is large or scrolls.
export function init() {
  if (!chromium) return;
  const phone = matchMedia('(max-width: 860px)'), $ = s => document.querySelector(s);
  let off = [];
  const fit = () => {
    off.forEach(stop => stop());
    // Not the menu on a phone: text scrolls right under it, and the bent edge would show it upside down.
    off = [phone.matches ? () => {} : lens($('.top')), lens($('#undo'), { bezel: 16, bend: 22 })];
  };
  phone.addEventListener('change', fit);
  solid.addEventListener('change', fit);
  fit();
}
