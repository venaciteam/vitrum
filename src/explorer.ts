// Explorateur de fichiers (panneau de gauche) : le dossier de la note active,
// ou un dossier choisi, avec ses sous-dossiers dépliables.
import { api, errorMessage, type DirEntry } from './api';
import { setIcon } from './icons';
import { basename, dirname, isInside, join, nameProblem, NOTE_EXT, samePath, stem } from './paths';
import { saveSession, session } from './settings';
import { el, iconButton, Menu } from './ui';

export interface ExplorerHost {
  openFile(path: string, newTab: boolean): void;
  /** Crée une note vide et l'ouvre en édition ; échoue si le nom est déjà pris. */
  createNote(path: string): Promise<void>;
  /** Aucun dossier affiché : choisir l'emplacement dans une fenêtre du système. */
  newFileDialog(): void;
  revealInSystem(path: string): void;
  copyPath(path: string): void;
  onRootChanged(root: string | null): void;
}

export class Explorer {
  readonly dom: HTMLElement;
  root: string | null = null;
  /** Dossier choisi à la main : ne suit plus la note active. */
  pinned = false;
  private titleEl: HTMLElement;
  private tree: HTMLElement;
  private favoritesEl: HTMLElement;
  private expanded = new Set<string>();
  private activePath: string | null = null;
  private refreshSeq = 0;

  constructor(private host: ExplorerHost) {
    this.dom = el('div', 'file-explorer');
    const header = el('div', 'nav-header');
    this.titleEl = el('div', 'nav-folder-title-root');
    const buttons = el('div', 'nav-buttons-container');
    buttons.append(
      iconButton('file-plus', 'Nouvelle note dans ce dossier', () => {
        if (this.root) void this.newNote(this.root);
        else this.host.newFileDialog();
      }),
      iconButton('arrow-up', 'Dossier parent', () => this.goUp()),
      iconButton('refresh-cw', 'Actualiser', () => void this.refresh()),
      iconButton('chevrons-down-up', 'Tout replier', () => {
        this.expanded.clear();
        void this.refresh();
      }),
    );
    header.append(this.titleEl, buttons);
    this.titleEl.addEventListener('contextmenu', (e) => {
      if (!this.root) return;
      const root = this.root;
      this.folderMenu(root).showAtMouse(e);
    });
    this.favoritesEl = el('div', 'nav-favorites');
    this.tree = el('div', 'nav-files-container');
    // Clic droit dans le vide : menu du dossier affiché.
    this.tree.addEventListener('contextmenu', (e) => {
      if (this.root && !(e.target as Element).closest('.tree-item-self, input')) this.folderMenu(this.root).showAtMouse(e);
    });
    this.dom.append(this.favoritesEl, header, this.tree);
    this.renderFavorites();
    this.render();
  }

  // --- Favoris ---

  isFavorite(path: string): boolean {
    return session.favorites.some((f) => samePath(f, path));
  }

  toggleFavorite(path: string): void {
    if (this.isFavorite(path)) session.favorites = session.favorites.filter((f) => !samePath(f, path));
    else session.favorites = [...session.favorites, path];
    saveSession();
    this.renderFavorites();
  }

  private renderFavorites(): void {
    const list = session.favorites;
    this.favoritesEl.replaceChildren();
    this.favoritesEl.classList.toggle('is-hidden', !list.length);
    if (!list.length) return;
    this.favoritesEl.append(el('div', 'nav-section-title', 'Favoris'));
    for (const path of list) {
      const self = el('div', 'tree-item-self is-clickable nav-favorite');
      self.dataset.path = path;
      self.title = path;
      const ic = el('div', 'tree-item-icon');
      setIcon(ic, 'star', 14);
      self.append(ic, el('div', 'tree-item-inner', basename(path) || path));
      if (this.root && samePath(path, this.root)) self.classList.add('is-active');
      self.addEventListener('click', () => {
        if (self.classList.contains('is-missing')) return;
        this.setRoot(path, true);
      });
      self.addEventListener('contextmenu', (e) => this.folderMenu(path).showAtMouse(e));
      this.favoritesEl.append(self);
      // Dossier déplacé ou supprimé : grisé, mais gardé dans la liste.
      void api.listDir(path).catch(() => {
        self.classList.add('is-missing');
        self.title = `${path} : dossier introuvable (déplacé, renommé ou supprimé)`;
      });
    }
  }

