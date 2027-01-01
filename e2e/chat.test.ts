import { expect, test, type Page } from '@playwright/test';
import type { ChatQuestion } from '../shared/chat.ts';

const questionOf = (number: number, question: string, answer: string | null): ChatQuestion => ({
  number,
  at: '2027-04-15T09:30:00.000Z',
  question,
  assistant: 'codex',
  state: answer === null ? 'waiting' : 'answered',
  answer,
  newConversation: false,
  changes: [],
  reason: null,
});

// Stands in for the server and its assistant. A question waits until the test answers it.
async function serve(page: Page, questions: ChatQuestion[]): Promise<void> {
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
  await page.route('**/api/chat', async (route) => {
    if (route.request().method() === 'POST') {
      const { question } = route.request().postDataJSON() as { question: string };
      const kept = questionOf(questions.length + 1, question, null);
      questions.push(kept);
      await route.fulfill({ json: kept });
    } else {
      await route.fulfill({ json: { questions, owner: true } });
    }
  });
}

const answer = (questions: ChatQuestion[], text: string): void => {
  questions.push(questionOf(questions.length, questions.pop()!.question, text));
};

const sidewaysOf = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const toTheEnd = (page: Page): Promise<number> =>
  page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight - Math.round(window.scrollY),
  );

const LONG = Array.from({ length: 12 }, (_, line) => `Ред ${line + 1} от отговора.`).join('\n\n');

test('an owner asks with the keyboard and reads the answer, which moves nothing above it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const questions = [1, 2, 3].map((number) => questionOf(number, `Въпрос ${number}`, LONG));
  await serve(page, questions);
  await page.goto('/notes?day=2027-06-28&bed=crate-1');
  await page.getByRole('link', { name: 'Чат' }).press('Enter');
  await expect(page).toHaveURL('/chat?day=2027-06-28&bed=crate-1');

  const field = page.getByRole('textbox', { name: 'Твоят въпрос' });
  await expect(field).toBeInViewport({ ratio: 1 });
  expect(await toTheEnd(page)).toBeLessThanOrEqual(1);

  // After the last link of the navigation, because no question or answer here can be pressed.
  await page.getByRole('link', { name: 'Чат' }).focus();
  await page.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await page.keyboard.type('Какво да посея');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('тази седмица?');
  await page.keyboard.press('Enter');

  const asked = page.getByRole('region', { name: 'Какво да посея тази седмица?' });
  await expect(asked).toContainText('Мисли…');
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await expect(page.getByRole('button', { name: 'Попитай' })).toBeDisabled();
  await expect(asked.getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });

  await page.keyboard.type('А после?');
  const place = await asked.boundingBox();
  answer(questions, `## Сеитба\n\n${LONG}`);
  await expect(asked.getByRole('heading', { level: 3, name: 'Сеитба' })).toBeVisible();
  await expect(page.getByText('Отговорът дойде.')).toHaveCount(1);
  expect((await asked.boundingBox())!.y).toBe(place!.y);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('А после?');
  await expect(page.getByRole('button', { name: 'Попитай' })).toBeEnabled();
});

test('a question that is asked with its button is in view and has the focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const failed: ChatQuestion = { ...questionOf(2, 'Кога садя?', null), state: 'failed' };
  const questions = [questionOf(1, 'Въпрос 1', LONG), failed];
  await serve(page, questions);
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Попитай пак' }).press('Enter');
  const again = page.getByRole('region', { name: 'Кога садя?' }).nth(1);
  await expect(again).toContainText('Мисли…');
  await expect(again).toBeFocused();
  await expect(again).toBeInViewport({ ratio: 1 });
});

test('an owner takes back one of two changes on a phone, and the other one keeps its button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const summary = 'Доматите в оранжерията отиват в източната кръгла леха, а босилекът до тях.';
  const [moved, wish] = [
    { number: 12, summary, undone: false },
    { number: 13, summary: 'Домат: искаме 50 кг.', undone: false },
  ];
  await serve(page, [
    { ...questionOf(1, 'Премести доматите.', 'Готово.'), changes: [moved, wish] },
  ]);
  await page.route('**/api/changes/12/undo', async (route) => {
    expect(route.request().method()).toBe('POST');
    moved.undone = true;
    await route.fulfill({ json: { number: 14 } });
  });
  await page.goto('/chat');

  const rows = page.getByRole('list', { name: 'Промени в градината' }).getByRole('listitem');
  await expect(rows).toHaveText([/Върни\s*$/, /Върни\s*$/]);
  await page.getByRole('button', { name: `Върни: ${summary}` }).click();
  await expect(rows).toHaveText([/Върнато\s*$/, /Върни\s*$/]);
  await expect(rows.nth(0).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Върни: ${wish.summary}` })).toBeEnabled();
  expect(await sidewaysOf(page)).toBe(0);
});

const WIDE = `| ${Array.from({ length: 8 }, (_, column) => `Колона ${column + 1}`).join(' | ')} |
|${'-|'.repeat(8)}
| ${Array.from({ length: 8 }, () => 'Краставица').join(' | ')} |

Виж https://example.com/${'dalag-adres-'.repeat(20)} и \`${'щ'.repeat(120)}\`.`;

for (const width of [1440, 390, 360]) {
  const rows = width < 700 ? [3, 3] : [6];
  test(`at ${width} px nothing scrolls sideways, and the six links stand in rows of ${rows.join(' and ')}`, async ({
    browser,
  }) => {
    const hasTouch = width < 700;
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
    const page = await context.newPage();
    const failed: ChatQuestion = {
      ...questionOf(3, 'щ'.repeat(300), null),
      state: 'interrupted',
      changes: [
        { number: 12, summary: 'щ'.repeat(200), undone: false },
        { number: 13, summary: 'щ'.repeat(200), undone: true },
      ],
    };
    await serve(page, [
      questionOf(1, `https://example.com/${'adres-'.repeat(40)}`, WIDE),
      { ...questionOf(2, 'Да', `## ${'Щ'.repeat(80)}\n\n${WIDE}`), newConversation: true },
      failed,
    ]);
    await page.goto('/chat?day=2027-06-28');
    await expect(page.locator('.table')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    expect(await sidewaysOf(page)).toBe(0);
    if (hasTouch) {
      const table = await page
        .locator('.table')
        .first()
        .evaluate((frame) => frame.scrollWidth - frame.clientWidth);
      expect(table).toBeGreaterThan(0);
      for (const button of await page.getByRole('button').all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    }

    const links = page.getByRole('navigation', { name: 'Страници' }).getByRole('link');
    await expect(links).toHaveCount(6);
    const boxes = await links.evaluateAll((all) =>
      all.map((link) => {
        const { top, right } = link.getBoundingClientRect();
        return { top, right };
      }),
    );
    const tops = [...new Set(boxes.map(({ top }) => top))];
    expect(tops.map((row) => boxes.filter(({ top }) => top === row).length)).toEqual(rows);
    expect(Math.max(...boxes.map(({ right }) => right))).toBeLessThanOrEqual(width);
    await context.close();
  });
}
