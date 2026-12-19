// Marque-pages à l'écran (le format est dans bookmarks.ts) : icônes de la marge en lecture et
// petite liste à droite de la note. En édition, les icônes sont des décorations de l'éditeur.
import { bookmarkTitle, type Bookmark, type BookmarkKind } from './bookmarks';
import { icon } from './icons';
import { settings, updateSettings } from './settings';
import { el } from './ui';

/** Un marque-page par ligne affichée : le principal l'emporte sur un repère de la même ligne. */
function byLine(bookmarks: Bookmark[]): { line: number; kind: BookmarkKind; title: string }[] {
  const lines = new Map<number, { line: number; kind: BookmarkKind; titles: string[] }>();
  for (const b of bookmarks) {
    const e = lines.get(b.line) ?? { line: b.line, kind: b.kind, titles: [] };
    if (b.kind === 'main') e.kind = 'main';
    e.titles.push(bookmarkTitle(b.kind, b.note));
    lines.set(b.line, e);
  }
  return [...lines.values()].map((e) => ({ line: e.line, kind: e.kind, title: e.titles.join('\n') }));
}

export function bookmarkIcon(kind: BookmarkKind, title: string): HTMLElement {
  const span = el('span', `bookmark-icon mod-${kind}`);
  span.title = title;
  span.append(icon(kind === 'main' ? 'bookmark' : 'flag', 15));
  return span;
}

// --- Lecture : icônes dans la marge de droite, à hauteur du bloc marqué ---

const INLINE_TAGS = new Set(['A', 'EM', 'STRONG', 'CODE', 'SPAN', 'DEL', 'S', 'MARK', 'IMG', 'SUP', 'SUB', 'U', 'KBD', 'BR', 'INPUT']);

/** Plus petit bloc du rendu qui contient la ligne `line` du source. */
function blockForLine(root: HTMLElement, line: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let span = Infinity;
  root.querySelectorAll<HTMLElement>('[data-sourcepos]').forEach((node) => {
    if (INLINE_TAGS.has(node.tagName)) return;
    const m = /^(\d+):\d+-(\d+):(\d+)/.exec(node.dataset.sourcepos ?? '');
    if (!m) return;
    const start = Number(m[1]);
    const end = Math.max(start, Number(m[3]) === 0 ? Number(m[2]) - 1 : Number(m[2]));
    if (start <= line && line <= end && end - start <= span) {
      best = node;
      span = end - start;
    }
  });
  return best;
}

export class ReaderBookmarkIcons {
  private layer: HTMLElement;
  private items: { line: number; el: HTMLElement }[] = [];
  private observer: ResizeObserver;

  constructor(
    private sizer: HTMLElement,
    private root: HTMLElement,
    private onClick: (line: number, anchor: HTMLElement) => void,
  ) {
    this.layer = el('div', 'bookmark-layer');
    sizer.append(this.layer);
    // Images, diagrammes, replis, largeur de la fenêtre : la hauteur des blocs change.
    this.observer = new ResizeObserver(() => this.position());
    this.observer.observe(root);
  }

  update(bookmarks: Bookmark[]): void {
    this.layer.replaceChildren();
    this.items = byLine(bookmarks).map(({ line, kind, title }) => {
      const span = bookmarkIcon(kind, title);
      span.addEventListener('mousedown', (e) => e.preventDefault());
      span.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onClick(line, span);
      });
      this.layer.append(span);
      return { line, el: span };
    });
    this.position();
  }

  position(): void {
    if (!this.items.length) return;
    const origin = this.sizer.getBoundingClientRect();
    // Note agrandie par le zoom (transform) : on revient aux mesures de la mise en page.
    const scale = this.sizer.offsetHeight ? origin.height / this.sizer.offsetHeight : 1;
    for (const item of this.items) {
      const block = blockForLine(this.root, item.line);
      // Bloc replié (ou absent) : pas d'icône.
      if (!block || !block.getClientRects().length) {
        item.el.classList.add('is-hidden');
        continue;
      }
      const style = getComputedStyle(block);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
      item.el.classList.remove('is-hidden');
      item.el.style.top = `${(block.getBoundingClientRect().top - origin.top) / scale + (parseFloat(style.paddingTop) || 0)}px`;
      item.el.style.height = `${lineHeight}px`;
    }
  }

  destroy(): void {
    this.observer.disconnect();
    this.layer.remove();
  }
}

// --- Liste des marque-pages, à droite de la note ---

export interface BookmarkListHost {
  go(b: Bookmark): void;
  edit(b: Bookmark): void;
  remove(b: Bookmark): void;
}

