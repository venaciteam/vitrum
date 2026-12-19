// Syntaxe d'Obsidian que le Markdown de CodeMirror ne connaît pas : ==surlignage==, [[liens]],
// #tags. Sert aux deux styles d'édition (couleurs) et à l'aperçu en direct (livepreview.ts).
// Sans DOM : testé par tests/mdsyntax.test.mjs.
import { Tag, tags as t } from '@lezer/highlight';
import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown';

export const highlightTag = Tag.define();
export const hashtagTag = Tag.define();

const punctuation = /[\p{P}\p{S}]/u;
const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };

/** `==surlignage==`, sur le modèle du `~~barré~~` de GFM. */
const Highlight: MarkdownConfig = {
  defineNodes: [
    { name: 'Highlight', style: { 'Highlight/...': highlightTag } },
    { name: 'HighlightMark', style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        const pBefore = punctuation.test(before);
        const pAfter = punctuation.test(after);
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter),
        );
      },
      after: 'Emphasis',
    },
  ],
};

/** `[[note]]`, `[[note|alias]]` et `![[intégration]]`, sur une seule ligne. */
const WikiLink: MarkdownConfig = {
  defineNodes: [
    { name: 'WikiLink', style: t.link },
    { name: 'WikiEmbed', style: t.link },
    { name: 'WikiLinkMark', style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: 'WikiLink',
      parse(cx: InlineContext, next: number, pos: number) {
        const embed = next === 33; /* ! */
        if (embed ? cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91 : next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const open = embed ? 3 : 2;
        const rest = cx.slice(pos + open, cx.end);
        const close = rest.indexOf(']]');
        if (close <= 0 || /[[\n]/.test(rest.slice(0, close))) return -1;
        const end = pos + open + close + 2;
        return cx.addElement(
          cx.elt(embed ? 'WikiEmbed' : 'WikiLink', pos, end, [cx.elt('WikiLinkMark', pos, pos + open), cx.elt('WikiLinkMark', end - 2, end)]),
        );
      },
      before: 'Link',
    },
  ],
};

/** `#tag` (au moins un caractère qui n'est pas un chiffre, comme Obsidian). */
const Hashtag: MarkdownConfig = {
  defineNodes: [{ name: 'Hashtag', style: hashtagTag }],
  parseInline: [
    {
      name: 'Hashtag',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 35 /* # */) return -1;
        // `char` ne vérifie pas le début du texte : avant lui, il rendrait NaN.
        const prev = pos > cx.offset ? cx.char(pos - 1) : -1;
        if (prev !== -1 && !/\s/.test(String.fromCharCode(prev))) return -1;
        const m = /^[\p{L}\p{N}\p{M}_/-]+/u.exec(cx.slice(pos + 1, cx.end));
        if (!m || !/[^\d/_-]/.test(m[0])) return -1;
        return cx.addElement(cx.elt('Hashtag', pos, pos + 1 + m[0].length));
      },
    },
  ],
};

// --- Commentaires `%%…%%` : mêmes règles que le rendu de la lecture (comrak) ---
// En ligne : ouverture et fermeture sur la même ligne. En bloc : une ligne qui commence par `%%`
// sans autre `%` ouvre un commentaire jusqu'au `%%` suivant, sur une ligne plus bas. Ce qui suit
// la fermeture sur cette ligne reste du texte brut (la lecture l'analyse, pas l'éditeur).

/** Ligne qui ouvre un commentaire sur plusieurs lignes. */
function opensCommentBlock(text: string, pos: number): boolean {
  return text.startsWith('%%', pos) && !text.includes('%', pos + 2);
}

