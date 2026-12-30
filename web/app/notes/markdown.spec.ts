import { partsOf } from './markdown';

const BASE = '/notes/plan?day=2027-04-02&bed=crate-1';

// The parts of a text as elements, so that a test reads what a browser makes of the HTML.
const read = (text: string) =>
  partsOf(text, BASE).map(({ id, title, html }) => {
    const body = document.createElement('div');
    body.innerHTML = html;
    return { id, title, body };
  });

const bodyOf = (text: string): HTMLElement => {
  const [part, ...others] = read(text);
  if (part === undefined || others.length > 0) {
    throw new Error('the text is not one part');
  }
  return part.body;
};

const levels = (body: HTMLElement): string[] =>
  [...body.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(
    ({ tagName, textContent }) => `${tagName.toLowerCase()} ${textContent}`,
  );

describe('partsOf', () => {
  describe('the parts', () => {
    it('are what stands before the first heading and then one for each heading', () => {
      const parts = read('Начало.\n\n## Месеци\n\nПърво.\n\n## Поливане\n\nВторо.');
      expect(parts.map(({ id, title }) => [id, title])).toEqual([
        ['intro', null],
        ['mesetsi-1', 'Месеци'],
        ['polivane-2', 'Поливане'],
      ]);
      expect(parts.map(({ body }) => body.textContent?.trim())).toEqual([
        'Начало.',
        'Първо.',
        'Второ.',
      ]);
    });

    it('begin with the first heading when nothing stands before it', () => {
      expect(read('\n\n## Месеци').map(({ id }) => id)).toEqual(['mesetsi-1']);
    });

    it('are a single one without a title when the text has no heading', () => {
      const [part, ...others] = read('Само *текст*.');
      expect(others).toEqual([]);
      expect([part?.id, part?.title]).toEqual(['intro', null]);
      expect(part?.body.innerHTML.trim()).toBe('<p>Само <em>текст</em>.</p>');
    });

    it('are a single empty one when the text has nothing to show', () => {
      expect(partsOf(' \n\n', BASE)).toEqual([{ id: 'intro', title: null, html: '' }]);
    });

    it('have ids of Latin letters, for every Bulgarian letter', () => {
      const idOf = (title: string) => read(`## ${title}`)[0]?.id;
      expect(idOf('АБВГДЕЖЗИЙ клмнопрсту')).toBe('abvgdezhziy-klmnoprstu-1');
      expect(idOf('фхцчшщъьюя')).toBe('fhtschshshtayyuya-1');
    });

    it('have ids with one hyphen for everything else, and none at the ends', () => {
      const idOf = (title: string) => read(`## ${title}`)[0]?.id;
      expect(idOf('„Домати“ – 2,5 кг!')).toBe('domati-2-5-kg-1');
      expect(idOf('葡萄')).toBe('part-1');
    });

    it('have different ids when their titles are the same', () => {
      expect(read('## Май\n\n## Май').map(({ id }) => id)).toEqual(['may-1', 'may-2']);
    });

    it('have the plain text of the heading as their title', () => {
      const [part] = read('## **Домати** &amp; `чушки` <b> [тук](https://example.com)');
      expect(part?.title).toBe('Домати & чушки <b> тук');
    });
  });

  describe('the headings', () => {
    it('begin at the second level and keep the differences between them', () => {
      const parts = read('# План\n\n## Май\n\n### Седмица\n\n# Друго');
      expect(parts.map(({ title }) => title)).toEqual(['План', 'Друго']);
      expect(levels(parts[0]!.body)).toEqual(['h3 Май', 'h4 Седмица']);
    });

    it('move up when the text begins with small ones', () => {
      const parts = read('#### Май\n\n##### Седмица');
      expect(parts.map(({ title }) => title)).toEqual(['Май']);
      expect(levels(parts[0]!.body)).toEqual(['h3 Седмица']);
    });

    it('take the smallest level of the whole text, also when a deeper one comes first', () => {
      const [intro, part] = read('### Първо\n\n## Второ');
      expect(intro?.title).toBeNull();
      expect(levels(intro!.body)).toEqual(['h3 Първо']);
      expect(part?.title).toBe('Второ');
    });

    it('end at the sixth level', () => {
      const [part] = read('# Едно\n\n##### Пет\n\n###### Шест');
      expect(levels(part!.body)).toEqual(['h6 Пет', 'h6 Шест']);
    });

    it('inside a quotation end at the sixth level too', () => {
      const [part] = read('# Едно\n\n> ###### Шест');
      expect(levels(part!.body)).toEqual(['h6 Шест']);
    });

    it('inside a quotation begin at the second level when the text has no others', () => {
      expect(levels(bodyOf('> # Едно'))).toEqual(['h2 Едно']);
    });

    it('inside a list or a quotation make no part and do not change the others', () => {
      const [intro, part, ...others] = read('> # В цитат\n\n- ## В списък\n\n### Заглавие');
      expect(others).toEqual([]);
      expect(part?.title).toBe('Заглавие');
      expect(intro?.body.querySelector('blockquote h2')?.textContent).toBe('В цитат');
      expect(intro?.body.querySelector('li h2')?.textContent).toBe('В списък');
    });
  });

  describe('HTML in the text', () => {
    it.each([
      ['a block', '<script>alert(1)</script>'],
      ['a block of several lines', '<div>\n<b>x</b>\n</div>'],
      ['a tag in a sentence', 'Виж <img src=x onerror=alert(1)> тук'],
      ['a tag with character references', 'Виж <b title="&lt;">'],
      ['a comment', '<!-- тайна -->'],
      ['the text of a raw element', 'Виж <code>a <b>& c</b></code>'],
    ])('is shown as text: %s', (_, text) => {
      const body = bodyOf(text);
      expect(body.textContent?.trim()).toBe(text);
      expect([...body.querySelectorAll('*')].map(({ tagName }) => tagName)).toEqual(['P']);
    });

    it('is shown as text in code too', () => {
      expect(bodyOf('`<b>`').querySelector('code')?.textContent).toBe('<b>');
      expect(bodyOf('```\n<b>\n```').querySelector('pre')?.textContent).toBe('<b>\n');
    });
  });

  describe('links', () => {
    const hrefOf = (text: string) => bodyOf(text).querySelector('a')?.getAttribute('href');

    it('lead to other sites and to this one', () => {
      expect(hrefOf('[x](https://example.com/?a=1&b=2)')).toBe('https://example.com/?a=1&b=2');
      expect(hrefOf('[x](https://example.com/?a=1&amp;b=2)')).toBe('https://example.com/?a=1&b=2');
      expect(hrefOf('[x](http://example.com/a%20b)')).toBe('http://example.com/a%20b');
      expect(hrefOf('[x](/?day=2027-04-02)')).toBe('/?day=2027-04-02');
      expect(hrefOf('https://example.com')).toBe('https://example.com');
    });

    // HTML takes the beginning of these names for a character even without a semicolon.
    it.each([
      'https://example.com/?a=1&param=2&copy=3',
      '/?day=2027-04-02&region=x',
      'http://[::1]:8080/',
    ])('keep the address as it is written: %s', (address) => {
      expect(hrefOf(`[x](${address})`)).toBe(address);
      expect(hrefOf(`[x](<${address}>)`)).toBe(address);
    });

    it('to a part stand on the address of the note, with its query', () => {
      expect(hrefOf('[Поливане](#polivane-2)')).toBe(`${BASE}#polivane-2`);
    });

    // The router refuses a whole address when one of its percent signs begins no character.
    it.each([
      ['#100%', '#100%25'],
      ['#100%-2', '#100%25-2'],
      ['#%4', '#%254'],
      ['#%zz', '#%25zz'],
      ['#%D0', '#%25D0'],
      ['#%FF', '#%25FF'],
      ['#%C0%80', '#%25C0%2580'],
      ['#%E0%20', '#%25E0%20'],
      ['#%F4%90%80%80', '#%25F4%2590%2580%2580'],
      ['#%20%FF%D0%BC', '#%20%25FF%D0%BC'],
      ['#%я', '#%25%D1%8F'],
    ])('to a part have a percent sign that encodes nothing encoded: %s', (address, encoded) => {
      expect(hrefOf(`[x](${address})`)).toBe(BASE + encoded);
    });

    it.each(['#a%20b', '#100%25', '#%d0%BC', '#%E2%82%AC', '#%F0%9F%8D%85'])(
      'to a part keep what is encoded already: %s',
      (address) => {
        expect(hrefOf(`[x](${address})`)).toBe(BASE + address);
      },
    );

    it('to a note by its whole address have such a sign encoded too', () => {
      expect(hrefOf('[x](/notes/plan#100%)')).toBe('/notes/plan#100%25');
    });

    it('to other sites keep every percent sign', () => {
      expect(hrefOf('[x](https://example.com/%FF)')).toBe('https://example.com/%FF');
    });

    it('keep an address that looks like HTML as it is', () => {
      const [part] = partsOf('[x](#a)', '/notes?a="><b>&lt;');
      const body = document.createElement('div');
      body.innerHTML = part!.html;
      expect(body.querySelector('a')?.getAttribute('href')).toBe('/notes?a="><b>&lt;#a');
      expect(body.querySelector('b')).toBeNull();
    });

    it.each([
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      '&#106;avascript:alert(1)',
      'data:text/html,x',
      'mailto:somebody@example.com',
      'plan.html',
      '//example.com',
      '/&#47;example.com',
    ])('that begin otherwise are plain text: %s', (address) => {
      const body = bodyOf(`Виж [**тук**](${address}).`);
      expect(body.querySelector('a')).toBeNull();
      expect(body.innerHTML.trim()).toBe('<p>Виж <strong>тук</strong>.</p>');
    });

    it.each(['/\\\\example.com', '/&Tab;/example.com', '/&#92;example.com'])(
      'never leave the site by a path that a browser reads as another host: %s',
      (address) => {
        const link = bodyOf(`[x](${address})`).querySelector('a');
        const { origin } = new URL(link?.getAttribute('href') ?? '/', 'https://garden.example');
        expect(origin).toBe('https://garden.example');
      },
    );

    it('are not made of an address of e-mail', () => {
      const body = bodyOf('Пиши на <somebody@example.com>.');
      expect(body.querySelector('a')).toBeNull();
      expect(body.textContent?.trim()).toBe('Пиши на somebody@example.com.');
    });
  });

  it('puts each table into a frame that the keyboard can scroll', () => {
    const body = bodyOf('| Месец | Сее се |\n| --- | ---: |\n| Май | 12 |');
    const frame = body.querySelector('div.table');
    expect(frame?.getAttribute('role')).toBe('region');
    expect(frame?.getAttribute('aria-label')).toBe('Таблица');
    expect(frame?.getAttribute('tabindex')).toBe('0');
    expect([...frame!.querySelectorAll('th, td')].map((cell) => cell.textContent)).toEqual([
      'Месец',
      'Сее се',
      'Май',
      '12',
    ]);
  });

  it('leaves pictures out, also those inside a link', () => {
    const body = bodyOf('Виж ![леха](https://example.com/a.png) и [![б](/b.png)](/b).');
    expect(body.querySelector('img, a')).toBeNull();
    expect(body.textContent?.trim()).toBe('Виж  и .');
  });

  it('shows what is done in a list of tasks', () => {
    const items = [...bodyOf('- [x] Торене\n- [ ] Поливане').querySelectorAll('li')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['☑ Торене', '☐ Поливане']);
  });
});
