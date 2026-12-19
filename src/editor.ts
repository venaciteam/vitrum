// Mode édition : CodeMirror 6 (comme Obsidian) avec le Markdown brut coloré.
import { Annotation, Compartment, EditorState, Prec, RangeSetBuilder, type Extension, type StateEffect } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  drawSelection,
  dropCursor,
  highlightSpecialChars,
  keymap,
  rectangularSelection,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  codeFolding,
  ensureSyntaxTree,
  foldEffect,
  foldState,
  foldedRanges,
  indentUnit,
  syntaxHighlighting,
  syntaxTree,
  unfoldEffect,
} from '@codemirror/language';
import type { SyntaxNode, Tree } from '@lezer/common';
import { deleteMarkupBackward, markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { tags as t } from '@lezer/highlight';
import { bookmarkTitle, parseMarker, type BookmarkKind } from './bookmarks';
import { bookmarkIcon } from './bookmarkview';
import { icon } from './icons';
import { continueMarkup } from './lists';
import { linkClicks, livePreview, plainBrackets } from './livepreview';
import { hashtagTag, highlightTag, obsidianSyntax } from './mdsyntax';
import { settings } from './settings';

/** Marque les changements venus du disque (pas une saisie : pas d'enregistrement). */
export const fromDisk = Annotation.define<boolean>();

const highlight = HighlightStyle.define([
  { tag: t.heading1, class: 'cm-header cm-header-1' },
  { tag: t.heading2, class: 'cm-header cm-header-2' },
  { tag: t.heading3, class: 'cm-header cm-header-3' },
  { tag: t.heading4, class: 'cm-header cm-header-4' },
  { tag: t.heading5, class: 'cm-header cm-header-5' },
  { tag: t.heading6, class: 'cm-header cm-header-6' },
  { tag: t.strong, class: 'cm-strong' },
  { tag: t.emphasis, class: 'cm-em' },
  { tag: t.strikethrough, class: 'cm-strikethrough' },
  { tag: highlightTag, class: 'cm-highlight' },
  { tag: hashtagTag, class: 'cm-tag' },
  { tag: t.link, class: 'cm-link' },
  { tag: t.url, class: 'cm-url' },
  { tag: t.monospace, class: 'cm-inline-code' },
  { tag: t.quote, class: 'cm-quote' },
  { tag: [t.processingInstruction, t.escape], class: 'cm-formatting' },
  { tag: t.contentSeparator, class: 'cm-hr' },
  { tag: t.labelName, class: 'cm-label' },
  { tag: t.comment, class: 'cm-comment' },
  { tag: t.meta, class: 'cm-meta' },
  { tag: t.atom, class: 'cm-atom' },
  // Code dans les blocs ``` et propriétés YAML.
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], class: 'cm-code-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], class: 'cm-code-string' },
  { tag: [t.number, t.bool, t.null, t.unit], class: 'cm-code-value' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], class: 'cm-code-function' },
  { tag: [t.propertyName, t.attributeName], class: 'cm-code-property' },
  { tag: [t.typeName, t.className, t.namespace], class: 'cm-code-type' },
  { tag: [t.operator, t.derefOperator], class: 'cm-code-operator' },
  { tag: [t.tagName, t.angleBracket], class: 'cm-code-tag' },
  { tag: [t.definition(t.variableName), t.self], class: 'cm-code-def' },
  { tag: [t.punctuation, t.separator, t.bracket], class: 'cm-code-punctuation' },
]);

/** Lignes de blocs de code et de titres : fond et taille, comme Obsidian. */
const lineStyles = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = this.build(u.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      const doc = view.state.doc;
      let last = 0;
      const add = (lineNo: number, cls: string) => {
        if (lineNo <= last) return;
        last = lineNo;
        const line = doc.line(lineNo);
        builder.add(line.from, line.from, Decoration.line({ class: cls }));
      };
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (node) => {
            if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
              const first = doc.lineAt(node.from).number;
              const end = doc.lineAt(node.to).number;
              for (let l = first; l <= end; l++) {
                let cls = 'cm-codeblock';
                if (l === first) cls += ' cm-codeblock-begin';
                if (l === end) cls += ' cm-codeblock-end';
                add(l, cls);
              }
              return false;
            }
            const m = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
            if (m) {
              add(doc.lineAt(node.from).number, `cm-header-line cm-header-line-${m[1]}`);
              return false;
            }
            return undefined;
          },
        });
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// --- Repli des titres et des listes (comme Obsidian) ---
// Flèche à gauche de la ligne au survol, « … » à la place de ce qui est replié. L'état est
// partagé avec la vue de lecture par l'onglet (voir folds.ts).