const Comments: MarkdownConfig = {
  defineNodes: [
    // `Comment` et `CommentBlock` existent déjà : ce sont les commentaires HTML `<!-- -->`.
    { name: 'OfmComment', style: t.comment },
    { name: 'OfmCommentBlock', style: t.comment, block: true },
    { name: 'OfmCommentMark', style: t.comment },
  ],
  parseBlock: [
    {
      name: 'OfmCommentBlock',
      parse(cx: BlockContext, line: Line) {
        if (!opensCommentBlock(line.text, line.pos)) return false;
        const from = cx.lineStart + line.pos;
        const marks = [cx.elt('OfmCommentMark', from, from + 2)];
        let to = cx.lineStart + line.text.length;
        // `depth` (conteneurs encore ouverts : liste, citation) existe mais n'est pas déclaré ; les
        // blocs de code de Lezer s'en servent de la même façon pour s'arrêter à la fin d'une liste.
        while (cx.nextLine() && (line as Line & { depth: number }).depth >= cx.depth) {
          const close = line.text.indexOf('%%', line.pos);
          to = cx.lineStart + line.text.length;
          if (close >= 0) {
            to = cx.lineStart + close + 2;
            marks.push(cx.elt('OfmCommentMark', to - 2, to));
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt('OfmCommentBlock', from, to, marks));
        return true;
      },
      // Comme dans la lecture, il interrompt un paragraphe.
      endLeaf: (_cx: BlockContext, line: Line) => opensCommentBlock(line.text, line.pos),
      before: 'FencedCode',
    },
  ],
  parseInline: [
    {
      name: 'OfmComment',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 37 /* % */ || cx.char(pos + 1) !== 37) return -1;
        const rest = cx.slice(pos + 2, cx.end);
        const close = rest.indexOf('%%');
        const newline = rest.indexOf('\n');
        if (close < 0 || (newline >= 0 && newline < close)) return -1;
        const end = pos + 2 + close + 2;
        return cx.addElement(cx.elt('OfmComment', pos, end, [cx.elt('OfmCommentMark', pos, pos + 2), cx.elt('OfmCommentMark', end - 2, end)]));
      },
      before: 'Emphasis',
    },
  ],
};

export const obsidianSyntax: MarkdownConfig[] = [Highlight, WikiLink, Hashtag, Comments];

// --- Balises HTML de mise en forme dans le texte (`<mark style="…">`, `<u>`, `<span style="color: …">`…) ---
// L'aperçu en direct les affiche comme la lecture : balises masquées, texte mis en forme.

/** Balises rendues, avec leur mise en forme propre (en plus de leur attribut `style`). */
export const HTML_FORMATS: Record<string, string> = {
  mark: '',
  span: '',
  font: '',
  small: 'font-size: 0.85em',
  u: 'text-decoration: underline',
  ins: 'text-decoration: underline',
  s: 'text-decoration: line-through',
  del: 'text-decoration: line-through',
  strike: 'text-decoration: line-through',
  b: 'font-weight: 700',
  strong: 'font-weight: 700',
  i: 'font-style: italic',
  em: 'font-style: italic',
  sub: 'vertical-align: sub; font-size: 0.8em',
  sup: 'vertical-align: super; font-size: 0.8em',
};

const SAFE_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
  'text-decoration-color',
]);

/** Ne garde du style que les couleurs et la mise en forme du texte (rien qui charge ou déplace). */
export function safeStyle(css: string): string {
  return css
    .split(';')
    .map((decl) => {
      const i = decl.indexOf(':');
      if (i < 0) return '';
      const prop = decl.slice(0, i).trim().toLowerCase();
      const value = decl.slice(i + 1).trim();
      if (!SAFE_PROPERTIES.has(prop) || !value || /url\s*\(|expression|[<>{}\\]/i.test(value)) return '';
      return `${prop}: ${value}`;
    })
    .filter(Boolean)
    .join('; ');
}

export interface HtmlTag {
  name: string;
  closing: boolean;
  /** Style à appliquer au texte (balise ouvrante seulement). */
  style: string;
}

/** Balise de mise en forme reconnue (`<mark style="…">`, `</mark>`), sinon null. */
export function parseHtmlTag(text: string): HtmlTag | null {
  const m = /^<(\/?)([a-zA-Z]+)((?:\s[^>]*)?)>$/.exec(text.trim());
  if (!m) return null;
  const name = m[2].toLowerCase();
  if (!(name in HTML_FORMATS)) return null;
  if (m[1]) return { name, closing: true, style: '' };
  const attrs = m[3];
  const attr = (key: string) => new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  const parts = [HTML_FORMATS[name]];
  const style = attr('style');
  if (style) parts.push(safeStyle(style[1] ?? style[2] ?? style[3] ?? ''));
  if (name === 'font') {
    const color = attr('color');
    if (color) parts.push(safeStyle(`color: ${color[1] ?? color[2] ?? color[3]}`));
  }
  return { name, closing: false, style: parts.filter(Boolean).join('; ') };
}
