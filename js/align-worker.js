import { align } from './align.js';
onmessage = ({ data }) => {
  try { postMessage({ result: align(data.pcm, data.tab) }); }
  catch (e) { postMessage({ error: e.message }); }
};