/** Repli posé par l'onglet (état retenu, autre mode) : pas à signaler en retour. */
const foldSync = Annotation.define<boolean>();

interface FoldTarget {
  line: number;
  /** Où placer la flèche : début du titre, ou puce de l'élément de liste. */
  pos: number;
  from: number;
  to: number;
}

function headingLevelOf(name: string): number {
  const m = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
  return m ? Number(m[1]) : 0;
}

/** Fin de la section d'un titre : juste avant le titre suivant de même niveau ou plus haut. */
function sectionEnd(node: SyntaxNode, level: number): number {
  let last = node;
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    const l = headingLevelOf(next.name);
    if (l && l <= level) break;
    last = next;
  }
  return last.to;
}

/** Titres de premier niveau et éléments de liste à sous-liste qui touchent [from, to]. */
function foldTargets(state: EditorState, tree: Tree, from: number, to: number): FoldTarget[] {
  const doc = state.doc;
  const out: FoldTarget[] = [];
  tree.iterate({
    from,
    to,
    enter: (node) => {
      const level = headingLevelOf(node.name);
      if (level) {
        if (node.node.parent?.name === 'Document') {
          const line = doc.lineAt(node.from);
          const end = sectionEnd(node.node, level);
          if (end > line.to) out.push({ line: line.number, pos: line.from, from: line.to, to: end });
        }
        return false;
      }
      if (node.name === 'ListItem' && (node.node.getChild('BulletList') || node.node.getChild('OrderedList'))) {
        const line = doc.lineAt(node.from);
        if (node.to > line.to) out.push({ line: line.number, pos: node.from, from: line.to, to: node.to });
      }
      if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'Paragraph') return false;
      return undefined;
    },
  });
  return out;
}

function isFoldedAt(state: EditorState, from: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(from, from, (a, b) => {
    if (a === from) found = { from: a, to: b };
  });
  return found;
}

/** Lignes repliées (celle du titre ou de l'élément de liste). */
export function foldedLines(state: EditorState): number[] {
  const out: number[] = [];
  foldedRanges(state).between(0, state.doc.length, (from) => {
    out.push(state.doc.lineAt(from).number);
  });
  return out;
}

function toggleFoldLine(view: EditorView, pos: number): void {
  const state = view.state;
  const line = state.doc.lineAt(pos);
  const existing = isFoldedAt(state, line.to);
  if (existing) {
    view.dispatch({ effects: unfoldEffect.of(existing) });
    return;
  }
  const target = foldTargets(state, syntaxTree(state), line.from, line.to).find((t) => t.line === line.number);
  if (!target) return;
  const head = state.selection.main.head;
  view.dispatch({
    effects: foldEffect.of({ from: target.from, to: target.to }),
    // Curseur dans ce qui disparaît : il remonte en fin de ligne repliée.
    selection: head > target.from && head <= target.to ? { anchor: target.from } : undefined,
  });
}

class FoldArrow extends WidgetType {
  constructor(readonly folded: boolean) {
    super();
  }
  eq(other: FoldArrow): boolean {
    return other.folded === this.folded;
  }
  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = `cm-fold-indicator${this.folded ? ' is-collapsed' : ''}`;
    span.setAttribute('aria-hidden', 'true');
    span.append(icon('chevron-down', 15));
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFoldLine(view, view.posAtDOM(span));
    });
    return span;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const foldArrows = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.startState.field(foldState, false) !== u.state.field(foldState, false)
      ) {
        this.decorations = this.build(u.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const tree = syntaxTree(view.state);
      const seen = new Set<number>();
      const ranges = [];
      for (const { from, to } of view.visibleRanges) {
        for (const t of foldTargets(view.state, tree, from, to)) {
          if (seen.has(t.pos)) continue;
          seen.add(t.pos);
          const folded = !!isFoldedAt(view.state, t.from);
          ranges.push(Decoration.widget({ widget: new FoldArrow(folded), side: -1 }).range(t.pos));
        }
      }
      return Decoration.set(ranges, true);
    }
  },
  { decorations: (v) => v.decorations },
);

