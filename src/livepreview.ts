// Mode édition, aperçu en direct (comme Obsidian) : le texte s'affiche mis en forme et les marques
// Markdown (#, **, ==, [[ ]], - [ ]…) ne réapparaissent que là où se trouve le curseur, pour
// pouvoir les retoucher. Désactivable dans les Paramètres (réglage `livePreview`).
import { RangeSet, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { foldState, syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { parseMarker } from './bookmarks';
import { icon } from './icons';
import { parseHtmlTag } from './mdsyntax';
import { CALLOUT_ICONS } from './reader';

// --- Liens : Ctrl+clic (⌘+clic sur Mac) les ouvre, dans les deux styles d'édition ---

/** Lien sous la position `pos` : adresse, ou cible d'un `[[wikilink]]`. */
function linkAt(state: EditorState, pos: number): string | null {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === 'URL') return state.sliceDoc(node.from, node.to);
    if (node.name === 'Link' || node.name === 'Autolink') {
      const url = node.getChild('URL');
      return url ? state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '') : null;
    }
    if (node.name === 'WikiLink') {
      const inner = state.sliceDoc(node.from + 2, node.to - 2);
      return inner.split('|')[0].trim() || null;
    }
  }
  return null;
}

export function linkClicks(open: (href: string) => void): Extension {
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 || !(e.ctrlKey || e.metaKey) || e.altKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      const href = linkAt(view.state, pos);
      if (!href) return false;
      e.preventDefault();
      open(href);
      return true;
    },
  });
}

// --- `[texte]` sans adresse : du texte ordinaire, comme en lecture (pas la couleur des liens) ---

const plainText = Decoration.mark({ class: 'cm-plain-text' });

export const plainBrackets = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const ranges: Range<Decoration>[] = [];
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (ref) => {
            if (ref.name === 'FencedCode' || ref.name === 'CodeBlock' || ref.name === 'Frontmatter') return false;
            if (ref.name === 'Link' && !ref.node.getChild('URL') && !ref.node.getChild('LinkLabel')) {
              ranges.push(plainText.range(ref.from, ref.to));
            }
            return undefined;
          },
        });
      }
      return Decoration.set(ranges, true);
    }
  },
  { decorations: (v) => v.decorations },
);

// --- Éléments affichés à la place des marques ---

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    return span;
  }
}

/** Coche ou décoche la tâche de la ligne de `pos` (modification ordinaire : annulable, enregistrée). */
function toggleTaskAt(view: EditorView, pos: number): void {
  if (view.state.readOnly) return;
  const line = view.state.doc.lineAt(pos);
  const m = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)\]/.exec(line.text);
  if (!m) return;
  const at = line.from + m[1].length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('span');
    box.className = `cm-lp-checkbox${this.checked ? ' is-checked' : ''}`;
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(this.checked));
    box.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleTaskAt(view, view.posAtDOM(box));
    });
    return box;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-hr';
    return span;
  }
}

class CalloutIconWidget extends WidgetType {
  constructor(
    readonly type: string,
    readonly title: string,
  ) {
    super();
  }
  eq(other: CalloutIconWidget): boolean {
    return other.type === this.type && other.title === this.title;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-callout-icon';
    span.append(icon(CALLOUT_ICONS[this.type] ?? 'pencil', 16));
    // Callout sans titre : Obsidian affiche le type (« Note », « Warning »…).
    if (this.title) {
      const label = document.createElement('span');
      label.className = 'cm-lp-callout-default-title';
      label.textContent = this.title;
      span.append(label);
    }
    return span;
  }
}

// --- Décorations ---

const hidden = Decoration.replace({});
const linkText = Decoration.mark({ class: 'cm-lp-link' });
const taskDone = Decoration.mark({ class: 'cm-lp-task-done' });
const htmlTagMark = Decoration.mark({ class: 'cm-lp-html-tag' });

const INLINE_MARKS: Record<string, string> = {
  Emphasis: 'EmphasisMark',
  StrongEmphasis: 'EmphasisMark',
  Strikethrough: 'StrikethroughMark',
  Highlight: 'HighlightMark',
  InlineCode: 'CodeMark',
};

const CALLOUT_HEAD = /^(\s*>\s*)\[!([^\]\s]+)\]([+-]?)[ \t]?(.*)$/;

class Builder {
  readonly decos: Range<Decoration>[] = [];
  readonly atoms: Range<Decoration>[] = [];
  private hiddenRanges = new Set<string>();
  private from = 0;
  private to = 0;

  constructor(
    private state: EditorState,
    private focused: boolean,
  ) {}

  /** Une sélection touche [from, to] : on y montre les marques. */
  private touches(from: number, to: number): boolean {
    return this.focused && this.state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  }

  private touchesLines(from: number, to: number): boolean {
    const doc = this.state.doc;
    return this.touches(doc.lineAt(from).from, doc.lineAt(to).to);
  }

  private inRange(from: number, to: number): boolean {
    return from >= this.from && to <= this.to;
  }