  /** Menu d'un dossier (arborescence, titre du panneau ou favori). */
  private folderMenu(path: string): Menu {
    const fav = this.isFavorite(path);
    const m = new Menu();
    m.addItem({ title: 'Nouvelle note', icon: 'file-plus', onClick: () => void this.newNote(path) });
    if (!this.root || !samePath(path, this.root)) {
      m.addItem({ title: 'Afficher ce dossier ici', icon: 'folder-open', onClick: () => this.setRoot(path, true) });
    }
    m.addItem({
      title: fav ? 'Retirer des favoris' : 'Ajouter aux favoris',
      icon: fav ? 'star-off' : 'star',
      onClick: () => this.toggleFavorite(path),
    });
    m.addSeparator();
    m.addItem({ title: "Ouvrir dans l'explorateur système", icon: 'external-link', onClick: () => this.host.revealInSystem(path) });
    m.addItem({ title: 'Copier le chemin', icon: 'copy', onClick: () => this.host.copyPath(path) });
    return m;
  }

  // --- Nouvelle note ---

  /** Champ de saisie du nom, en haut du dossier `dir` dans l'arborescence. */
  async newNote(dir: string): Promise<void> {
    if (!this.root || !isInside(dir, this.root)) this.setRoot(dir, true);
    const root = this.root!;
    for (let d = dir; !samePath(d, root); d = dirname(d)) this.expanded.add(d.toLowerCase());
    await this.refresh();
    if (samePath(dir, root)) {
      this.nameField(this.tree, dir, 8);
      return;
    }
    const self = Array.from(this.tree.querySelectorAll<HTMLElement>('.nav-folder > .tree-item-self')).find((n) =>
      samePath(n.dataset.path ?? '', dir),
    );
    const children = self?.parentElement?.querySelector<HTMLElement>(':scope > .tree-item-children');
    if (!self || !children) return;
    this.nameField(children, dir, parseInt(self.style.paddingInlineStart, 10) + 16);
  }

