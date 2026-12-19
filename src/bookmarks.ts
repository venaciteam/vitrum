// Marque-pages rangés dans la note elle-même, en commentaires d'Obsidian (invisibles en lecture,
// dans Vitrum comme dans Obsidian) : ils suivent la note d'une machine à l'autre et restent à leur
// place quand le texte change plus haut.
//   %%📌%%                  marque-page principal : la note s'ouvre en défilant jusqu'à lui (un seul)
//   %%🚩%%                  repère (autant qu'on veut)
//   %%🚩 à retravailler%%   l'un ou l'autre avec une note
// Posés au début du contenu de la ligne (après `- `, `## `, `> `…). Sans DOM : testé par
// tests/bookmarks.test.mjs.

export type BookmarkKind = 'main' | 'mark';

export interface Bookmark {
  kind: BookmarkKind;
  note: string;
  /** Ligne du source (1 = première). */
  line: number;
  /** Position du marqueur `%%…%%` dans le texte. */
  from: number;
  to: number;
}

const SYMBOLS: Record<BookmarkKind, string> = { main: '📌', mark: '🚩' };
const MARKER = /%%(📌|🚩)(?:[ \t]+((?:(?!%%)[^\n])*?))?[ \t]*%%/gu;

const WHOLE_MARKER = new RegExp(`^${MARKER.source}$`, 'u');

/** Le commentaire `%%…%%` donné s'il s'agit d'un marqueur, sinon null. */
export function parseMarker(comment: string): { kind: BookmarkKind; note: string } | null {
  const m = WHOLE_MARKER.exec(comment);
  return m ? { kind: m[1] === SYMBOLS.main ? 'main' : 'mark', note: (m[2] ?? '').trim() } : null;
}

/** Infobulle d'un marque-page. */
export function bookmarkTitle(kind: BookmarkKind, note: string): string {
  const name = kind === 'main' ? 'Marque-page' : 'Repère';
  return note ? `${name} : ${note}` : name;
}

export function markerText(kind: BookmarkKind, note = ''): string {
  const n = cleanNote(note);
  return `%%${SYMBOLS[kind]}${n ? ` ${n}` : ''}%%`;
}

/** Une note tient sur une ligne et ne doit pas fermer le commentaire (`%%`). */
export function cleanNote(note: string): string {
  let n = note.replace(/\s+/g, ' ').replace(/%{2,}/g, '%').trim().slice(0, 200).trim();
  // `%` final + `%%` de fermeture : la lecture fermerait le commentaire un caractère trop tôt.
  if (n.endsWith('%')) n += ' ';
  return n;
}

// --- Lignes où un marqueur peut aller ---

type LineState = 'text' | 'blank' | 'blocked';

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT = /^ {0,3}=+[ \t]*$/;
const TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const HTML_BLOCK = /^\s*(?:<!--|<\?|<!\[|<\/?(?:address|article|aside|blockquote|details|dialog|div|dl|figure|footer|form|h[1-6]|header|hr|iframe|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|tr|ul)\b|<\/?[A-Za-z][^>]*>\s*$)/i;
/** Début de ligne à laisser devant le marqueur : citations, puce, case, titre, cellule, note de bas de page. */
const PREFIX = /^(?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[.\][ \t]+)?)?(?:#{1,6}[ \t]+)?(?:\|[ \t]*)?(?:\[\^[^\]\s]+\]:[ \t]*)?/;
/** Marqueurs déjà posés en tête de ligne : le nouveau se range après eux. */
const LEADING_MARKERS = /^(?:%%(?:📌|🚩)(?:(?!%%)[^\n])*%%)*/u;

/** État de chaque ligne : texte où poser un marqueur, ligne vide, ou bloc à ne pas toucher. */
function lineStates(lines: string[]): LineState[] {
  const out: LineState[] = [];
  let i = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) {
      for (; i <= end; i++) out.push('blocked');
    }
  }
  let fence: string | null = null;
  let math = false;
  let comment = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const content = line.replace(/^(?:[ \t]*>[ \t]?)*/, '');
    if (fence) {
      const f = FENCE.exec(content);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !content.slice(f[0].length).trim()) fence = null;
      out.push('blocked');
      continue;
    }
    if (comment) {
      if (content.includes('%%')) comment = false;
      out.push('blocked');
      continue;
    }
    if (math) {
      if (content.trim().endsWith('$$')) math = false;
      out.push('blocked');
      continue;
    }
    const f = FENCE.exec(content);
    if (f) {
      fence = f[1];
      out.push('blocked');
      continue;
    }
    const trimmed = content.trim();
    if (trimmed.startsWith('%%') && !trimmed.slice(2).includes('%')) {
      comment = true;
      out.push('blocked');
      continue;
    }
    if (trimmed.startsWith('$$')) {
      math = !(trimmed.length > 2 && trimmed.endsWith('$$'));
      out.push('blocked');
      continue;
    }
    if (!trimmed) out.push('blank');
    else if (RULE.test(content) || SETEXT.test(content) || (trimmed.includes('-') && content.includes('|') && TABLE_DELIM.test(content)) || HTML_BLOCK.test(content)) {
      out.push('blocked');
    } else out.push('text');
  }
  return out;
}

