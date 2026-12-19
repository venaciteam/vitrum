// Un onglet : un fichier, sa vue de lecture et son éditeur.
import type { EditorView } from '@codemirror/view';
import { api, errorMessage, modKey, type FileData } from './api';
import { bookmarkExcerpt, editBookmark, findBookmarks, placeBookmark, removeBookmark, type Bookmark, type BookmarkKind } from './bookmarks';
import { BookmarkList, ReaderBookmarkIcons } from './bookmarkview';
import {
  applyDiskText,
  applyFolds,
  createEditor,
  foldAll as editorFoldAll,
  foldedLines,
  openSearch,
  refreshLivePreview,
  refreshSpellcheck,
  resetEditor,
  editorLineAtY,
  editorLineTop,
  revealLine as editorRevealLine,
  scrollEditorLineTo,
  scrollToLine as editorScrollToLine,
  setReadonly,
  visibleCursorLine,
} from './editor';
import { FindBar } from './find';
import { ReaderFolds, loadFolds, saveFolds } from './folds';
import { keysForLines, linesForKeys } from './foldkeys';
import { setIcon } from './icons';
import { headingsOf } from './outline';
import { basename, dirname, stem } from './paths';
import { elementForLine, enhance, findHeading, lineAtY, scrollToElement, yForLine } from './reader';
import { settings, type Mode } from './settings';
import { el, Menu, notice, openModal } from './ui';

export interface TabHost {
  onTabChanged(tab: Tab): void;
  openLink(tab: Tab, link: { path?: string; href: string }, newTab: boolean): void;
  openExternal(url: string): void;
  showViewMenu(tab: Tab, anchor: HTMLElement): void;
  revealFolder(dir: string): void;
  closeTab(tab: Tab): void;
  buildEmptyState(container: HTMLElement): void;
}

let nextId = 1;

/**
 * Ce qui est affiché à une hauteur donnée de la vue : la ligne du source
 * (fractionnaire) et sa distance au haut de la zone de défilement. Sert à
 * garder le même texte sous les yeux en changeant de mode ou de zoom.
 */
export interface ScrollAnchor {
  line: number;
  offset: number;
  /** Vue tout en haut : y rester. */
  atTop: boolean;
}

const AUTOSAVE_DELAY = 1000;