  private nameField(container: HTMLElement, dir: string, padding: number): void {
    const row = el('div', 'nav-new-note');
    const input = el('input', 'nav-new-note-input');
    input.type = 'text';
    input.placeholder = 'Nom de la note';
    input.spellcheck = false;
    input.setAttribute('aria-label', `Nom de la nouvelle note dans « ${basename(dir) || dir} »`);
    const error = el('div', 'nav-new-note-error is-hidden');
    error.setAttribute('role', 'alert');
    row.style.paddingInlineStart = `${padding}px`;
    row.append(input, error);

    const empty = container.querySelector(':scope > .pane-empty');
    let busy = false;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      row.remove();
      empty?.classList.remove('is-hidden');
    };
    const fail = (message: string | null) => {
      error.textContent = message ?? '';
      error.classList.toggle('is-hidden', !message);
      input.classList.toggle('is-invalid', !!message);
    };
    const submit = async () => {
      const name = input.value.trim();
      if (!name) return close();
      const problem = nameProblem(name);
      if (problem) return fail(problem);
      busy = true;
      try {
        await this.host.createNote(join(dir, NOTE_EXT.test(name) ? name : `${name}.md`));
      } catch (e) {
        busy = false;
        fail(errorMessage(e));
        input.focus();
        return;
      }
      close();
      await this.refresh();
    };
    input.addEventListener('input', () => fail(null));
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!busy) void submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    });
    // Clic ailleurs : abandon, sauf si c'est la fenêtre entière qui perd le focus.
    input.addEventListener('blur', () => {
      if (!busy && document.hasFocus()) close();
    });

    empty?.classList.add('is-hidden');
    container.prepend(row);
    row.scrollIntoView({ block: 'nearest' });
    input.focus();
  }

  /** La note active a changé : suit son dossier si nécessaire. */
  follow(path: string | null): void {
    this.activePath = path;
    if (path && !this.pinned && (!this.root || !isInside(path, this.root))) {
      this.setRoot(dirname(path), false);
    } else {
      this.markActive();
    }
  }

  setRoot(root: string | null, pinned: boolean): void {
    this.root = root;
    this.pinned = pinned;
    this.expanded.clear();
    // Déplie le chemin jusqu'à la note active.
    if (root && this.activePath && isInside(this.activePath, root)) {
      let dir = dirname(this.activePath);
      while (isInside(dir, root) && !samePath(dir, root)) {
        this.expanded.add(dir.toLowerCase());
        dir = dirname(dir);
      }
    }
    this.host.onRootChanged(root);
    void this.refresh();
  }

  private goUp(): void {
    if (!this.root) return;
    const parent = dirname(this.root);
    if (!samePath(parent, this.root)) this.setRoot(parent, true);
  }

  async refresh(): Promise<void> {
    const seq = ++this.refreshSeq;
    this.render();
    if (!this.root) return;
    // Rempli à part : deux actualisations rapprochées ne doublent pas la liste.
    const list = el('div');
    await this.fill(list, this.root, 0);
    if (seq !== this.refreshSeq) return;
    this.tree.replaceChildren(...Array.from(list.childNodes));
    this.markActive();
  }

  private render(): void {
    this.favoritesEl.querySelectorAll<HTMLElement>('.nav-favorite').forEach((node) =>
      node.classList.toggle('is-active', !!this.root && samePath(node.dataset.path ?? '', this.root)),
    );
    this.titleEl.textContent = this.root ? basename(this.root) : 'Fichiers';
    this.titleEl.title = this.root ?? '';
    this.tree.replaceChildren();
    if (!this.root) this.tree.append(el('div', 'pane-empty', 'Ouvrez un fichier ou un dossier.'));
  }

  private async fill(container: HTMLElement, dir: string, depth: number): Promise<void> {
    let entries: DirEntry[];
    try {
      entries = await api.listDir(dir);
    } catch (e) {
      container.append(el('div', 'pane-empty', errorMessage(e)));
      return;
    }
    if (!entries.length && depth === 0) {
      container.append(el('div', 'pane-empty', 'Aucune note dans ce dossier.'));
    }
    // Sous-dossiers dépliés : remplis avant de rendre la main.
    const pending: Promise<void>[] = [];
    for (const entry of entries) container.append(this.item(entry, depth, pending));
    await Promise.all(pending);
  }

  private item(entry: DirEntry, depth: number, pending: Promise<void>[]): HTMLElement {
    const wrap = el('div', entry.isDir ? 'tree-item nav-folder' : 'tree-item nav-file');
    const self = el('div', 'tree-item-self is-clickable');
    self.style.paddingInlineStart = `${8 + depth * 16}px`;
    self.dataset.path = entry.path;
    self.title = entry.path;
    if (entry.isDir) {
      const chevron = el('div', 'tree-item-icon collapse-icon');
      setIcon(chevron, 'chevron-right', 14);
      self.append(chevron, el('div', 'tree-item-inner', entry.name));
      const children = el('div', 'tree-item-children');
      const key = entry.path.toLowerCase();
      const toggle = async () => {
        const open = !wrap.classList.contains('is-open');
        wrap.classList.toggle('is-open', open);
        if (open) {
          this.expanded.add(key);
          children.replaceChildren();
          await this.fill(children, entry.path, depth + 1);
          this.markActive();
        } else {
          this.expanded.delete(key);
          children.replaceChildren();
        }
      };
      self.addEventListener('click', () => void toggle());
      self.addEventListener('contextmenu', (e) => this.folderMenu(entry.path).showAtMouse(e));
      wrap.append(self, children);
      if (this.expanded.has(key)) pending.push(toggle());
    } else {
      self.append(el('div', 'tree-item-inner', stem(entry.name)));
      const ext = /\.([^.]+)$/.exec(entry.name)?.[1]?.toLowerCase();
      if (ext && ext !== 'md') self.append(el('div', 'nav-file-tag', ext));
      self.addEventListener('click', (e) => this.host.openFile(entry.path, e.ctrlKey || e.metaKey));
      self.addEventListener('auxclick', (e) => e.button === 1 && this.host.openFile(entry.path, true));
      self.addEventListener('contextmenu', (e) =>
        new Menu()
          .addItem({ title: 'Ouvrir dans un nouvel onglet', icon: 'file-plus', onClick: () => this.host.openFile(entry.path, true) })
          .addItem({ title: "Afficher dans l'explorateur système", icon: 'external-link', onClick: () => this.host.revealInSystem(entry.path) })
          .addItem({ title: 'Copier le chemin', icon: 'copy', onClick: () => this.host.copyPath(entry.path) })
          .showAtMouse(e),
      );
      wrap.append(self);
    }
    return wrap;
  }

  private markActive(): void {
    this.tree.querySelectorAll('.nav-file > .tree-item-self').forEach((node) => {
      const p = (node as HTMLElement).dataset.path ?? '';
      node.classList.toggle('is-active', !!this.activePath && samePath(p, this.activePath));
    });
  }
}
