// A scale or chord laid out in half steps on one string, from the root to its octave.
import { spell, stepsOf } from './theory.js';
export function ruler(box, root, degrees) {
  const tones = spell(root, degrees), from = tones[0].pc, steps = stepsOf(tones), at = new Map(tones.map(t => [(t.pc - from + 12) % 12, t]));
  at.set(12, { ...tones[0], degree: '8' });
  box.className = 'ruler';
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', tones.map((t, i) => `${t.name}, then ${steps[i]} half step${steps[i] > 1 ? 's' : ''}`).join(', ') + `, ${tones[0].name}`);
  box.replaceChildren(...Array.from({ length: 13 }, (_, i) => {
    const cell = document.createElement('div'), t = at.get(i);
    if (t) {
      const b = document.createElement('b'), s = document.createElement('span');
      b.textContent = t.name; s.textContent = t.degree;
      if (i % 12 === 0) b.className = 'root';
      cell.append(b, s);
    }
    return cell;
  }));
}
