import { Lexer, Parser, Renderer, type Token, type Tokens } from 'marked';

export interface Part {
  // What the fragment of an address names.
  id: string;
  // The text of its heading of the second level, or null for what stands before the first one.
  title: string | null;
  // What follows the heading. It still has to go through the sanitizer of Angular.
  html: string;
}

const FIRST_LEVEL = 2;
const LAST_LEVEL = 6;

const LETTERS = new Map(
  [...'абвгдежзийклмнопрстуфхцчшщъьюя'].map((letter, index) => [
    letter,
    'a b v g d e zh z i y k l m n o p r s t u f h ts ch sh sht a y yu ya'.split(' ')[index],
  ]),
);

// The text as its parts, in their order. The links to a part of the note stand on `baseAddress`, the
// address of the page without a fragment, because `#part` alone would lead to the start of the site.
export function partsOf(text: string, baseAddress: string): Part[] {
  const tokens = new Lexer().lex(text);
  const depths = tokens.filter(isHeading).map(({ depth }) => depth);
  const shift = depths.length === 0 ? 0 : FIRST_LEVEL - Math.min(...depths);
  const renderer = new NoteRenderer(baseAddress, shift);
  const parser = new Parser({ renderer });

  const parts: { title: string | null; tokens: Token[] }[] = [{ title: null, tokens: [] }];
  for (const token of tokens) {
    if (isHeading(token) && token.depth + shift === FIRST_LEVEL) {
      const title = textOf(parser.parseInline(token.tokens)).replace(/\s+/g, ' ').trim();
      parts.push({ title, tokens: [] });
    } else {
      parts.at(-1)?.tokens.push(token);
    }
  }
  return parts
    .map(({ title, tokens }, place) => ({
      id: title === null ? 'intro' : `${slugOf(title)}-${place}`,
      title,
      html: parser.parse(tokens),
    }))
    .filter(({ title, html }, _, all) => title !== null || html !== '' || all.length === 1);
}

// The HTML of a part with its headings one level lower, and none above the level `highest`, for a page
// on which the text stands below headings of its own. `partsOf` writes no other `<` than those of its
// tags, so a text cannot be taken for a heading.
export function lowered(html: string, highest: number): string {
  return html.replace(/(<\/?h)([2-6])>/g, (_, tag: string, level: string) => {
    const below = Math.min(Math.max(Number(level) + 1, highest), LAST_LEVEL);
    return `${tag}${below}>`;
  });
}

class NoteRenderer extends Renderer {
  constructor(
    private readonly baseAddress: string,
    private readonly shift: number,
  ) {
    super();
  }

  override heading({ tokens, depth }: Tokens.Heading): string {
    // One inside a list or a quotation may be higher than all those that the shift was made for.
    const level = Math.min(Math.max(depth + this.shift, FIRST_LEVEL), LAST_LEVEL);
    return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
  }

  override html({ text, block }: Tokens.HTML | Tokens.Tag): string {
    return block ? `<p>${escaped(text.trim())}</p>` : escaped(text);
  }

  override text(token: Tokens.Text | Tokens.Escape): string {
    // After a tag such as `<code>` the library takes the text for HTML, but here the tag is text too.
    return super.text({ ...token, escaped: false } as Tokens.Text);
  }

  override link({ href, text, tokens, autolink = false }: Tokens.Link): string {
    const inner = autolink ? escaped(text) : this.parser.parseInline(tokens);
    // Only in a link that is written out do character references stand for their characters. Markdown
    // wants the semicolon, but HTML reads `&param` as `¶m` without one.
    const written = href.replace(/&(?!#\d+;|#x[\da-f]+;|[a-z][a-z\d]*;)/gi, '&amp;');
    const address = this.addressOf(autolink ? href : textOf(written.replaceAll('<', '&lt;')));
    // Nobody can press a link of a picture that is left out.
    return address === null || inner.trim() === ''
      ? inner
      : `<a href="${escaped(address)}">${inner}</a>`;
  }

  override image(): string {
    return '';
  }

  // The sanitizer takes a real checkbox away.
  override checkbox({ checked }: Tokens.Checkbox): string {
    return checked ? '☑ ' : '☐ ';
  }

  override table(token: Tokens.Table): string {
    return `<div class="table" role="region" aria-label="Таблица" tabindex="0">${super.table(token)}</div>`;
  }

  // Null when the link must not lead anywhere.
  private addressOf(href: string): string | null {
    let address: string;
    try {
      // Browsers read `/\` as `//` and leave out a tab, so both are encoded before the check. The
      // brackets of a host such as `[::1]` stay, and so does what the note has encoded itself.
      address = encodeURI(href)
        .replaceAll('%5B', '[')
        .replaceAll('%5D', ']')
        .replaceAll('%25', '%');
    } catch {
      return null;
    }
    if (address.startsWith('#')) {
      return this.baseAddress + decodable(address);
    }
    if (/^\/(?!\/)/.test(address)) {
      return decodable(address);
    }
    return /^https?:\/\//.test(address) ? address : null;
  }
}

// One character as an address has it, in UTF-8, or a percent sign that begins none.
const ENCODED =
  /%[0-7][\da-f]|%[cd][\da-f]%[89ab][\da-f]|%e[\da-f](?:%[89ab][\da-f]){2}|%f[0-7](?:%[89ab][\da-f]){3}|%/gi;

// An address of this site for the router, which goes to the map when it cannot decode one. A percent
// sign that encodes nothing stands for itself.
function decodable(address: string): string {
  return address.replace(ENCODED, (encoded) => {
    try {
      decodeURIComponent(encoded);
      return encoded;
    } catch {
      return encoded.replaceAll('%', '%25');
    }
  });
}

function isHeading(token: Token): token is Tokens.Heading {
  return token.type === 'heading';
}

function slugOf(title: string): string {
  const latin = [...title.toLowerCase()].map((letter) => LETTERS.get(letter) ?? letter).join('');
  return latin.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'part';
}

// What a reader sees of the HTML. The document that is made here shows nothing and loads nothing.
function textOf(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}

function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