function folding(onFolds: (lines: number[]) => void): Extension {
  return [
    codeFolding({
      placeholderDOM: (_view, onclick) => {
        const span = document.createElement('span');
        span.className = 'cm-foldPlaceholder';
        span.title = 'Déplier';
        span.onclick = onclick;
        return span;
      },
    }),
    foldArrows,
    EditorView.updateListener.of((u) => {
      const before = u.startState.field(foldState, false);
      const after = u.state.field(foldState, false);
      if (before === after || u.transactions.some((tr) => tr.annotation(foldSync))) return;
      // Les replis suivent le texte modifié plus haut : rien à signaler. On signale un repli ou un
      // dépliage (flèche, curseur entré dans ce qui était replié, suppression).
      const toggled = u.transactions.some((tr) => tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)));
      if (toggled || (before?.size ?? 0) !== (after?.size ?? 0)) onFolds(foldedLines(u.state));
    }),
  ];
}

/** Replie exactement les lignes données (titres ou éléments de liste), déplie le reste. */
function setFolds(view: EditorView, lines: Iterable<number> | 'all', sync: boolean): void {
  const state = view.state;
  const tree = ensureSyntaxTree(state, state.doc.length, 500) ?? syntaxTree(state);
  const targets = foldTargets(state, tree, 0, state.doc.length);
  const wanted = lines === 'all' ? new Set(targets.map((t) => t.line)) : new Set(lines);
  const current = foldedLines(state);
  if (current.length === wanted.size && current.every((n) => wanted.has(n))) return;
  const effects: StateEffect<unknown>[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    effects.push(unfoldEffect.of({ from, to }));
  });
  for (const t of targets) if (wanted.has(t.line)) effects.push(foldEffect.of({ from: t.from, to: t.to }));
  view.dispatch({ effects, annotations: sync ? foldSync.of(true) : undefined });
}

/** Replis retenus par l'onglet (ouverture du fichier, retour depuis la lecture). */
export function applyFolds(view: EditorView, lines: number[]): void {
  setFolds(view, lines, true);
}

/** « Tout replier » / « Tout déplier ». */
export function foldAll(view: EditorView, collapse: boolean): void {
  setFolds(view, collapse ? 'all' : [], false);
}

/** Déplie ce qui cache la position `pos`. */
function revealPos(view: EditorView, pos: number): void {
  const effects: StateEffect<unknown>[] = [];
  foldedRanges(view.state).between(pos, pos, (from, to) => {
    if (from < pos && pos <= to) effects.push(unfoldEffect.of({ from, to }));
  });
  if (effects.length) view.dispatch({ effects });
}

// --- Marque-pages (voir bookmarks.ts) : icône dans la marge de droite, à hauteur de la ligne ---

class BookmarkIcon extends WidgetType {
  constructor(
    readonly kind: BookmarkKind,
    readonly title: string,
    readonly onClick: (line: number, anchor: HTMLElement) => void,
  ) {
    super();
  }
  eq(other: BookmarkIcon): boolean {
    return other.kind === this.kind && other.title === this.title;
  }
  toDOM(view: EditorView): HTMLElement {
    const span = bookmarkIcon(this.kind, this.title);
    span.classList.add('cm-bookmark');
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onClick(view.state.doc.lineAt(view.posAtDOM(span)).number, span);
    });
    return span;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function bookmarkIcons(onClick: (line: number, anchor: HTMLElement) => void): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        const doc = view.state.doc;
        // Une icône par ligne : le principal l'emporte sur un repère de la même ligne.
        const lines = new Map<number, { kind: BookmarkKind; titles: string[] }>();
        for (const { from, to } of view.visibleRanges) {
          syntaxTree(view.state).iterate({
            from,
            to,
            enter: (node) => {
              if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'Frontmatter' || node.name === 'OfmCommentBlock') return false;
              if (node.name !== 'OfmComment') return undefined;
              const marker = parseMarker(view.state.sliceDoc(node.from, node.to));
              if (marker) {
                const start = doc.lineAt(node.from).from;
                const entry = lines.get(start) ?? { kind: marker.kind, titles: [] };
                if (marker.kind === 'main') entry.kind = 'main';
                entry.titles.push(bookmarkTitle(marker.kind, marker.note));
                lines.set(start, entry);
              }
              return false;
            },
          });
        }
        const ranges = [...lines.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([pos, e]) => Decoration.widget({ widget: new BookmarkIcon(e.kind, e.titles.join('\n'), onClick), side: -1 }).range(pos));
        return Decoration.set(ranges);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Déplie ce qui cache la ligne `line`. */
