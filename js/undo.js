// One line at the bottom of the page after something is removed, with a way back.
const bar = document.getElementById('undo'), text = bar.querySelector('span'), button = bar.querySelector('button');
let timer;
const close = () => { clearTimeout(timer); bar.hidden = true; };
const wait = () => { clearTimeout(timer); timer = setTimeout(close, 10000); };
export function offerUndo(what, back) {
  text.textContent = `Removed ${what}`;
  button.onclick = () => { close(); back(); };
  bar.hidden = false;
  button.focus({ preventScroll: true }); // the button that was pressed is gone
  wait();
}
// It stays while you're on it.
bar.addEventListener('pointerenter', () => clearTimeout(timer));
bar.addEventListener('pointerleave', wait);
addEventListener('hashchange', close);