export interface BookmarkListItem {
  bookmark: Bookmark;
  /** Texte de la ligne marquée. */
  excerpt: string;
}

/**
 * Affichée dès que la note a des marque-pages. Ouverte à droite de la note quand la place le
 * permet (fermée, elle se réduit à un bouton) ; sans la place, le bouton l'ouvre par-dessus le texte.
 */
export class BookmarkList {
  readonly dom: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private count: HTMLElement;
  private list: HTMLElement;
  /** Pas la place à droite du texte. */
  private compact = false;
  /** Ouverte par-dessus le texte (mode compact). */
  private floating = false;
  private closeFloating = () => this.setFloating(false);

  constructor(private host: BookmarkListHost) {
    this.dom = el('div', 'bookmark-list is-hidden');
    this.toggleBtn = el('button', 'bookmark-list-toggle');
    this.toggleBtn.title = 'Marque-pages de la note';
    this.count = el('span', 'bookmark-list-count');
    this.toggleBtn.append(icon('bookmark', 15), this.count);
    this.toggleBtn.addEventListener('click', () => {
      if (this.compact) this.setFloating(!this.floating);
      else updateSettings({ bookmarkList: true });
    });

    const panel = el('div', 'bookmark-list-panel');
    const header = el('div', 'bookmark-list-header');
    const close = el('button', 'clickable-icon bookmark-list-close');
    close.title = 'Réduire';
    close.append(icon('x', 14));
    close.addEventListener('click', () => {
      if (this.compact) this.setFloating(false);
      else updateSettings({ bookmarkList: false });
    });
    header.append(el('span', 'bookmark-list-title', 'Marque-pages'), close);
    this.list = el('div', 'bookmark-list-items');
    panel.append(header, this.list);
    this.dom.append(this.toggleBtn, panel);
    this.dom.addEventListener('mousedown', (e) => e.stopPropagation());
    this.sync();
  }

  update(items: BookmarkListItem[]): void {
    this.dom.classList.toggle('is-hidden', !items.length);
    if (!items.length) this.setFloating(false);
    this.count.textContent = String(items.length);
    this.list.replaceChildren();
    const sorted = [...items].sort((a, b) => (a.bookmark.kind === b.bookmark.kind ? a.bookmark.from - b.bookmark.from : a.bookmark.kind === 'main' ? -1 : 1));
    for (const { bookmark: b, excerpt } of sorted) {
      const row = el('div', `bookmark-list-item mod-${b.kind}`);
      const text = el('div', 'bookmark-list-text');
      const label = b.note || excerpt || '(ligne sans texte)';
      text.append(el('div', 'bookmark-list-label', label));
      if (b.note && excerpt) text.append(el('div', 'bookmark-list-excerpt', excerpt));
      row.title = `${bookmarkTitle(b.kind, b.note)}\nLigne ${b.line}${excerpt ? ` : ${excerpt}` : ''}`;
      const actions = el('div', 'bookmark-list-actions');
      const action = (name: string, title: string, fn: () => void) => {
        const a = el('button', 'clickable-icon');
        a.title = title;
        a.append(icon(name, 14));
        a.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
        actions.append(a);
      };
      action('pencil', 'Modifier la note', () => this.host.edit(b));
      action('x', b.kind === 'main' ? 'Retirer le marque-page' : 'Retirer le repère', () => this.host.remove(b));
      row.append(bookmarkIcon(b.kind, ''), text, actions);
      row.addEventListener('click', () => {
        this.setFloating(false);
        this.host.go(b);
      });
      this.list.append(row);
    }
  }

  /** Place disponible à droite du texte (appelé quand la vue change de taille). */
  setCompact(compact: boolean): void {
    if (compact === this.compact) return;
    this.compact = compact;
    if (!compact) this.setFloating(false);
    this.sync();
  }

  /** État ouvert ou réduit (réglage partagé par tous les onglets). */
  sync(): void {
    const open = this.compact ? this.floating : settings.bookmarkList;
    this.dom.classList.toggle('is-open', open);
    this.dom.classList.toggle('is-compact', this.compact);
  }

  private setFloating(floating: boolean): void {
    if (floating === this.floating) return;
    this.floating = floating;
    if (floating) setTimeout(() => document.addEventListener('mousedown', this.closeFloating));
    else document.removeEventListener('mousedown', this.closeFloating);
    this.sync();
  }

  destroy(): void {
    document.removeEventListener('mousedown', this.closeFloating);
  }
}
