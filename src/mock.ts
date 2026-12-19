// Faux cœur pour prévisualiser l'interface dans un navigateur (développement
// uniquement : absent de l'application compilée).
import sample from '../dev/exemple.md?raw';
import sampleHtml from '../dev/exemple.html?raw';
import type { DefaultAppStatus, DirEntry, FileData } from './api';

const DIR = 'C:\\Notes\\Démo';
const files = new Map<string, string>([[`${DIR}\\Exemple.md`, sample]]);

function data(path: string): FileData {
  const content = files.get(path) ?? '';
  const name = path.split('\\').pop() ?? path;
  return { path, name, dir: DIR, content, crlf: false, bom: false, mtime: Date.now(), readonly: false, lossy: false };
}

export async function mockCall<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const r = (v: unknown) => v as T;
  switch (cmd) {
    case 'startup_files':
      return r([`${DIR}\\Exemple.md`]);
    case 'create_file': {
      const path = String(args.path);
      const taken = [...files.keys(), `${DIR}\\Journal.md`].some((p) => p.toLowerCase() === path.toLowerCase());
      if (taken && args.exclusive) throw `« ${path.split('\\').pop()} » existe déjà dans ce dossier.`;
      if (!taken) files.set(path, '');
      return r(data(path));
    }
    case 'read_file':
      return r(data(String(args.path)));
    case 'write_file':
      files.set(String(args.path), String(args.content));
      return r(Date.now());
    case 'render_markdown': {
      // Marque-pages posés ou retirés dans l'exemple : même rendu (ils sont invisibles en lecture).
      const strip = (s: string) => s.replace(/%%(?:📌|🚩)(?:(?!%%)[^\n])*%%/gu, '');
      const content = String(args.content);
      return r(strip(content) === strip(sample) ? sampleHtml : `<p>${content.slice(0, 2000)}</p>`);
    }
    case 'resolve_link':
      return r(null);
    case 'list_dir': {
      const dir = String(args.path);
      const parent = (p: string) => p.slice(0, p.lastIndexOf('\\'));
      const notes = [...files.keys(), `${DIR}\\Journal.md`].filter((p) => parent(p) === dir).sort();
      return r([
        ...(dir === DIR ? [{ name: 'Archives', path: `${DIR}\\Archives`, isDir: true }] : []),
        ...notes.map((p) => ({ name: p.split('\\').pop() ?? p, path: p, isDir: false })),
      ] satisfies DirEntry[]);
    }
    case 'install_skill': {
      const target = String(args.target);
      const base = target === 'claude' ? 'C:\\Users\\Démo\\.claude\\skills' : target === 'codex' ? 'C:\\Users\\Démo\\.agents\\skills' : target;
      return r(`${base}\\vitrum\\SKILL.md`);
    }
    case 'default_app_status':
      return r({ platform: 'windows', registered: false, isDefault: false } satisfies DefaultAppStatus);
    default:
      return r(null);
  }
}
