// Différence entre deux versions d'une note, en petites modifications là où le texte change vraiment.
// Un seul remplacement allant du premier au dernier changement donne le même texte, mais l'éditeur
// croit alors que tout ce qui est entre les deux a disparu : le curseur, le haut de l'écran et les
// replis repartent au premier changement (marque-page déplacé : retour à l'ancien).
// Sans DOM : testé par tests/textdiff.test.mjs.

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** Au-delà (note presque réécrite), un seul remplacement : chercher plus finement n'apporte rien. */
const MAX_EDITS = 400;

/** Lignes avec leur `\n` : mises bout à bout, elles redonnent le texte exact. */
function splitLines(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', start)) {
    out.push(text.slice(start, i + 1));
    start = i + 1;
  }
  out.push(text.slice(start));
  return out;
}

/** Groupe de lignes [a0, a1[ remplacé par [b0, b1[. */
interface Hunk {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

/** Plus courte suite de lignes retirées et ajoutées (algorithme de Myers), ou null au-delà de MAX_EDITS. */
function lineHunks(a: string[], b: string[]): Hunk[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const mid = max + 1;
  const reach = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const goesDown = (v: Int32Array, d: number, k: number) => k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]);
  let edits = -1;
  for (let d = 0; d <= max && edits < 0; d++) {
    trace.push(reach.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(reach, d, k) ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      reach[mid + k] = x;
      if (x >= n && x - k >= m) {
        edits = d;
        break;
      }
    }
  }
  if (edits < 0) return null;
  // Retour en arrière, de la fin vers le début : les modifications qui se touchent forment un groupe.
  const hunks: Hunk[] = [];
  let x = n;
  let y = m;
  for (let d = edits; d > 0; d--) {
    const v = trace[d];
    const k = x - y;
    const down = goesDown(v, d, k);
    const px = v[mid + (down ? k + 1 : k - 1)];
    const py = px - (down ? k + 1 : k - 1);
    const ex = down ? px : px + 1;
    const ey = down ? py + 1 : py;
    const last = hunks[hunks.length - 1];
    if (last && last.a0 === ex && last.b0 === ey) {
      last.a0 = px;
      last.b0 = py;
    } else hunks.push({ a0: px, a1: ex, b0: py, b1: ey });
    x = px;
    y = py;
  }
  return hunks.reverse();
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Retire le début et la fin communs, sans couper un emoji en deux. Null : textes identiques. */
function trimmed(old: string, next: string, offset: number): TextChange | null {
  if (old === next) return null;
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  if (start > 0 && isHigh(old.charCodeAt(start - 1))) start--;
  let endOld = old.length;
  let endNew = next.length;
  while (endOld > start && endNew > start && old[endOld - 1] === next[endNew - 1]) {
    endOld--;
    endNew--;
  }
  if (endOld < old.length && isLow(old.charCodeAt(endOld))) {
    endOld++;
    endNew++;
  }
  return { from: offset + start, to: offset + endOld, insert: next.slice(start, endNew) };
}

/** Modifications qui font passer de `old` à `next`, dans l'ordre du texte et sans chevauchement. */
export function textChanges(old: string, next: string): TextChange[] {
  if (old === next) return [];
  const a = splitLines(old);
  const b = splitLines(next);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const out: TextChange[] = [];
  const add = (change: TextChange | null) => {
    if (change) out.push(change);
  };
  let offset = 0;
  for (let i = 0; i < head; i++) offset += a[i].length;
  const hunks = lineHunks(midA, midB);
  if (!hunks) {
    add(trimmed(midA.join(''), midB.join(''), offset));
    return out;
  }
  let line = 0;
  for (const { a0, a1, b0, b1 } of hunks) {
    for (; line < a0; line++) offset += midA[line].length;
    if (a1 - a0 === b1 - b0) {
      // Lignes voisines modifiées chacune de leur côté : une modification par ligne.
      for (let i = 0; i < a1 - a0; i++, line++) {
        add(trimmed(midA[line], midB[b0 + i], offset));
        offset += midA[line].length;
      }
    } else add(trimmed(midA.slice(a0, a1).join(''), midB.slice(b0, b1).join(''), offset));
  }
  return out;
}
