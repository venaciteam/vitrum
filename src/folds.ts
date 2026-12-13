// Repli des titres et des listes, comme Obsidian : mémoire par fichier (partagée par les modes
// lecture et édition) et repli dans la vue de lecture. Le repli du mode édition est dans editor.ts.
import { icon } from './icons';
import { el } from './ui';

// --- Mémoire par fichier (stockage local de la fenêtre, propre à chaque machine) ---

const STORE_KEY = 'vitrum.folds';
const MAX_FILES = 300;

function readStore(): Record<string, string[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

const storeKey = (path: string) => path.toLowerCase();

export function loadFolds(path: string): string[] {
  const keys = readStore()[storeKey(path)];
  return Array.isArray(keys) ? keys : [];
}

/** Enregistre les replis d'un fichier ; les fichiers les plus anciens sont oubliés au-delà de 300. */
export function saveFolds(path: string, keys: string[]): void {
  const store = readStore();
  const k = storeKey(path);
  delete store[k];
  if (keys.length) store[k] = keys;
  const names = Object.keys(store);
  for (const old of names.slice(0, Math.max(0, names.length - MAX_FILES))) delete store[old];
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // stockage indisponible : les replis ne seront pas retenus
  }
}

// --- Vue de lecture ---

const lineOf = (node: Element): number => Number((node as HTMLElement).dataset.sourcepos?.split(':')[0]) || 0;

function headingLevel(node: Element): number {
  const m = /^H([1-6])$/.exec(node.tagName);
  return m ? Number(m[1]) : 0;
}

function sublist(li: Element): Element | undefined {
  return Array.from(li.children).find((c) => c.tagName === 'UL' || c.tagName === 'OL');
}

/**
 * Replis de la vue de lecture. Les titres replient tout ce qui les suit jusqu'au titre suivant de
 * même niveau ou plus haut (seulement ceux du premier niveau de la note, pas ceux des callouts) ;
 * un élément de liste replie ses sous-listes.
 */
export class ReaderFolds {
  constructor(
    private root: HTMLElement,
    folded: Iterable<number>,
    private onChange: () => void,
  ) {
    const children = Array.from(root.children);
    children.forEach((h, i) => {
      const level = headingLevel(h);
      if (!level) return;
      const next = children[i + 1];
      if (!next || next.matches('section.footnotes') || (headingLevel(next) && headingLevel(next) <= level)) return;
      this.makeFoldable(h, 'heading-collapse-indicator', h);
    });
    root.querySelectorAll('li').forEach((li) => {
      const sub = sublist(li);
      if (!sub) return;
      const before = sub.previousElementSibling;
      this.makeFoldable(li, 'list-collapse-indicator', before?.tagName === 'P' ? before : null, sub);
    });
    this.setLines(folded, false);
  }

  /** Flèche de repli et « … » affiché quand c'est replié. */
  private makeFoldable(node: Element, cls: string, ellipsisIn: Element | null, ellipsisBefore?: Element): void {
    node.classList.add('is-foldable');
    const indicator = el('span', `collapse-indicator ${cls}`);
    indicator.append(icon('chevron-down', 15));
    indicator.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggle(node);
    });
    node.prepend(indicator);
    const ellipsis = el('span', 'collapse-ellipsis');
    ellipsis.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggle(node);
    });
    if (ellipsisIn) ellipsisIn.append(ellipsis);
    else if (ellipsisBefore) ellipsisBefore.before(ellipsis);
  }

  private foldables(): HTMLElement[] {
    return Array.from(this.root.querySelectorAll<HTMLElement>('.is-foldable'));
  }

  private toggle(node: Element): void {
    node.classList.toggle('is-collapsed');
    this.apply();
    this.onChange();
  }

  /** Lignes (du source) des titres et éléments repliés. */
  lines(): number[] {
    return this.foldables()
      .filter((n) => n.classList.contains('is-collapsed'))
      .map(lineOf)
      .filter((n) => n > 0);
  }

  allLines(): number[] {
    return this.foldables().map(lineOf).filter((n) => n > 0);
  }

  setLines(lines: Iterable<number>, notify = true): void {
    const set = new Set(lines);
    for (const node of this.foldables()) node.classList.toggle('is-collapsed', set.has(lineOf(node)));
    this.apply();
    if (notify) this.onChange();
  }

  /** Masque ce que couvrent les titres repliés (les listes repliées se masquent en CSS). */
  private apply(): void {
    const stack: { level: number; collapsed: boolean }[] = [];
    for (const child of Array.from(this.root.children)) {
      const level = headingLevel(child);
      if (level) while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const hidden = !child.matches('section.footnotes') && stack.some((s) => s.collapsed);
      child.classList.toggle('is-folded-away', hidden);
      if (level) stack.push({ level, collapsed: child.classList.contains('is-collapsed') });
    }
  }

  /**
   * Déplie ce qui cache `node` (résultat de recherche, titre choisi dans le plan…). Le nœud
   * lui-même reste replié s'il l'était : seul ce qui le contient s'ouvre.
   */
  reveal(node: Node): void {
    const start = node instanceof Element ? node : node.parentElement;
    if (!start || !this.root.contains(start)) return;
    let changed = false;
    for (let li = start.closest('li.is-collapsed'); li && this.root.contains(li); li = li.parentElement?.closest('li.is-collapsed') ?? null) {
      if (sublist(li)?.contains(start)) {
        li.classList.remove('is-collapsed');
        changed = true;
      }
    }
    let top: Element | null = start;
    while (top && top.parentElement !== this.root) top = top.parentElement;
    if (top) {
      const stack: { level: number; node: Element }[] = [];
      for (const child of Array.from(this.root.children)) {
        const level = headingLevel(child);
        if (level) while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
        if (child === top) break;
        if (level) stack.push({ level, node: child });
      }
      for (const { node: h } of stack) {
        if (h.classList.contains('is-collapsed')) {
          h.classList.remove('is-collapsed');
          changed = true;
        }
      }
    }
    if (changed) {
      this.apply();
      this.onChange();
    }
  }
}
