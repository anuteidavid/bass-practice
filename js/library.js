// Songs, recordings and tabs, kept in this browser's IndexedDB.
let opening;
const db = () => opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('bass-practice', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('songs', { keyPath: 'id' }); r.result.createObjectStore('files'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { opening = null; no(r.error); };
});
const run = async (store, mode, fn) => {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
export const allSongs = async () => (await run('songs', 'readonly', s => s.getAll())).sort((a, b) => b.used - a.used);
export const saveSong = song => run('songs', 'readwrite', s => s.put(structuredClone(song)));
export const getFile = key => run('files', 'readonly', s => s.get(key));
export async function saveFile(key, blob) {
  navigator.storage?.persist?.(); // ask the browser not to clear it when space is short
  return run('files', 'readwrite', s => s.put(blob, key));
}
export async function removeSong(id) {
  await run('songs', 'readwrite', s => s.delete(id));
  for (const k of ['audio', 'tab', 'backing']) await run('files', 'readwrite', s => s.delete(`${id}/${k}`));
}

// The tabs that come with the app.
let shelf;
export const stock = () => shelf ??= fetch('tabs/index.json').then(r => { if (!r.ok) throw new Error('The tab library didn’t load.'); return r.json(); }).catch(e => { shelf = null; throw e; });
export async function stockTab(id) {
  const r = await fetch(`tabs/${id}.alphatex`);
  if (!r.ok) throw new Error('This tab didn’t load. Try again.');
  return new File([await r.blob()], `${id}.alphatex`);
}

// The tab writer and the file search need the helper that npm start runs. The copy on the web doesn't have it.
export const LOCAL = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
// Files in the Music and Downloads folders, found by the local helper.
export async function searchFiles(text) {
  if (!LOCAL) return [];
  try { const r = await fetch(`/api/files?q=${encodeURIComponent(text)}`); return r.ok ? await r.json() : []; } catch { return []; }
}
export async function fetchFile(f) {
  const r = await fetch(`/api/files/${f.id}`);
  if (!r.ok) throw new Error('That file has moved.');
  return new File([await r.blob()], f.name);
}

// Apple's public catalogue: names and covers only, never the recording or tab.
export async function searchCatalogue(text, signal) {
  const r = await fetch(`https://itunes.apple.com/search?entity=song&limit=8&term=${encodeURIComponent(text)}`, { signal });
  if (!r.ok) throw new Error(`Search failed (${r.status})`);
  return (await r.json()).results.map(x => ({
    title: String(x.trackName || ''), artist: String(x.artistName || ''), album: String(x.collectionName || ''),
    art: /^https:\/\//.test(x.artworkUrl100) ? x.artworkUrl100 : '', seconds: (x.trackTimeMillis || 0) / 1000,
  })).filter(x => x.title);
}
