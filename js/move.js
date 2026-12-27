// The app used to live at anuteidavid.tech/bass-practice, and a browser keeps each address's data apart.
// On the first visit here, a small page on the old address hands over the history, songs and recordings. Nothing is uploaded, and the old copy stays.
import { data, restore } from './store.js';
import { allSongs, saveFile, saveSong } from './library.js';

const OLD = 'https://anuteidavid.tech', DONE = 'bass-practice-moved';
const fresh = async () => !Object.keys(data.days).length && !Object.keys(data.lessons.done).length && !(await allSongs()).length;

const ask = () => new Promise((ok, no) => {
  const frame = document.createElement('iframe');
  const end = (fn, v) => { clearTimeout(late); removeEventListener('message', hear); frame.remove(); fn(v); };
  const hear = e => { if (e.origin === OLD && e.source === frame.contentWindow && e.data?.bass) end(ok, e.data); };
  const late = setTimeout(() => end(no, new Error('The old address didn’t answer')), 20000);
  addEventListener('message', hear);
  frame.hidden = true; frame.src = `${OLD}/bass-move.html`;
  document.body.append(frame);
});

export async function move() {
  if (localStorage.getItem(DONE) || !(await fresh())) return;
  const old = await ask();
  if (old.saved || old.songs.length) {
    if (!(await fresh())) return; // practiced here in the meantime: leave that alone
    for (const [key, blob] of old.files) await saveFile(key, blob);
    for (const song of old.songs) await saveSong(song);
    if (old.saved) restore(old.saved);
  }
  localStorage.setItem(DONE, '1');
  if (old.saved || old.songs.length) location.reload();
}