export function revealLine(view: EditorView, line: number): void {
  const doc = view.state.doc;
  revealPos(view, doc.line(Math.max(1, Math.min(line, doc.lines))).from);
}

/** Hauteur à l'écran du haut de la ligne `line`, même hors de la partie affichée (estimation). */
export function editorLineTop(view: EditorView, line: number): number {
  const doc = view.state.doc;
  const pos = doc.line(Math.max(1, Math.min(line, doc.lines))).from;
  return view.documentTop + view.lineBlockAt(pos).top;
}

/** Ligne du curseur, si elle est visible entre `top` et `bottom` (coordonnées de la fenêtre). */
export function visibleCursorLine(view: EditorView, top: number, bottom: number): number | null {
  const head = view.state.selection.main.head;
  const coords = view.coordsAtPos(head);
  if (!coords || coords.bottom < top || coords.top > bottom) return null;
  return view.state.doc.lineAt(head).number;
}

const frenchPhrases = EditorState.phrases.of({
  Find: 'Rechercher',
  Replace: 'Remplacer',
  next: 'suivant',
  previous: 'précédent',
  all: 'tout',
  'match case': 'respecter la casse',
  regexp: 'expression régulière',
  'by word': 'mot entier',
  replace: 'remplacer',
  'replace all': 'tout remplacer',
  close: 'fermer',
  'current match': 'occurrence actuelle',
  'on line': 'à la ligne',
  'replaced $ matches': '$ remplacements',
  'replaced match on line $': 'remplacé à la ligne $',
  'Go to line': 'Aller à la ligne',
  go: 'aller',
});

export interface EditorOptions {
  readonly: boolean;
  onChange: () => void;
  onSave: () => void;
  /** Repli ou dépliage fait dans l'éditeur : lignes repliées. */
  onFolds: (lines: number[]) => void;
  /** Ctrl+clic (⌘+clic) sur un lien : adresse ou cible du `[[wikilink]]`. */
  onOpenLink: (href: string) => void;
  /** Clic sur l'icône d'un marque-page, dans la marge. */
  onBookmark: (line: number, anchor: HTMLElement) => void;
}

const editable = new Compartment();
const spelling = new Compartment();
const preview = new Compartment();

function previewExt(): Extension {
  return settings.livePreview ? livePreview : [];
}

function editableExt(readonly: boolean): Extension {
  return [EditorState.readOnly.of(readonly), EditorView.editable.of(!readonly)];
}

function spellExt(): Extension {
  return EditorView.contentAttributes.of({
    spellcheck: settings.spellcheck ? 'true' : 'false',
    autocorrect: 'off',
    autocapitalize: 'off',
    lang: 'fr',
  });
}

function extensions(opts: EditorOptions): Extension[] {
  return [
    history(),
    drawSelection(),
    dropCursor(),
    highlightSpecialChars(),
    rectangularSelection(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.lineWrapping,
    EditorState.tabSize.of(4),
    indentUnit.of('\t'),
    closeBrackets(),
    yamlFrontmatter({
      content: markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false, extensions: obsidianSyntax }),
    }),
    // Entrée et Retour arrière dans les listes ; Entrée est maison (voir lists.ts).
    Prec.high(keymap.of([{ key: 'Enter', run: continueMarkup }, { key: 'Backspace', run: deleteMarkupBackward }])),
    syntaxHighlighting(highlight),
    lineStyles,
    folding((lines) => opts.onFolds(lines)),
    preview.of(previewExt()),
    linkClicks((href) => opts.onOpenLink(href)),
    plainBrackets,
    bookmarkIcons((line, anchor) => opts.onBookmark(line, anchor)),
    highlightSelectionMatches(),
    search({ top: true }),
    frenchPhrases,
    keymap.of([
      { key: 'Mod-s', run: () => (opts.onSave(), true) },
      ...closeBracketsKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    editable.of(editableExt(opts.readonly)),
    spelling.of(spellExt()),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromDisk))) opts.onChange();
    }),
  ];
}