  private hide(from: number, to: number): void {
    if (to <= from || !this.inRange(from, to)) return;
    const key = `${from}:${to}`;
    if (this.hiddenRanges.has(key)) return;
    this.hiddenRanges.add(key);
    const d = hidden.range(from, to);
    this.decos.push(d);
    this.atoms.push(d);
  }

  private replace(from: number, to: number, widget: WidgetType): void {
    if (to < from || !this.inRange(from, to)) return;
    const d = Decoration.replace({ widget }).range(from, to);
    this.decos.push(d);
    this.atoms.push(d);
  }

  private mark(from: number, to: number, deco: Decoration): void {
    if (to > from && this.inRange(from, to)) this.decos.push(deco.range(from, to));
  }

  private line(pos: number, cls: string, attributes?: Record<string, string>): void {
    if (this.inRange(pos, pos)) this.decos.push(Decoration.line({ class: cls, attributes }).range(this.state.doc.lineAt(pos).from));
  }

  /** Espace qui suit une marque (`# `, `- `, `> `) : masqué avec elle. */
  private withSpace(pos: number): number {
    const c = this.state.sliceDoc(pos, pos + 1);
    return c === ' ' || c === '\t' ? pos + 1 : pos;
  }

  run(tree: ReturnType<typeof syntaxTree>, from: number, to: number): void {
    this.from = from;
    this.to = to;
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const node = ref.node;
        const name = node.name;
        if (name === 'FencedCode' || name === 'CodeBlock' || name === 'Frontmatter' || name === 'HTMLBlock' || name === 'Image' || name === 'WikiEmbed') {
          return false;
        }
        // Commentaires `%%…%%` : toujours affichés, grisés (rien à masquer dedans). Sauf les
        // marque-pages, remplacés par leur icône dans la marge (voir bookmarkIcons, editor.ts).
        if (name === 'OfmCommentBlock') return false;
        if (name === 'OfmComment') {
          if (parseMarker(this.state.sliceDoc(node.from, node.to))) this.hide(node.from, node.to);
          return false;
        }
        if (node.getChild('HTMLTag')) this.htmlTags(node);
        if (/^ATXHeading\d$/.test(name)) this.heading(node);
        else if (name in INLINE_MARKS) this.inline(node, INLINE_MARKS[name]);
        else if (name === 'Link') this.link(node);
        else if (name === 'WikiLink') this.wikiLink(node);
        else if (name === 'Escape') {
          if (!this.touches(node.from, node.to)) this.hide(node.from, node.from + 1);
        } else if (name === 'Blockquote') this.blockquote(node);
        else if (name === 'ListItem') this.listItem(node);
        else if (name === 'HorizontalRule') {
          if (!this.touchesLines(node.from, node.to)) {
            this.line(node.from, 'cm-lp-hr-line');
            this.replace(node.from, node.to, new RuleWidget());
          }
        }
        return undefined;
      },
    });
  }

  private heading(node: SyntaxNode): void {
    if (this.touchesLines(node.from, node.to)) return;
    const marks = node.getChildren('HeaderMark');
    const open = marks[0];
    if (open && open.from === node.from) this.hide(open.from, this.withSpace(open.to));
    const close = marks.length > 1 ? marks[marks.length - 1] : null;
    if (close && close.to === node.to) {
      let start = close.from;
      while (start > node.from && /[ \t]/.test(this.state.sliceDoc(start - 1, start))) start--;
      this.hide(start, close.to);
    }
  }

  private inline(node: SyntaxNode, markName: string): void {
    if (this.touches(node.from, node.to)) return;
    for (const m of node.getChildren(markName)) this.hide(m.from, m.to);
  }

  /**
   * `<mark style="…">texte</mark>` (surligneur d'Obsidian), `<u>`, `<span style="color: …">`… : comme
   * en lecture, le texte prend la mise en forme et les balises disparaissent. Curseur dans le passage :
   * le texte garde sa mise en forme, les balises reviennent en gris pâle pour pouvoir les modifier.
   */
  private htmlTags(parent: SyntaxNode): void {
    const stack: { name: string; style: string; from: number; to: number }[] = [];
    for (const node of parent.getChildren('HTMLTag')) {
      const tag = parseHtmlTag(this.state.sliceDoc(node.from, node.to));
      if (!tag) continue;
      if (!tag.closing) {
        stack.push({ name: tag.name, style: tag.style, from: node.from, to: node.to });
        continue;
      }
      const i = stack.map((t) => t.name).lastIndexOf(tag.name);
      if (i < 0) continue;
      const open = stack[i];
      stack.length = i;
      const cls = tag.name === 'mark' ? 'cm-lp-html-mark' : 'cm-lp-html';
      if (open.to < node.from) {
        this.mark(open.to, node.from, Decoration.mark({ class: cls, attributes: open.style ? { style: open.style } : undefined }));
      }
      if (this.touches(open.from, node.to)) {
        this.mark(open.from, open.to, htmlTagMark);
        this.mark(node.from, node.to, htmlTagMark);
      } else {
        this.hide(open.from, open.to);
        this.hide(node.from, node.to);
      }
    }
  }

  /** `[texte](adresse)` : seul le texte reste. */
  private link(node: SyntaxNode): void {
    if (!node.getChild('URL') && !node.getChild('LinkLabel')) return;
    if (this.touches(node.from, node.to)) return;
    const marks = node.getChildren('LinkMark');
    if (marks.length < 2 || marks[0].from !== node.from) return;
    const textFrom = marks[0].to;
    const textTo = marks[1].from;
    this.hide(node.from, textFrom);
    this.mark(textFrom, textTo, linkText);
    this.hide(textTo, node.to);
  }

  /** `[[note|alias]]` : seul l'alias (ou le nom de la note) reste. */
  private wikiLink(node: SyntaxNode): void {
    if (this.touches(node.from, node.to)) return;
    const inner = this.state.sliceDoc(node.from + 2, node.to - 2);
    const pipe = inner.indexOf('|');
    const textFrom = pipe >= 0 ? node.from + 2 + pipe + 1 : node.from + 2;
    this.hide(node.from, textFrom);
    this.mark(textFrom, node.to - 2, linkText);
    this.hide(node.to - 2, node.to);
  }

  /** Citations (barre à gauche) et callouts (encadré coloré, icône, titre). */
  private blockquote(node: SyntaxNode): void {
    const doc = this.state.doc;
    const first = doc.lineAt(node.from);
    const last = doc.lineAt(node.to);
    const head = CALLOUT_HEAD.exec(first.text);
    const type = head?.[2].toLowerCase() ?? '';
    for (let n = first.number; n <= last.number; n++) {
      const line = doc.line(n);
      if (!this.inRange(line.from, line.from)) continue;
      if (head) {
        let cls = 'cm-lp-callout callout';
        if (n === first.number) cls += ' cm-lp-callout-title';
        if (n === last.number) cls += ' cm-lp-callout-last';
        this.line(line.from, cls, { 'data-callout': type });
      } else {
        this.line(line.from, 'cm-lp-quote');
      }
    }
    // Les `>` des lignes suivantes sont rangés dans le paragraphe, pas dans la citation.
    const marks: SyntaxNode[] = [];
    const collect = (parent: SyntaxNode) => {
      for (let ch = parent.firstChild; ch; ch = ch.nextSibling) {
        if (ch.name === 'QuoteMark') marks.push(ch);
        else collect(ch);
      }
    };
    collect(node);
    for (const mark of marks) {
      if (!this.touchesLines(mark.from, mark.to)) this.hide(mark.from, this.withSpace(mark.to));
    }
    if (head && !this.touchesLines(first.from, first.to)) {
      const markerFrom = first.from + head[1].length;
      const titleFrom = first.to - head[4].length;
      const title = head[4].trim() ? '' : type.charAt(0).toUpperCase() + type.slice(1);
      this.replace(markerFrom, titleFrom, new CalloutIconWidget(type, title));
    }
  }

  /** Puce → point, `- [ ]` → case à cocher cliquable. Les numéros restent. */
  private listItem(node: SyntaxNode): void {
    const mark = node.getChild('ListMark');
    if (!mark) return;
    const task = node.getChild('Task');
    const marker = task?.getChild('TaskMarker');
    if (task && marker) {
      const checked = !/^\[\s\]$/.test(this.state.sliceDoc(marker.from, marker.to));
      if (!this.touches(mark.from, marker.to)) this.replace(mark.from, this.withSpace(marker.to), new CheckboxWidget(checked));
      if (checked) this.mark(this.withSpace(marker.to), task.to, taskDone);
      return;
    }
    if (!/^[-*+]$/.test(this.state.sliceDoc(mark.from, mark.to))) return;
    if (!this.touches(mark.from, mark.to)) this.replace(mark.from, this.withSpace(mark.to), new BulletWidget());
  }
}

const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atoms: RangeSet<Decoration>;
    constructor(view: EditorView) {
      ({ decorations: this.decorations, atoms: this.atoms } = this.build(view));
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        u.focusChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.startState.field(foldState, false) !== u.state.field(foldState, false)
      ) {
        ({ decorations: this.decorations, atoms: this.atoms } = this.build(u.view));
      }
    }
    build(view: EditorView) {
      const b = new Builder(view.state, view.hasFocus);
      const tree = syntaxTree(view.state);
      for (const { from, to } of view.visibleRanges) b.run(tree, from, to);
      return { decorations: Decoration.set(b.decos, true), atoms: RangeSet.of(b.atoms, true) };
    }
  },
  { decorations: (v) => v.decorations },
);

/** Aperçu en direct : à placer dans un compartiment de l'éditeur (réglage `livePreview`). */
export const livePreview: Extension = [
  preview,
  EditorView.atomicRanges.of((view) => view.plugin(preview)?.atoms ?? RangeSet.empty),
  EditorView.editorAttributes.of({ class: 'cm-lp' }),
];
