// Touche Entrée dans les listes, les tâches et les citations (mode édition).
//
// La commande de CodeMirror s'appuie sur l'analyse de la note, faite en arrière-plan avec un temps
// limité : quand elle n'est pas finie (grande note, ordinateur occupé), Entrée ne fait qu'un simple
// retour à la ligne. Ici, seul le texte compte : le résultat est le même à tous les coups.
import { EditorSelection, type ChangeSpec, type EditorState, type StateCommand, type Text } from '@codemirror/state';

const TAB = 4;

/** Une ligne de note : `> ` éventuels, retrait, puce ou numéro, case à cocher. */
interface Parsed {
  /** Marques de citation (« > > »), espaces compris ; vide hors citation. */
  quote: string;
  /** Profondeur de citation. */
  depth: number;
  indent: string;
  /** Puce (`-`, `*`, `+`) ou numéro (`3.`, `3)`) ; vide si ce n'est pas un élément de liste. */
  marker: string;
  /** Espaces entre la puce et la suite. */
  gap: string;
  task: boolean;
  /** Fin de la puce (et de la case), sans les espaces qui suivent. */
  markEnd: number;
  /** Ce qui suit les marques. */
  content: string;
  /** Début de `content` dans la ligne. */
  contentFrom: number;
}

const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

export function parseLine(text: string): Parsed {
  const quote = /^(?:[ \t]{0,3}>[ \t]?)*/.exec(text)![0];
  const depth = quote.split('>').length - 1;
  const rest = text.slice(quote.length);
  const item = RULE.test(rest) ? null : /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)/.exec(rest);
  if (!item) {
    const indent = /^[ \t]*/.exec(rest)![0];
    const at = quote.length + indent.length;
    return { quote, depth, indent, marker: '', gap: '', task: false, markEnd: at, content: text.slice(at), contentFrom: at };
  }
  const [all, indent, marker, gap] = item;
  const afterMarker = quote.length + all.length;
  const task = /^\[[^\]]\](\s+|$)/.exec(text.slice(afterMarker));
  const contentFrom = afterMarker + (task ? task[0].length : 0);
  return {
    quote,
    depth,
    indent,
    marker,
    gap,
    task: !!task,
    markEnd: task ? afterMarker + 3 : afterMarker - gap.length,
    content: text.slice(contentFrom),
    contentFrom,
  };
}

function width(indent: string): number {
  let col = 0;
  for (const c of indent) col += c === '\t' ? TAB - (col % TAB) : 1;
  return col;
}

/** Numéro d'un élément numéroté, ou null pour une puce. */
function numberOf(p: Parsed): number | null {
  return /^\d/.test(p.marker) ? parseInt(p.marker, 10) : null;
}

/** Vrai dans un bloc de code ``` ou dans les propriétés : Entrée y reste un simple retour. */
function inVerbatim(doc: Text, lineNo: number): boolean {
  let first = 1;
  if (/^---[ \t]*$/.test(doc.line(1).text)) {
    for (let n = 2; n <= doc.lines; n++) {
      if (!/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(n).text)) continue;
      if (lineNo <= n) return true;
      first = n + 1;
      break;
    }
  }
  let fence = '';
  let n = first;
  for (const iter = doc.iterLines(first, lineNo + 1); !iter.next().done; n++) {
    // Marques possibles devant un bloc de code : citation, retrait, élément de liste.
    const m = /^(?:[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}|~{3,})(.*)$/.exec(iter.value);
    if (!m) continue;
    if (!fence) {
      // ```code``` sur une seule ligne n'ouvre pas de bloc.
      if (m[1][0] === '`' && m[2].includes('`')) continue;
      fence = m[1];
      if (n === lineNo) return true;
    } else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) {
      fence = '';
      if (n === lineNo) return true;
    }
  }
  return !!fence;
}

/** Élément de liste dont dépend la ligne `lineNo` (premier élément moins en retrait au-dessus). */
function parentOf(doc: Text, lineNo: number, p: Parsed): Parsed | null {
  const own = width(p.indent);
  if (!own) return null;
  for (let n = lineNo - 1; n >= 1; n--) {
    const up = parseLine(doc.line(n).text);
    if (up.depth !== p.depth) return null;
    if (up.marker) {
      if (width(up.indent) < own) return up;
    } else if (up.content.trim() && !up.indent) {
      // Texte au bord de la page : la liste est finie.
      return null;
    }
  }
  return null;
}