const optionsOf = new WeakMap<EditorView, EditorOptions>();

export function createEditor(parent: HTMLElement, doc: string, opts: EditorOptions): EditorView {
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: extensions(opts) }) });
  optionsOf.set(view, opts);
  return view;
}

/** Nouveau document (autre fichier) : historique d'annulation remis à zéro. */
export function resetEditor(view: EditorView, doc: string, readonly: boolean): void {
  const opts = optionsOf.get(view);
  if (!opts) return;
  opts.readonly = readonly;
  view.setState(EditorState.create({ doc, extensions: extensions(opts) }));
}

export function setReadonly(view: EditorView, readonly: boolean): void {
  view.dispatch({ effects: editable.reconfigure(editableExt(readonly)) });
}

export function refreshSpellcheck(view: EditorView): void {
  view.dispatch({ effects: spelling.reconfigure(spellExt()) });
}

/** Aperçu en direct activé ou désactivé dans les réglages. */
export function refreshLivePreview(view: EditorView): void {
  view.dispatch({ effects: preview.reconfigure(previewExt()) });
}

/** Remplace le texte par la version du disque en ne touchant que ce qui diffère. */
export function applyDiskText(view: EditorView, text: string): void {
  const old = view.state.doc.toString();
  if (old === text) return;
  let start = 0;
  while (start < old.length && start < text.length && old[start] === text[start]) start++;
  let endOld = old.length;
  let endNew = text.length;
  while (endOld > start && endNew > start && old[endOld - 1] === text[endNew - 1]) {
    endOld--;
    endNew--;
  }
  view.dispatch({
    changes: { from: start, to: endOld, insert: text.slice(start, endNew) },
    annotations: fromDisk.of(true),
  });
}

/** Première ligne visible dans le conteneur qui fait défiler l'éditeur. */
/** Rectangle à l'écran de la ligne qui commence à `pos`, si elle est affichée. */
function lineRect(view: EditorView, pos: number): DOMRect | null {
  const { node } = view.domAtPos(pos);
  const elem = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const line = elem?.closest('.cm-line');
  return line ? line.getBoundingClientRect() : null;
}

/**
 * Ligne (fractionnaire, comme dans reader.ts) affichée à la hauteur `y` de la fenêtre. Tout se
 * mesure à l'écran : les calculs restent justes quand la note est agrandie par le zoom.
 */
export function editorLineAtY(view: EditorView, y: number): number {
  const content = view.contentDOM.getBoundingClientRect();
  if (y <= content.top) return 1;
  const pos = view.posAtCoords({ x: content.left + 4, y }, false);
  const line = view.state.doc.lineAt(pos);
  const r = lineRect(view, line.from);
  const frac = r && r.height > 0 ? (y - r.top) / r.height : 0;
  return line.number + Math.max(0, Math.min(0.999, frac));
}

/**
 * Fait défiler `scroller` pour que la ligne `line` (fractionnaire) arrive à `offset` pixels
 * de son haut. CodeMirror amène d'abord la ligne à l'écran, puis on corrige au pixel près
 * d'après sa position réelle.
 */
export function scrollEditorLineTo(view: EditorView, scroller: HTMLElement, line: number, offset: number): void {
  const doc = view.state.doc;
  const n = Math.max(1, Math.min(Math.floor(line), doc.lines));
  const from = doc.line(n).from;
  const frac = n === Math.floor(line) ? line - n : 0;
  view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: offset }) });
  const fix = {
    read: (v: EditorView) => {
      const r = lineRect(v, from);
      return r ? r.top + frac * r.height - (scroller.getBoundingClientRect().top + offset) : 0;
    },
    write: (delta: number) => {
      if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
    },
  };
  view.requestMeasure(fix);
  requestAnimationFrame(() => view.requestMeasure(fix));
}

export function scrollToLine(view: EditorView, line: number, select = false): void {
  const doc = view.state.doc;
  const pos = doc.line(Math.max(1, Math.min(line, doc.lines))).from;
  revealPos(view, pos);
  view.dispatch({
    selection: select ? { anchor: pos } : undefined,
    effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 }),
  });
}

export function openSearch(view: EditorView): void {
  view.focus();
  openSearchPanel(view);
}