/** Colonne où poser un marqueur sur cette ligne, ou -1 (rien à marquer : ligne vide, `- ` seul…). */
function insertColumn(line: string): { col: number; atEnd: boolean } | null {
  const prefix = PREFIX.exec(line)?.[0] ?? '';
  const rest = line.slice(prefix.length);
  if (!rest.trim()) return null;
  // En-tête de callout `> [!note] Titre` : devant `[!`, le marqueur casserait le callout.
  if (/^\[![^\]\s]+\]/.test(rest)) return { col: line.length, atEnd: true };
  const markers = LEADING_MARKERS.exec(rest)?.[0] ?? '';
  return { col: prefix.length + markers.length, atEnd: false };
}

// --- Lecture ---

/** Marque-pages de la note, dans l'ordre du texte (hors code, propriétés, formules, commentaires). */
export function findBookmarks(text: string): Bookmark[] {
  const lines = text.split('\n');
  const states = lineStates(lines);
  const out: Bookmark[] = [];
  let offset = 0;
  lines.forEach((line, i) => {
    if (states[i] === 'text' && line.includes('%%')) {
      // Code en ligne `…` : rempli d'espaces (même longueur) pour ne rien y trouver.
      const scan = line.replace(/(`+)(?:(?!\1)[^])*?\1/g, (m) => ' '.repeat(m.length));
      for (const m of scan.matchAll(MARKER)) {
        out.push({
          kind: m[1] === SYMBOLS.main ? 'main' : 'mark',
          note: (m[2] ?? '').trim(),
          line: i + 1,
          from: offset + m.index,
          to: offset + m.index + m[0].length,
        });
      }
    }
    offset += line.length + 1;
  });
  return out;
}

export function mainBookmark(text: string): Bookmark | null {
  return findBookmarks(text).find((b) => b.kind === 'main') ?? null;
}

// --- Modifications (le texte entier en sortie : l'onglet n'applique que ce qui change) ---

interface Change {
  from: number;
  to: number;
  insert: string;
}

function apply(text: string, changes: Change[]): string {
  let out = text;
  // De la fin vers le début ; au même endroit, le retrait passe avant l'ajout.
  const ordered = [...changes].sort((a, b) => b.from - a.from || b.to - b.from - (a.to - a.from));
  for (const c of ordered) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

/** Retrait d'un marqueur sans laisser d'espace en trop (` %%🚩%%` en fin de ligne, `a %%🚩%% b`). */
function removal(text: string, b: { from: number; to: number }): Change {
  let { from, to } = b;
  const before = text[from - 1];
  const after = text[to];
  if (before === ' ' && (after === undefined || after === '\n' || after === '\r')) from--;
  else if (before === ' ' && after === ' ') to++;
  return { from, to, insert: '' };
}

function lineOffsets(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/**
 * Ligne la plus proche de `line` où poser un marqueur : la ligne elle-même, sinon au-dessus (on
 * marque le texte qu'on vient de lire), ou en dessous pour une ligne vide.
 */
export function placeableLine(text: string, line: number): number | null {
  const lines = text.split('\n');
  const states = lineStates(lines);
  const ok = (n: number) => n >= 1 && n <= lines.length && states[n - 1] === 'text' && insertColumn(lines[n - 1].replace(/\r$/, '')) !== null;
  const start = Math.max(1, Math.min(line, lines.length));
  if (ok(start)) return start;
  const blank = states[start - 1] === 'blank';
  const down = () => {
    for (let n = start + 1; n <= lines.length; n++) if (ok(n)) return n;
    return null;
  };
  const up = () => {
    for (let n = start - 1; n >= 1; n--) if (ok(n)) return n;
    return null;
  };
  return blank ? (down() ?? up()) : (up() ?? down());
}

export interface Placed {
  text: string;
  /** Ligne où le marqueur a été posé. */
  line: number;
}

/**
 * Pose un marque-page près de la ligne `line`. Le principal est déplacé (il n'y en a qu'un, sa note
 * le suit) ; un repère s'ajoute, sauf s'il y en a déjà un sur la ligne. Null : rien où le poser.
 */
export function placeBookmark(text: string, line: number, kind: BookmarkKind): Placed | null {
  const target = placeableLine(text, line);
  if (target === null) return null;
  const existing = findBookmarks(text);
  const sameKind = existing.filter((b) => b.kind === kind);
  if (sameKind.some((b) => b.line === target) && (kind === 'mark' || sameKind.length === 1)) return { text, line: target };
  const changes: Change[] = [];
  let note = '';
  if (kind === 'main') {
    note = sameKind[0]?.note ?? '';
    for (const b of sameKind) changes.push(removal(text, b));
  }
  const starts = lineOffsets(text);
  const lineText = text.slice(starts[target - 1], (starts[target] ?? text.length + 1) - 1).replace(/\r$/, '');
  const at = insertColumn(lineText)!;
  // Un repère existant en tête de ligne reste derrière le principal.
  const col = kind === 'main' && !at.atEnd ? (PREFIX.exec(lineText)?.[0].length ?? 0) : at.col;
  const marker = markerText(kind, note);
  changes.push({ from: starts[target - 1] + col, to: starts[target - 1] + col, insert: at.atEnd ? ` ${marker}` : marker });
  return { text: apply(text, changes), line: target };
}

export function removeBookmark(text: string, b: Bookmark): string {
  return apply(text, [removal(text, b)]);
}

/** Change la note et/ou le genre d'un marque-page (repère → principal : l'ancien principal s'en va). */
export function editBookmark(text: string, b: Bookmark, edit: { kind?: BookmarkKind; note?: string }): string {
  const kind = edit.kind ?? b.kind;
  const changes: Change[] = [{ from: b.from, to: b.to, insert: markerText(kind, edit.note ?? b.note) }];
  if (kind === 'main') {
    for (const other of findBookmarks(text)) if (other.kind === 'main' && other.from !== b.from) changes.push(removal(text, other));
  }
  return apply(text, changes);
}

/** Texte de la ligne d'un marque-page, sans la syntaxe Markdown : son nom dans la liste. */
export function bookmarkExcerpt(text: string, line: number): string {
  const raw = text.split('\n')[line - 1] ?? '';
  return raw
    .replace(PREFIX, '')
    .replace(/%%(?:(?!%%).)*%%/g, '')
    .replace(/^\[![^\]\s]+\][+-]?/, '')
    .replace(/<[^>]+>/g, '')
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\$\$?([^$\s][^$]*?)\$\$?/g, '$1')
    .replace(/(\*\*|__|==|~~|`)/g, '')
    .replace(/(^|\s)[*_](\S)/g, '$1$2')
    .replace(/(\S)[*_](\s|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}
