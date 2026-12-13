// Syntaxe d'Obsidian que le Markdown de CodeMirror ne connaît pas : ==surlignage==, [[liens]],
// #tags. Sert aux deux styles d'édition (couleurs) et à l'aperçu en direct (livepreview.ts).
// Sans DOM : testé par tests/mdsyntax.test.mjs.
import { Tag, tags as t } from '@lezer/highlight';
import type { InlineContext, MarkdownConfig } from '@lezer/markdown';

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

export const obsidianSyntax: MarkdownConfig[] = [Highlight, WikiLink, Hashtag];