function countWords(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

function stripFrontMatter(text: string): string {
  const m = /^---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
}

export class Tab {
  readonly id = nextId++;
  file: FileData | null = null;
  mode: Mode = settings.defaultMode;
  dirty = false;
  missing = false;
  stats = { words: 0, chars: 0 };

  readonly dom: HTMLElement;
  readonly tabEl: HTMLElement;
  private tabTitle: HTMLElement;
  private breadcrumb: HTMLElement;
  private titleEl: HTMLElement;
  private modeBtn: HTMLButtonElement;
  private banner: HTMLElement;
  private readerScroll: HTMLElement;
  private readerSizer: HTMLElement;
  private sourceSizer: HTMLElement;
  private readerTitle: HTMLElement;
  private rendered: HTMLElement;
  private sourceScroll: HTMLElement;
  private sourceTitle: HTMLElement;
  private cmHost: HTMLElement;
  private emptyEl: HTMLElement;
  private findBar: FindBar;

  private editor: EditorView | null = null;
  /** Texte courant quand l'éditeur n'existe pas encore. */
  private text = '';
  private savedText = '';
  private renderedText: string | null = null;
  private renderSeq = 0;
  private saveTimer = 0;
  private statsTimer = 0;
  private saving: Promise<boolean> = Promise.resolve(true);
  private pendingDisk: FileData | null = null;
  /** Titres et éléments de liste repliés (clés de folds.ts), partagés par les deux modes. */
  private foldKeys: string[] = [];
  private readerFolds: ReaderFolds | null = null;
  private contentEl: HTMLElement;
  /** Marque-pages de la note (voir bookmarks.ts), relus à chaque modification. */
  private bookmarks: Bookmark[] = [];
  private readerMarks: ReaderBookmarkIcons;
  private bookmarkList: BookmarkList;
  private glide: { stop: () => void } | null = null;
  /** Ouverture : défilement jusqu'au marque-page dès que la note est affichée et visible. */
  private glidePending = false;
  private viewReady = false;

  constructor(private host: TabHost) {
    // En-tête de l'onglet dans la barre.
    this.tabEl = el('div', 'workspace-tab-header');
    this.tabEl.setAttribute('role', 'tab');
    const inner = el('div', 'workspace-tab-header-inner');
    this.tabTitle = el('div', 'workspace-tab-header-inner-title');
    const status = el('div', 'workspace-tab-header-status');
    const close = el('div', 'workspace-tab-header-inner-close-button');
    close.setAttribute('aria-label', 'Fermer');
    setIcon(close, 'x', 14);
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      host.closeTab(this);
    });
    inner.append(this.tabTitle, status, close);
    this.tabEl.append(inner);

    // Vue.
    this.dom = el('div', 'workspace-leaf');
    const header = el('div', 'view-header');
    const titleBox = el('div', 'view-header-title-container');
    this.breadcrumb = el('span', 'view-header-breadcrumb');
    this.breadcrumb.addEventListener('click', () => this.file && host.revealFolder(this.file.dir));
    this.titleEl = el('span', 'view-header-title');
    titleBox.append(this.breadcrumb, el('span', 'view-header-breadcrumb-separator', '/'), this.titleEl);
    const actions = el('div', 'view-actions');
    this.modeBtn = el('button', 'clickable-icon view-action');
    this.modeBtn.addEventListener('click', () => void this.toggleMode());
    const more = el('button', 'clickable-icon view-action');
    more.setAttribute('aria-label', "Plus d'options");
    setIcon(more, 'ellipsis');
    more.addEventListener('click', () => host.showViewMenu(this, more));
    actions.append(this.modeBtn, more);
    header.append(titleBox, actions);

    this.banner = el('div', 'view-banner is-hidden');
    const content = (this.contentEl = el('div', 'view-content'));

    this.readerScroll = el('div', 'markdown-reading-view');
    const readerSizer = (this.readerSizer = el('div', 'markdown-preview-sizer'));
    this.readerTitle = el('div', 'inline-title');
    this.rendered = el('div', 'markdown-rendered');
    readerSizer.append(this.readerTitle, this.rendered);
    this.readerScroll.append(readerSizer);
    this.rendered.addEventListener('click', (e) => this.onReaderClick(e));
    this.rendered.addEventListener('auxclick', (e) => e.button === 1 && this.onReaderClick(e));
    this.rendered.addEventListener('contextmenu', (e) => this.onReaderContextMenu(e));
    this.readerMarks = new ReaderBookmarkIcons(readerSizer, this.rendered, (line, anchor) => this.bookmarkMenu(line, anchor));
    this.bookmarkList = new BookmarkList({
      go: (b) => this.goToBookmark(b),
      edit: (b) => this.editBookmarkNote(b),
      remove: (b) => this.removeBookmarkAt(b),
    });

    this.sourceScroll = el('div', 'markdown-source-view');
    const sourceSizer = (this.sourceSizer = el('div', 'markdown-source-sizer'));
    this.sourceTitle = el('div', 'inline-title');
    this.cmHost = el('div', 'cm-host');
    sourceSizer.append(this.sourceTitle, this.cmHost);
    this.sourceScroll.append(sourceSizer);
    this.sourceScroll.addEventListener('mousedown', (e) => {
      // Clic sous le texte : place le curseur à la fin, comme Obsidian.
      if (e.target === this.sourceScroll || e.target === sourceSizer) {
        e.preventDefault();
        this.editor?.focus();
        const end = this.editor?.state.doc.length ?? 0;
        this.editor?.dispatch({ selection: { anchor: end } });
      }
    });

    this.emptyEl = el('div', 'empty-state');
    this.findBar = new FindBar(
      () => this.rendered,
      () => this.readerScroll,
      (node) => this.readerFolds?.reveal(node),
    );
    content.append(this.findBar.dom, this.readerScroll, this.sourceScroll, this.emptyEl, this.bookmarkList.dom);
    this.dom.append(header, this.banner, content);
    const fit = new ResizeObserver(() => this.fitZoom());
    fit.observe(readerSizer);
    fit.observe(sourceSizer);
    fit.observe(content);
    this.showPane('empty');
    this.updateHeader();
  }

  get title(): string {
    return this.file ? stem(this.file.name) : 'Nouvel onglet';
  }

  get path(): string | null {
    return this.file?.path ?? null;
  }

  currentText(): string {
    return this.editor ? this.editor.state.doc.toString() : this.text;
  }

  headings() {
    return headingsOf(this.currentText());
  }

  // --- Chargement ---

  /** `toBookmark` : défiler jusqu'au marque-page principal (pas pour un lien vers un titre). */
  async open(path: string, mode?: Mode, toBookmark = true): Promise<boolean> {
    let data: FileData;
    try {
      data = await api.readFile(path);
    } catch (e) {
      notice(errorMessage(e), 7000);
      return false;
    }
    await this.flush();
    const previous = this.file?.path;
    if (previous && previous !== data.path) void api.forgetFile(previous).catch(() => {});
    this.load(data, mode ?? settings.defaultMode, toBookmark);
    return true;
  }

  private load(data: FileData, mode: Mode, toBookmark: boolean): void {
    this.file = data;
    this.text = data.content;
    this.savedText = data.content;
    this.renderedText = null;
    this.missing = false;
    this.pendingDisk = null;
    this.foldKeys = loadFolds(data.path);
    this.readerFolds = null;
    this.setDirty(false);
    if (this.editor) resetEditor(this.editor, data.content, data.readonly);
    this.findBar.close();
    this.updateStats();
    if (data.lossy) {
      this.showBanner("Ce fichier n'est pas encodé en UTF-8 : il est affiché en lecture seule.");
    } else if (data.readonly) {
      this.showBanner('Fichier en lecture seule.');
    } else {
      this.hideBanner();
    }
    this.mode = mode;
    this.readerScroll.scrollTop = 0;
    this.sourceScroll.scrollTop = 0;
    this.glide?.stop();
    this.refreshBookmarks();
    this.glidePending = toBookmark && this.bookmarks.some((b) => b.kind === 'main');
    this.viewReady = false;
    void this.showMode(null).then(() => {
      this.viewReady = true;
      this.maybeGlide();
    });
  }

  setEmpty(): void {
    if (this.file) void api.forgetFile(this.file.path).catch(() => {});
    this.file = null;
    this.text = this.savedText = '';
    this.renderedText = null;
    this.foldKeys = [];
    this.readerFolds = null;
    this.glide?.stop();
    this.glidePending = false;
    this.refreshBookmarks();
    this.readerMarks.update([]);
    this.setDirty(false);
    this.hideBanner();
    this.emptyEl.replaceChildren();
    this.host.buildEmptyState(this.emptyEl);
    this.showPane('empty');
    this.updateHeader();
    this.host.onTabChanged(this);
  }

  /** Reconstruit la page d'accueil (fichiers récents à jour). */
  refreshEmptyState(): void {
    if (this.file) return;
    this.emptyEl.replaceChildren();
    this.host.buildEmptyState(this.emptyEl);
  }

  // --- Modes ---

  async toggleMode(): Promise<void> {
    if (!this.file) return;
    await this.setMode(this.mode === 'preview' ? 'source' : 'preview');
  }

  async setMode(mode: Mode): Promise<void> {
    if (!this.file || mode === this.mode) return;
    const anchor = this.captureAnchor();
    if (this.mode === 'source') this.syncFoldsFromEditor();
    this.mode = mode;
    if (mode === 'preview') void this.save();
    await this.showMode(anchor);
    if (mode === 'source') this.editor?.focus();
  }

  private async showMode(anchor: ScrollAnchor | null): Promise<void> {
    if (this.mode === 'source') {
      this.findBar.close();
      const editor = this.ensureEditor();
      applyFolds(editor, linesForKeys(this.currentText(), this.foldKeys));
      this.showPane('source');
    } else {
      if (this.renderedText !== this.currentText()) await this.render();
      else this.readerFolds?.setLines(linesForKeys(this.currentText(), this.foldKeys), false);
      this.showPane('preview');
    }
    this.fitZoom();
    if (anchor) this.restoreAnchor(anchor, true);
    this.updateHeader();
    this.host.onTabChanged(this);
  }

  /**
   * Zoom sous 100 % : la note agrandie « comme une image » garde sa hauteur de mise en page, ce
   * qui laisserait du vide à faire défiler sous le texte. Une marge négative le retire.
   */
  fitZoom(): void {
    const z = settings.zoom;
    for (const sizer of [this.readerSizer, this.sourceSizer]) {
      sizer.style.marginBottom = z < 1 ? `${-(1 - z) * sizer.offsetHeight}px` : '';
    }
    this.layoutBookmarkList();
  }

  // --- Position de lecture ---

  private get scroller(): HTMLElement {
    return this.mode === 'source' ? this.sourceScroll : this.readerScroll;
  }

  /** Texte affiché à la hauteur `y` de la fenêtre (par défaut : en haut de la vue). */
  captureAnchor(y?: number): ScrollAnchor | null {
    if (!this.file) return null;
    const scroller = this.scroller;
    const top = scroller.getBoundingClientRect().top;
    const at = y ?? top;
    const atTop = scroller.scrollTop < 1 && y === undefined;
    if (this.mode === 'source') {
      if (!this.editor) return null;
      return { line: editorLineAtY(this.editor, at), offset: at - top, atTop };
    }
    const hit = lineAtY(this.rendered, at);
    return { line: hit.line, offset: hit.y - top, atTop };
  }

  /** Remet le texte de `anchor` à la même hauteur, dans le mode courant. */
  restoreAnchor(anchor: ScrollAnchor, justShown = false): void {
    this.stopSettling?.();
    if (this.mode === 'source') {
      const editor = this.editor;
      if (!editor) return;
      editor.requestMeasure();
      const apply = () => {
        if (anchor.atTop) this.sourceScroll.scrollTop = 0;
        else scrollEditorLineTo(editor, this.sourceScroll, anchor.line, anchor.offset);
      };
      // Éditeur qui vient d'être affiché : il se mesure d'abord.
      if (justShown) requestAnimationFrame(apply);
      else apply();
      return;
    }
    const apply = () => {
      if (anchor.atTop) {
        this.readerScroll.scrollTop = 0;
        return;
      }
      const y = yForLine(this.rendered, anchor.line);
      if (y === null) return;
      const top = this.readerScroll.getBoundingClientRect().top;
      this.readerScroll.scrollTop += y - (top + anchor.offset);
    };
    apply();
    this.settle(apply);
  }

  private stopSettling: (() => void) | null = null;

  /**
   * Images et diagrammes peuvent finir de s'afficher juste après : on recale
   * pendant un court instant, sauf dès que la vue défile pour une autre raison
   * (molette, barre de défilement, sommaire…).
   */
  private settle(apply: () => void): void {
    const scroller = this.readerScroll;
    let expected = scroller.scrollTop;
    const reapply = () => {
      apply();
      expected = scroller.scrollTop;
    };
    const onScroll = () => {
      if (Math.abs(scroller.scrollTop - expected) > 2) stop();
    };
    const observer = new ResizeObserver(() => {
      if (!scroller.classList.contains('is-hidden')) reapply();
    });
    observer.observe(this.rendered);
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
      if (this.stopSettling === stop) this.stopSettling = null;
    };
    const timer = window.setTimeout(stop, 1500);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    this.stopSettling = stop;
  }

  private showPane(pane: 'preview' | 'source' | 'empty'): void {
    this.readerScroll.classList.toggle('is-hidden', pane !== 'preview');
    this.sourceScroll.classList.toggle('is-hidden', pane !== 'source');
    this.emptyEl.classList.toggle('is-hidden', pane !== 'empty');
    this.dom.classList.toggle('is-empty', pane === 'empty');
  }

  private ensureEditor(): EditorView {
    if (!this.editor) {
      this.editor = createEditor(this.cmHost, this.text, {
        readonly: !!this.file?.readonly,
        onChange: () => this.onEdit(),
        onSave: () => void this.save(true),
        onFolds: (lines) => this.storeFolds(lines),
        onOpenLink: (href) => this.openHref(href, { newTab: false }),
        onBookmark: (line, anchor) => this.bookmarkMenu(line, anchor),
      });
    }
    return this.editor;
  }

  // --- Rendu ---

  private async render(): Promise<void> {
    const text = this.currentText();
    const seq = ++this.renderSeq;
    let html: string;
    try {
      html = await api.render(this.file?.path ?? null, text, settings.strictLineBreaks);
    } catch (e) {
      const p = el('p', 'render-error', `Rendu impossible : ${errorMessage(e)}`);
      html = p.outerHTML;
    }
    if (seq !== this.renderSeq) return;
    this.rendered.innerHTML = html;
    this.renderedText = text;
    await enhance(this.rendered, { toggleTask: (line) => this.toggleTask(line) });
    if (seq !== this.renderSeq) return;
    const folds = new ReaderFolds(this.rendered, linesForKeys(text, this.foldKeys), () => this.storeFolds(folds.lines()));
    this.readerFolds = folds;
    this.readerMarks.update(findBookmarks(text));
    this.findBar.refresh();
  }

  // --- Replis ---

  /** Retient les lignes repliées (d'un mode ou de l'autre) pour ce fichier. */
  private storeFolds(lines: number[]): void {
    const keys = keysForLines(this.currentText(), lines);
    if (keys.length === this.foldKeys.length && keys.every((k, i) => k === this.foldKeys[i])) return;
    this.foldKeys = keys;
    if (this.file) saveFolds(this.file.path, keys);
  }

  /** Les replis de l'éditeur suivent le texte modifié : on relit leurs lignes avant d'en sortir. */
  private syncFoldsFromEditor(): void {
    if (this.editor) this.storeFolds(foldedLines(this.editor.state));
  }

  foldAll(collapse: boolean): void {
    if (!this.file) return;
    if (this.mode === 'source' && this.editor) editorFoldAll(this.editor, collapse);
    else this.readerFolds?.setLines(collapse ? this.readerFolds.allLines() : []);
  }

  /** Nouveau rendu en gardant la position (tâche cochée, fichier modifié ailleurs…). */
  async rerender(): Promise<void> {
    if (!this.file) return;
    if (this.mode !== 'preview') {
      this.renderedText = null;
      return;
    }
    const top = this.readerScroll.scrollTop;
    await this.render();
    this.fitZoom();
    this.readerScroll.scrollTop = top;
  }

  // --- Édition et enregistrement ---

  private onEdit(): void {
    this.setDirty(true);
    if (settings.autosave && !this.missing) {
      clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(() => void this.save(), AUTOSAVE_DELAY);
    }
    clearTimeout(this.statsTimer);
    this.statsTimer = window.setTimeout(() => {
      this.updateStats();
      this.refreshBookmarks();
      this.host.onTabChanged(this);
    }, 400);
  }

  private setText(next: string): void {
    if (this.editor) {
      const doc = this.editor.state.doc;
      // Modification d'utilisateur (annulable), qui déclenche onEdit().
      let start = 0;
      const old = doc.toString();
      while (start < old.length && old[start] === next[start]) start++;
      let endOld = old.length;
      let endNew = next.length;
      while (endOld > start && endNew > start && old[endOld - 1] === next[endNew - 1]) {
        endOld--;
        endNew--;
      }
      this.editor.dispatch({ changes: { from: start, to: endOld, insert: next.slice(start, endNew) } });
    } else {
      this.text = next;
      this.onEdit();
    }
  }

  save(explicit = false): Promise<boolean> {
    this.saving = this.saving.then(() => this.doSave(explicit));
    return this.saving;
  }

  private async doSave(explicit: boolean): Promise<boolean> {
    clearTimeout(this.saveTimer);
    const file = this.file;
    if (!file || file.readonly) return true;
    if (this.missing && !explicit) return false;
    if (this.pendingDisk && !explicit) return false;
    const text = this.currentText();
    if (text === this.savedText && !this.missing) {
      this.setDirty(false);
      return true;
    }
    try {
      file.mtime = await api.writeFile(file.path, text, file.crlf, file.bom);
      this.savedText = text;
      if (this.missing || this.pendingDisk) {
        this.missing = false;
        this.pendingDisk = null;
        this.hideBanner();
      }
      this.setDirty(this.currentText() !== this.savedText);
      return true;
    } catch (e) {
      notice(`Enregistrement impossible : ${errorMessage(e)}`, 8000);
      return false;
    }
  }

  /** Enregistre ce qui attend encore (avant de fermer, de changer de fichier…). */
  async flush(): Promise<boolean> {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return this.saving;
    if (!settings.autosave) return true;
    return this.save();
  }

  private setDirty(dirty: boolean): void {
    if (dirty === this.dirty && dirty) return;
    this.dirty = dirty;
    this.tabEl.classList.toggle('is-dirty', dirty);
    this.host.onTabChanged(this);
  }

  hasUnsavedChanges(): boolean {
    return !!this.file && this.currentText() !== this.savedText;
  }

  // --- Changements sur le disque ---

  applyExternal(data: FileData): void {
    if (!this.file) return;
    this.missing = false;
    if (this.hasUnsavedChanges() && this.currentText() !== data.content) {
      this.pendingDisk = data;
      this.showBanner('Ce fichier a été modifié par une autre application.', [
        ['Recharger', () => this.reloadFromDisk()],
        ['Garder ma version', () => void this.save(true)],
      ]);
      return;
    }
    const readonlyChanged = data.readonly !== this.file.readonly;
    this.file = data;
    this.text = data.content;
    this.savedText = data.content;
    this.pendingDisk = null;
    if (this.editor) {
      applyDiskText(this.editor, data.content);
      if (readonlyChanged) setReadonly(this.editor, data.readonly);
    }
    if (!data.readonly) this.hideBanner();
    this.setDirty(false);
    this.updateStats();
    this.refreshBookmarks();
    void this.rerender();
    this.host.onTabChanged(this);
  }

  private reloadFromDisk(): void {
    const data = this.pendingDisk;
    if (!data || !this.file) return;
    this.pendingDisk = null;
    this.savedText = this.currentText();
    this.applyExternal(data);
    this.hideBanner();
  }

  markMissing(): void {
    if (!this.file || this.missing) return;
    this.missing = true;
    this.showBanner('Ce fichier a été supprimé, renommé ou déplacé.', [
      ['Le recréer ici', () => void this.save(true)],
      ["Fermer l'onglet", () => this.host.closeTab(this)],
    ]);
  }

  private showBanner(message: string, actions: [string, () => void][] = []): void {
    this.banner.replaceChildren(el('span', 'view-banner-text', message));
    for (const [label, fn] of actions) {
      const b = el('button', 'mod-banner-action', label);
      b.addEventListener('click', fn);
      this.banner.append(b);
    }
    this.banner.classList.remove('is-hidden');
  }

  private hideBanner(): void {
    this.banner.classList.add('is-hidden');
  }

  // --- Lecture : liens et cases à cocher ---

  private toggleTask(line: number): void {
    if (!this.file || this.file.readonly) {
      notice('Fichier en lecture seule.');
      return;
    }
    const lines = this.currentText().split('\n');
    const current = lines[line - 1];
    if (current === undefined) return;
    const m = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/.exec(current);
    if (!m) return;
    lines[line - 1] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + current.slice(m[0].length);
    this.setText(lines.join('\n'));
    void this.rerender();
  }

  private onReaderClick(e: MouseEvent): void {
    const target = e.target as Element;
    const node = target.closest<HTMLElement>('a, .markdown-embed');
    if (!node) return;
    e.preventDefault();
    if (node.classList.contains('tag')) return;
    const href = node.dataset.href ?? node.getAttribute('href') ?? '';
    this.openHref(href, { path: node.dataset.path, newTab: e.ctrlKey || e.metaKey || e.button === 1 });
  }

  /** Lien cliqué (lecture) ou Ctrl+cliqué (édition) : titre de la note, site, autre note. */
  private openHref(href: string, opts: { path?: string; newTab: boolean }): void {
    if (!href) return;
    if (href.startsWith('#')) {
      this.scrollToAnchor(href);
      return;
    }
    if (/^(https?:|mailto:|tel:)/i.test(href)) {
      this.host.openExternal(href);
      return;
    }
    if (/^[a-z][a-z0-9+.-]+:/i.test(href) && !/^file:/i.test(href)) return;
    this.host.openLink(this, { path: opts.path, href }, opts.newTab);
  }

  scrollToAnchor(anchor: string): void {
    if (this.mode === 'preview') {
      const id = decodeURIComponent(anchor.slice(1));
      const target = this.rendered.querySelector(`[id="${CSS.escape(id)}"]`) ?? findHeading(this.rendered, anchor);
      if (target) scrollToElement(this.readerScroll, target);
    } else {
      const wanted = decodeURIComponent(anchor.replace(/^#\^?/, '')).toLowerCase();
      const h = this.headings().find((x) => x.text.toLowerCase() === wanted);
      if (h) this.scrollToLine(h.line);
    }
  }

  scrollToLine(line: number): void {
    if (this.mode === 'source' && this.editor) {
      editorScrollToLine(this.editor, line, true);
      this.editor.focus();
    } else {
      const target = elementForLine(this.rendered, line);
      if (target) {
        this.readerFolds?.reveal(target);
        scrollToElement(this.readerScroll, target);
      }
    }
  }

  // --- Marque-pages ---

  private refreshBookmarks(): void {
    const text = this.currentText();
    this.bookmarks = this.file ? findBookmarks(text) : [];
    this.bookmarkList.update(this.bookmarks.map((b) => ({ bookmark: b, excerpt: bookmarkExcerpt(text, b.line) })));
  }

  /** La liste n'est ouverte à droite que si elle ne couvre pas le texte. */
  private layoutBookmarkList(): void {
    if (!this.file || !this.contentEl.clientWidth) return;
    const text = (this.mode === 'source' ? this.cmHost : this.rendered).getBoundingClientRect();
    if (!text.width) return;
    // Marge des icônes de marque-page et barre de défilement, puis largeur de la liste.
    const free = this.contentEl.getBoundingClientRect().right - text.right - 44;
    this.bookmarkList.setCompact(free < 240);
  }

  /** Liste ouverte ou réduite (réglage commun à tous les onglets). */
  syncBookmarkList(): void {
    this.bookmarkList.sync();
  }

  /** L'onglet vient d'être affiché. */
  shown(): void {
    this.maybeGlide();
    this.layoutBookmarkList();
  }

  private maybeGlide(): void {
    if (!this.glidePending || !this.viewReady || !this.dom.classList.contains('is-active')) return;
    this.glidePending = false;
    const main = this.bookmarks.find((b) => b.kind === 'main');
    // La note s'affiche d'abord en haut, puis descend jusqu'au marque-page.
    if (main) this.glideTo(main.line, 300);
  }

  /** Ligne affichée à la hauteur `y` de la fenêtre (mode courant). */
  private lineTop(line: number): number | null {
    if (this.mode === 'source') return this.editor ? editorLineTop(this.editor, line) : null;
    return yForLine(this.rendered, line);
  }

  private revealLine(line: number): void {
    if (this.mode === 'source') {
      if (this.editor) editorRevealLine(this.editor, line);
      return;
    }
    const target = elementForLine(this.rendered, line);
    if (target) this.readerFolds?.reveal(target);
  }

  /**
   * Défile en douceur jusqu'à la ligne `line`, placée vers le haut de la vue. S'arrête dès qu'on
   * fait défiler soi-même, clique ou tape.
   */
  private glideTo(line: number, delay = 0): void {
    this.glide?.stop();
    if (!this.file) return;
    this.revealLine(line);
    const scroller = this.scroller;
    const mode = this.mode;
    const offset = () => Math.round(Math.min(120, scroller.clientHeight * 0.2));
    const goal = (): number | null => {
      const y = this.lineTop(line);
      if (y === null) return null;
      const max = scroller.scrollHeight - scroller.clientHeight;
      return Math.max(0, Math.min(max, scroller.scrollTop + y - scroller.getBoundingClientRect().top - offset()));
    };
    let raf = 0;
    let start = 0;
    let from = 0;
    let duration = 0;
    let last = -1;
    const interrupts = ['wheel', 'pointerdown', 'touchstart'] as const;
    const stop = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      for (const ev of interrupts) scroller.removeEventListener(ev, stop);
      window.removeEventListener('keydown', stop, true);
      if (this.glide === handle) this.glide = null;
    };
    const handle = { stop };
    const step = (now: number) => {
      if (this.mode !== mode || !this.file) return stop();
      // Barre de défilement déplacée à la main : on laisse faire.
      if (last >= 0 && Math.abs(scroller.scrollTop - last) > 2) return stop();
      const target = goal();
      if (target === null) return stop();
      if (!start) {
        start = now;
        from = scroller.scrollTop;
        duration = Math.min(900, 250 + Math.abs(target - from) / 6);
      }
      const p = Math.min(1, (now - start) / duration);
      const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      scroller.scrollTop = from + (target - from) * eased;
      last = scroller.scrollTop;
      if (p < 1) {
        raf = requestAnimationFrame(step);
        return;
      }
      stop();
      // Position exacte (images et diagrammes qui finissent de s'afficher compris).
      this.restoreAnchor({ line, offset: offset(), atTop: false });
    };
    for (const ev of interrupts) scroller.addEventListener(ev, stop, { passive: true });
    window.addEventListener('keydown', stop, true);
    this.glide = handle;
    const timer = window.setTimeout(() => (raf = requestAnimationFrame(step)), delay);
  }

  goToBookmark(b: Bookmark): void {
    const fresh = this.resolveBookmark(b) ?? b;
    if (this.mode === 'source' && this.editor) {
      // Le curseur va au marque-page : on peut reprendre l'écriture là.
      this.editor.dispatch({ selection: { anchor: Math.min(fresh.to, this.editor.state.doc.length) } });
      this.editor.focus();
    }
    this.glideTo(fresh.line);
  }

  /** Ligne où l'on en est : celle du curseur s'il est à l'écran, sinon le haut de la vue. */
  private readingLine(): number {
    const r = this.scroller.getBoundingClientRect();
    if (this.mode === 'source' && this.editor) {
      return visibleCursorLine(this.editor, r.top, r.bottom) ?? Math.floor(editorLineAtY(this.editor, r.top + 40));
    }
    return Math.floor(lineAtY(this.rendered, r.top + 40).line);
  }

  private canEditBookmarks(): boolean {
    if (!this.file) {
      notice('Ouvrez une note pour y poser un marque-page.');
      return false;
    }
    if (this.file.readonly) {
      notice('Fichier en lecture seule : les marque-pages ne peuvent pas y être enregistrés.');
      return false;
    }
    return true;
  }

  /** Marque-page principal (déplacé s'il existe) ou repère, à la ligne donnée ou là où l'on en est. */
  placeBookmark(kind: BookmarkKind, line?: number): void {
    if (!this.canEditBookmarks()) return;
    const text = this.currentText();
    const placed = placeBookmark(text, line ?? this.readingLine(), kind);
    if (!placed) {
      notice('Aucun texte où poser un marque-page ici.');
    } else if (placed.text === text) {
      notice(kind === 'main' ? 'Le marque-page est déjà ici.' : 'Il y a déjà un repère sur cette ligne.', 2500);
    } else {
      this.applyBookmarkText(placed.text);
    }
    if (this.mode === 'source') this.editor?.focus();
  }

  private applyBookmarkText(text: string): void {
    this.setText(text);
    this.refreshBookmarks();
    if (this.mode === 'preview') void this.rerender();
  }

  /** Le marque-page `b` dans le texte actuel (la liste peut avoir un temps de retard sur la saisie). */
  private resolveBookmark(b: Bookmark): Bookmark | null {
    const same = findBookmarks(this.currentText()).filter((x) => x.kind === b.kind && x.note === b.note);
    return same.sort((x, y) => Math.abs(x.from - b.from) - Math.abs(y.from - b.from))[0] ?? null;
  }

  private removeBookmarkAt(b: Bookmark): void {
    const fresh = this.resolveBookmark(b);
    if (fresh && this.canEditBookmarks()) this.applyBookmarkText(removeBookmark(this.currentText(), fresh));
  }

  private changeBookmarkKind(b: Bookmark, kind: BookmarkKind): void {
    const fresh = this.resolveBookmark(b);
    if (fresh && this.canEditBookmarks()) this.applyBookmarkText(editBookmark(this.currentText(), fresh, { kind }));
  }

  private editBookmarkNote(b: Bookmark): void {
    if (!this.canEditBookmarks()) return;
    const input = el('input', 'bookmark-note-input');
    input.type = 'text';
    input.value = b.note;
    input.placeholder = 'Pourquoi ce marque-page ? (facultatif)';
    openModal(b.kind === 'main' ? 'Note du marque-page' : 'Note du repère', (content, close) => {
      const save = () => {
        close();
        const fresh = this.resolveBookmark(b);
        if (fresh) this.applyBookmarkText(editBookmark(this.currentText(), fresh, { note: input.value }));
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
        }
      });
      const row = el('div', 'modal-button-container');
      const ok = el('button', 'mod-cta', 'Enregistrer');
      ok.addEventListener('click', save);
      const cancel = el('button', '', 'Annuler');
      cancel.addEventListener('click', close);
      row.append(ok, cancel);
      content.append(input, row);
    });
    // La fenêtre est affichée : la saisie va tout de suite au champ (pas à la note derrière).
    input.focus();
    input.select();
  }

  /** Clic sur l'icône d'un marque-page (marge de la lecture ou de l'édition). */
  private bookmarkMenu(line: number, anchor: HTMLElement): void {
    const here = findBookmarks(this.currentText()).filter((b) => b.line === line);
    if (!here.length) return;
    const m = new Menu();
    for (const b of here) {
      const which = here.length > 1 ? (b.kind === 'main' ? ' du marque-page' : ' du repère') : '';
      m.addItem({ title: `${b.note ? 'Modifier la note' : 'Ajouter une note'}${which}…`, icon: 'pencil', onClick: () => this.editBookmarkNote(b) });
      if (b.kind === 'mark') m.addItem({ title: 'En faire le marque-page principal', icon: 'bookmark', onClick: () => this.changeBookmarkKind(b, 'main') });
      else m.addItem({ title: 'En faire un repère', icon: 'flag', onClick: () => this.changeBookmarkKind(b, 'mark') });
      m.addItem({ title: b.kind === 'main' ? 'Retirer le marque-page' : 'Retirer le repère', icon: 'x', warning: true, onClick: () => this.removeBookmarkAt(b) });
      m.addSeparator();
    }
    m.showBelow(anchor, true);
  }

  /** Clic droit dans la lecture : poser un marque-page sur ce paragraphe. */
  private onReaderContextMenu(e: MouseEvent): void {
    if (!this.file || window.getSelection()?.toString()) return;
    const line = Math.floor(lineAtY(this.rendered, e.clientY).line);
    new Menu()
      .addItem({ title: 'Poser le marque-page ici', icon: 'bookmark', onClick: () => this.placeBookmark('main', line) })
      .addItem({ title: 'Ajouter un repère ici', icon: 'flag', onClick: () => this.placeBookmark('mark', line) })
      .showAtMouse(e);
  }

  find(): void {
    if (!this.file) return;
    if (this.mode === 'preview') this.findBar.open();
    else if (this.editor) openSearch(this.editor);
  }

  closeFind(): boolean {
    if (this.findBar.isOpen) {
      this.findBar.close();
      return true;
    }
    return false;
  }

  /** Réglages modifiés : nouveau rendu, correcteur, etc. */
  refreshSettings(): void {
    if (this.editor) {
      // L'aperçu en direct change la hauteur des lignes : on garde le même texte sous les yeux.
      // (Onglet caché : rien à mesurer, sa position ne bouge pas.)
      const anchor = this.mode === 'source' && this.sourceScroll.clientHeight > 0 ? this.captureAnchor() : null;
      refreshSpellcheck(this.editor);
      refreshLivePreview(this.editor);
      if (anchor) this.restoreAnchor(anchor, true);
    }
    this.renderedText = null;
    void this.rerender();
  }

  focus(): void {
    if (this.mode === 'source') this.editor?.focus();
  }

  // --- Affichage ---

  private updateStats(): void {
    const body = stripFrontMatter(this.currentText());
    this.stats = { words: countWords(body), chars: body.length };
  }

  private updateHeader(): void {
    const title = this.title;
    this.tabTitle.textContent = title;
    this.tabEl.title = this.file?.path ?? title;
    this.titleEl.textContent = title;
    this.breadcrumb.textContent = this.file ? basename(dirname(this.file.path)) : '';
    this.breadcrumb.title = this.file?.dir ?? '';
    this.dom.querySelector('.view-header-breadcrumb-separator')?.classList.toggle('is-hidden', !this.file);
    this.readerTitle.textContent = title;
    this.sourceTitle.textContent = title;
    const toSource = this.mode === 'preview';
    setIcon(this.modeBtn, toSource ? 'pencil' : 'book-open');
    const label = `${toSource ? 'Passer en mode édition' : 'Passer en mode lecture'} (${modKey}E)`;
    this.modeBtn.setAttribute('aria-label', label);
    this.modeBtn.title = label;
    this.modeBtn.classList.toggle('is-hidden', !this.file);
  }

  destroy(): void {
    clearTimeout(this.saveTimer);
    clearTimeout(this.statsTimer);
    this.glide?.stop();
    this.readerMarks.destroy();
    this.bookmarkList.destroy();
    if (this.file) void api.forgetFile(this.file.path).catch(() => {});
    this.editor?.destroy();
    this.dom.remove();
    this.tabEl.remove();
  }
}
