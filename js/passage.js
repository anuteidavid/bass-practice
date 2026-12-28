// The way between the home page and the app: the 3D bass lies down until its neck covers the drawn one, and gets up again on the way back.
// The page itself changes at once, so everything works from the first moment. This only plays over it.
import { drawnNeck } from './neck.js';
import { the3d } from './home.js';

const $ = s => document.querySelector(s);
const still = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 860px)');
const OUT = 'cubic-bezier(.4, 0, 1, 1)', IN = 'cubic-bezier(.16, 1, .3, 1)', BOTH = 'cubic-bezier(.65, 0, .35, 1)';
const FLIGHT = 720;
let stop = null;

// Before the change: where things are, or null when there is nothing to play.
export function look(from, to) {
  stop?.();
  if (!from || (from === 'home') === (to === 'home') || still.matches || document.hidden) return null;
  const old = $(from === 'home' ? '#home' : from === 'neck' ? '#neck-view' : `#${from}`);
  const parts = from === 'home' ? [] : [...old.querySelectorAll('[id]:not([hidden])')].map(e => [e, getComputedStyle(e).display]); // a tool puts some of them away as it closes
  return { away: from === 'home', old, parts, tall: $('#fretboard').clientHeight, display: getComputedStyle(old).display, y: scrollY, bar: $('.top').getBoundingClientRect(), panel: $('main.wrap').getBoundingClientRect() };
}

export function play(seen) {
  if (!seen) return;
  const { away, old, parts, tall: neckTall, display, y, bar, panel } = seen, home = $('#home'), main = $('main.wrap'), neck = $('.neck-scroll'), top = $('.top');
  const running = [], held = [], bass = the3d(), picture = $(bass ? '#bass' : '#stage picture');
  const move = (e, frames, ms, delay = 0, easing = IN) => { if (e) running.push(e.animate(frames, { duration: ms, delay, easing, fill: 'both' })); };
  const hold = (e, styles) => { for (const k in styles) { e.style.setProperty(k, styles[k], 'important'); held.push([e, k]); } };
  const words = [...home.querySelectorAll('.pitch, #now, #turn-pick, .tale')].filter(e => { const r = e.getBoundingClientRect(); return away || r.top < innerHeight; });

  document.body.classList.add('passing');
  // What was on the screen stays for a moment, but only to be seen.
  old.inert = true;
  hold(old, { display });
  for (const [e, was] of parts) if (e.hidden) hold(e, { display: was });
  if (away) {
    hold(home, { position: 'fixed', top: `${-y}px`, left: 0, right: 0 });
    for (const w of words) move(w, { opacity: [1, 0], translate: ['0 0', '0 -26px'] }, 240, 0, OUT);
    move(picture, { opacity: [1, 0] }, bass ? 260 : 420, bass ? FLIGHT - 170 : 0, 'linear');
    move(neck, { opacity: [0, 1] }, 200, bass ? FLIGHT - 260 : 120, 'linear');
    move(main, { opacity: [0, 1] }, 240, 240, 'linear');
    move(main, { translate: ['0 90px', '0 0'] }, 740, 240);
    bass?.run(true); bass?.fly(1, FLIGHT, drawnNeck);
  } else {
    hold(main, { display: 'block', position: 'fixed', top: `${panel.top}px`, left: `${panel.left}px`, width: `${panel.width}px`, margin: 0 });
    move(main, { opacity: [1, 0], translate: ['0 0', '0 70px'] }, 260, 0, OUT);
    hold(neck, { visibility: 'visible' }); hold($('#fretboard'), { height: `${neckTall}px` });
    move(neck, { opacity: [1, 0] }, 220, 40, 'linear');
    move(picture, { opacity: [0, 1] }, 200, 0, 'linear');
    words.forEach((w, i) => move(w, { opacity: [0, 1], translate: ['0 34px', '0 0'] }, 620, 330 + i * 70));
    bass?.fly(0, FLIGHT + 80, drawnNeck);
  }
  // The bar slides to its new place. On a phone the menu stays under the thumb and only the buttons above fade in.
  if (phone.matches) { if (away) move($('.input'), { opacity: [0, 1] }, 260, FLIGHT - 260, 'linear'); }
  else { const now = top.getBoundingClientRect(); move(top, { translate: [`${bar.left - now.left}px ${bar.top - now.top}px`, '0 0'] }, FLIGHT, 0, BOTH); }

  // From the first frame, which can come late on a slow phone.
  let timer = setTimeout(end, 1700);
  requestAnimationFrame(() => { if (stop === end) { clearTimeout(timer); timer = setTimeout(end, 1010); } });
  function end() {
    stop = null; clearTimeout(timer);
    running.forEach(a => a.cancel());
    held.forEach(([e, k]) => e.style.removeProperty(k));
    old.inert = false;
    document.body.classList.remove('passing');
    if (away) bass?.run(false);
    bass?.land();
  }
  stop = end;
}