/** Décale les numéros qui suivent tant qu'ils se suivent (2. 3. 4. → 3. 4. 5.). */
function renumber(doc: Text, after: number, p: Parsed, expected: number, shift: number): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  const own = width(p.indent);
  for (let n = after + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const next = parseLine(line.text);
    if (!next.content.trim() && !next.marker) continue;
    if (next.depth !== p.depth || width(next.indent) < own) break;
    if (width(next.indent) > own) continue;
    if (numberOf(next) !== expected || next.marker.slice(-1) !== p.marker.slice(-1)) break;
    const from = line.from + next.quote.length + next.indent.length;
    changes.push({ from, to: from + next.marker.length - 1, insert: String(expected + shift) });
    expected++;
  }
  return changes;
}

/** Marques de l'élément qui suit `p` dans la même liste. */
function nextMarks(p: Parsed): string {
  const n = numberOf(p);
  const marker = n === null ? p.marker : `${n + 1}${p.marker.slice(-1)}`;
  // Cinq espaces ou plus après la puce : du code en retrait, pas un alignement voulu.
  const gap = p.gap.length > 4 && !p.gap.includes('\t') ? ' ' : p.gap;
  return p.quote + p.indent + marker + gap + (p.task ? '[ ] ' : '');
}

interface Result {
  range: ReturnType<typeof EditorSelection.cursor>;
  changes: ChangeSpec[];
}

function enterAt(state: EditorState, pos: number, alone: boolean): Result | null {
  const { doc } = state;
  const line = doc.lineAt(pos);
  const p = parseLine(line.text);
  const col = pos - line.from;
  if (!p.marker && !p.quote && !p.indent) return null;
  if (inVerbatim(doc, line.number)) return null;

  const result = (changes: ChangeSpec[], cursor: number): Result => ({
    range: EditorSelection.cursor(cursor),
    changes,
  });
  const n = numberOf(p);

  if (p.marker) {
    if (col < p.markEnd) return null;

    // Élément vide : on remonte d'un niveau, ou on sort de la liste.
    if (!p.content.trim()) {
      const parent = parentOf(doc, line.number, p);
      const insert = parent ? nextMarks({ ...parent, quote: p.quote }) : p.quote;
      const changes: ChangeSpec[] = [{ from: line.from, to: line.to, insert }];
      if (alone && parent && numberOf(parent) !== null) {
        changes.push(...renumber(doc, line.number, parent, numberOf(parent)! + 1, 1));
      } else if (alone && !parent && n !== null) {
        changes.push(...renumber(doc, line.number, p, n + 1, -1));
      }
      return result(changes, line.from + insert.length);
    }

    const insert = state.lineBreak + nextMarks(p);
    // Espaces autour du curseur retirés, sans toucher à ceux qui suivent la puce.
    let from = pos;
    while (from - line.from > p.contentFrom && /[ \t]/.test(line.text[from - line.from - 1])) from--;
    let to = pos;
    while (to < line.to && /[ \t]/.test(line.text[to - line.from])) to++;
    // Curseur collé à la case (« - [ ]| texte ») : l'espace reste sur la ligne du haut.
    const pad = from - line.from === p.markEnd ? ' ' : '';
    const changes: ChangeSpec[] = [{ from, to, insert: pad + insert }];
    if (alone && n !== null) changes.push(...renumber(doc, line.number, p, n + 1, 1));
    return result(changes, from + pad.length + state.toText(insert).length);
  }

  if (p.quote) {
    if (col < p.quote.trimEnd().length) return null;
    if (!p.content.trim() && line.number > 1) {
      // Deuxième ligne vide de suite : on sort de la citation.
      const prev = doc.line(line.number - 1);
      const up = parseLine(prev.text);
      if (up.depth === p.depth && !up.marker && !up.content.trim()) {
        return result([{ from: prev.from, to: line.to, insert: '' }], prev.from);
      }
    }
  }

  // Suite d'un élément ou d'une citation : même retrait. Ligne blanche : retour ordinaire.
  if (!p.quote && (!p.content.trim() || col < p.indent.length)) return null;
  const quote = p.quote && !/[ \t]$/.test(p.quote) ? p.quote + ' ' : p.quote;
  const insert = state.lineBreak + quote + (p.content.trim() ? p.indent : '');
  let from = pos;
  while (from - line.from > p.contentFrom && /[ \t]/.test(line.text[from - line.from - 1])) from--;
  return result([{ from, to: pos, insert }], from + state.toText(insert).length);
}

/** Entrée : continue la liste, la tâche ou la citation ; faux ailleurs (retour ordinaire). */
export const continueMarkup: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { ranges } = state.selection;
  if (ranges.some((r) => !r.empty)) return false;
  const results = new Map<number, Result>();
  for (const r of ranges) {
    const result = enterAt(state, r.head, ranges.length === 1);
    if (!result) return false;
    results.set(r.head, result);
  }
  dispatch(
    state.update(
      state.changeByRange((r) => results.get(r.head)!),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};
