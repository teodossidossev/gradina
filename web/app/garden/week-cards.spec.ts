import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Chore, Garden, Planting } from '../../../shared/garden.ts';
import { weekAround, worksListed, type Tick } from '../../../shared/works.ts';
import sample from '../../../samples/garden.json';
import { WeekCards } from './week-cards';
import { NBSP } from './words';

const garden = sample as Garden;
const plantingOf = (id: string): Planting => garden.plantings.find((one) => one.id === id)!;

beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

// Without chores, unless the test names some.
async function open(
  day: string,
  plantings = garden.plantings,
  {
    chores = [],
    ticks = [],
    today = '2027-06-28',
  }: { chores?: Chore[]; ticks?: Tick[]; today?: string } = {},
) {
  const fixture = TestBed.createComponent(WeekCards);
  const body: Garden = { ...garden, plantings, chores };
  const show = async (shown: string) => {
    const { from, to } = weekAround(shown);
    fixture.componentRef.setInput('day', shown);
    fixture.componentRef.setInput('works', worksListed(body, ticks, from, to));
    await fixture.whenStable();
  };
  fixture.componentRef.setInput('garden', body);
  fixture.componentRef.setInput('today', today);
  fixture.componentRef.setInput('ticks', ticks);
  fixture.componentRef.setInput('refused', new Set());
  await show(day);
  const cards = fixture.nativeElement as HTMLElement;
  const { bedChosen, workBedChosen, tickChange } = fixture.componentInstance;
  const chosen: string[] = [];
  bedChosen.subscribe((bed) => chosen.push(bed));
  // What the rows of the works ask for.
  const asked: unknown[] = [];
  workBedChosen.subscribe((bed) => asked.push(bed));
  tickChange.subscribe((change) => asked.push(change));
  const textsOf = (selector: string, within: Element = cards): string[] =>
    [...within.querySelectorAll(selector)].map((one) =>
      (one.textContent ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim(),
    );
  // The day, the words and the bed of every line.
  const linesOf = (selector: string): string[] =>
    [...cards.querySelectorAll(`${selector} li`)].map((one) =>
      textsOf('.when, label, .places, .seedlings p, .seedlings button', one).join(' '),
    );
  const press = (selector: string, index = 0) =>
    cards.querySelectorAll<HTMLElement>(`${selector} button`)[index]?.click();
  // What stands in the lines for the eye: a day that is only for a screen reader is not among it.
  const daysSeen = (selector: string): string[] =>
    [...cards.querySelectorAll(`${selector} li`)].map((one) =>
      textsOf('.when:not(.visually-hidden)', one).join(' '),
    );
  return { cards, show, textsOf, linesOf, daysSeen, press, chosen, asked };
}

describe('„Тази седмица“', () => {
  it('is called so only in the week of today', async () => {
    const { textsOf, show } = await open('2027-06-28', garden.plantings, { today: '2027-07-04' });
    expect(textsOf('.week h2')).toEqual(['Тази седмица']);
    await show('2027-07-05');
    expect(textsOf('.week h2')).toEqual(['Седмица']);
    await show('2027-06-27');
    expect(textsOf('.week h2')).toEqual(['Седмица']);
  });

  it('goes from Monday to Sunday, whichever of its days is chosen', async () => {
    const { textsOf, show } = await open('2027-06-28');
    expect(textsOf('.days')).toEqual(['28 юни – 4 юли']);
    await show('2027-07-04');
    expect(textsOf('.days')).toEqual(['28 юни – 4 юли']);
    await show('2027-07-05');
    expect(textsOf('.days')).toEqual(['5 юли – 11 юли']);
  });

  it('tells what is done, with the number of what is sown or planted', async () => {
    const { linesOf, show } = await open('2027-04-08');
    expect(linesOf('.week')).toEqual([
      '5 апр Извади Маруля Пролетна роза Оранжерия запад',
      '8 апр Засади Домат Ранна зора, 10 бр. Оранжерия запад',
    ]);
    await show('2027-02-10');
    expect(linesOf('.week')).toEqual([
      '10 фев Засей разсад Домат Ранна зора, 14 бр. за Оранжерия запад',
    ]);
    await show('2027-03-25');
    expect(linesOf('.week')).toEqual(['25 март Засей Маруля Пролетна роза, 21 бр. Каса 2']);
    await show('2027-06-20');
    expect(linesOf('.week')).toEqual([
      '15 юни Започни да береш Морков Оранжев молив Голямата леха',
      '20 юни Започни да береш Домат Ранна зора Оранжерия запад',
    ]);
  });

  it('has the events of both months, and of the year that begins in it', async () => {
    const lettuce = plantingOf('cut-lettuce');
    const over = [
      { ...lettuce, id: 'a', from: '2027-04-30', to: '2027-05-02', harvest: null },
      { ...lettuce, id: 'b', from: '2027-12-26', to: '2028-01-03', harvest: null },
      { ...lettuce, id: 'c', from: '2027-12-27', to: '2028-01-02', harvest: null },
    ];
    const { textsOf, show } = await open('2027-04-28', over);
    expect(textsOf('.days')).toEqual(['26 април – 2 май']);
    expect(textsOf('.week .when')).toEqual(['30 апр', '2 май']);
    await show('2027-12-31');
    expect(textsOf('.days')).toEqual(['27 декември – 2 януари 2028']);
    expect(textsOf('.week .when')).toEqual(['27 дек', '2 ян']);
    await show('2028-01-01');
    expect(textsOf('.days')).toEqual(['27 декември 2027 – 2 януари']);
    expect(textsOf('.week .when')).toEqual(['27 дек', '2 ян']);
  });

  it('has the chores too, with a longer one also after its first week', async () => {
    const { linesOf, show } = await open('2027-04-19', garden.plantings, { chores: garden.chores });
    expect(linesOf('.week')).toEqual([
      '19 – 30 апр Опъни мрежата против градушка цялата градина',
      '20 апр Засади Краставица Зелена лоза, 5 бр. Оранжерия изток',
      '20 апр Започни да береш Лук Златна глава Каса 1',
    ]);
    await show('2027-04-26');
    expect(linesOf('.week')).toEqual([
      'до 30 апр Опъни мрежата против градушка цялата градина',
      '1 май Започни да береш Маруля Пролетна роза Каса 2',
    ]);
  });

  it('shows a day with two works once, and says it to a screen reader in both lines', async () => {
    const plantings = [
      plantingOf('early-tomatoes'),
      { ...plantingOf('onions'), from: '2027-04-08' },
      { ...plantingOf('thyme'), from: '2027-04-09' },
    ];
    const { linesOf, daysSeen } = await open('2027-04-08', plantings);
    expect(linesOf('.week')).toEqual([
      '8 апр Засади Домат Ранна зора, 10 бр. Оранжерия запад',
      '8 апр Засади Лук Златна глава, 80 бр. Голямата леха',
      '9 апр Засади Мащерка Каменна, 6 бр. Кръгла леха запад',
    ]);
    expect(daysSeen('.week')).toEqual(['8 апр', '', '9 апр']);
  });

  it('names the next work of the year when it has none itself', async () => {
    const { textsOf } = await open('2027-06-28');
    expect(textsOf('.week .nothing')).toEqual([
      'Няма работа по плана. Следващото е на 5 юли: започни да береш Фасул Жълта шушулка.',
    ]);
  });

  it('names a chore when it comes next, with its title as it is written', async () => {
    const chore = { ...garden.chores[0]!, everyWeeks: null, from: '2027-07-05', to: '2027-07-09' };
    // This one goes on in the next week, but it is done.
    const begun = { ...chore, id: 'begun', title: 'Полей', from: '2027-06-20', to: '2027-07-20' };
    const ticks = [{ work: 'begun', day: '2027-06-21', who: 'Гост' }];
    const { textsOf } = await open('2027-06-28', [], { chores: [begun, chore], ticks });
    expect(textsOf('.week .nothing')).toEqual([
      'Няма работа по плана. Следващото е на 5 юли: Махни колтуците.',
    ]);
  });

  it('looks for the next work from the day after the week to the last one of the year', async () => {
    const lettuce = { ...plantingOf('cut-lettuce'), to: null, harvest: null };
    const nextOn = async (from: string, day = '2027-06-28') =>
      (await open(day, [{ ...lettuce, from }])).textsOf('.week .nothing');
    expect(await nextOn('2027-07-05')).toEqual([
      'Няма работа по плана. Следващото е на 5 юли: засей Маруля Пролетна роза.',
    ]);
    expect(await nextOn('2027-12-31')).toEqual([
      'Няма работа по плана. Следващото е на 31 декември: засей Маруля Пролетна роза.',
    ]);
    expect(await nextOn('2028-01-03')).toEqual(['Няма работа по плана.']);
    expect(await nextOn('2028-01-03', '2027-12-31')).toEqual(['Няма работа по плана.']);
  });

  it('ends with the last day that can be written', async () => {
    const { textsOf } = await open('9999-12-31');
    expect(textsOf('.days')).toEqual(['27 декември – 31 декември']);
    expect(textsOf('.week .nothing')).toEqual(['Няма работа по плана.']);
    const first = await open('0000-01-01');
    expect(first.textsOf('.days')).toEqual(['1 януари – 2 януари']);
  });

  it('passes on a tick and the bed of a work with its day', async () => {
    const { cards, chosen, asked } = await open('2027-04-08');
    cards.querySelectorAll<HTMLElement>('.week input')[1]?.click();
    cards.querySelectorAll<HTMLElement>('.week a')[1]?.click();
    expect(asked).toEqual([
      { work: 'early-tomatoes:plant', done: true },
      { day: '2027-04-08', bed: 'greenhouse-west' },
    ]);
    expect(chosen).toEqual([]);
  });
});

describe('„Разсад вкъщи“', () => {
  it('has what is raised for the beds, by the day on which it goes out', async () => {
    const { linesOf, press, chosen } = await open('2027-04-02');
    expect(linesOf('.seedlings')).toEqual([
      'до 8 апр Домат Ранна зора, 14 бр. за Оранжерия запад',
      'до 20 апр Краставица Зелена лоза, 6 бр. за Оранжерия изток',
      'до 5 май Пипер Сладък рог, 16 бр. за Оранжерия изток',
      'до 10 май Домат Есенна жарава, 8 бр. за Оранжерия запад',
      'до 15 май Домат Есенна жарава, 2 бр. за Кръгла леха запад',
    ]);
    press('.seedlings', 4);
    expect(chosen).toEqual(['round-west']);
  });

  it('shows a day on which two sorts go out once, and says it in both lines', async () => {
    const plantings = [
      plantingOf('late-tomatoes'),
      { ...plantingOf('peppers'), from: '2027-05-10' },
      plantingOf('middle-tomato'),
    ];
    const { linesOf, daysSeen } = await open('2027-04-02', plantings);
    expect(linesOf('.seedlings')).toEqual([
      'до 10 май Домат Есенна жарава, 8 бр. за Оранжерия запад',
      'до 10 май Пипер Сладък рог, 16 бр. за Оранжерия изток',
      'до 15 май Домат Есенна жарава, 2 бр. за Кръгла леха запад',
    ]);
    expect(daysSeen('.seedlings')).toEqual(['до 10 май', '', 'до 15 май']);
  });

  it('is not there when nothing is raised', async () => {
    const { textsOf } = await open('2027-06-28');
    expect(textsOf('h2')).toEqual(['Тази седмица', 'Бере се сега']);
  });
});

describe('„Бере се сега“', () => {
  const lettuce = plantingOf('cut-lettuce');

  it('has every crop once, and chooses the first bed of the garden in which it is picked', async () => {
    // The beds stand the other way round than their plantings.
    const { textsOf, press, chosen } = await open('2027-05-01', [
      { ...lettuce, id: 'second', bed: 'crate-2' },
      { ...lettuce, id: 'first', bed: 'crate-1' },
      { ...lettuce, id: 'not-yet', bed: 'greenhouse-west', harvest: null },
    ]);
    expect(textsOf('.picking li')).toEqual(['Маруля']);
    press('.picking');
    expect(chosen).toEqual(['crate-1']);
  });

  it('says „Още нищо.“ before the first picking of the year and „Вече нищо.“ after the last', async () => {
    const { textsOf, show } = await open('2027-03-19');
    expect(textsOf('.picking .nothing')).toEqual(['Още нищо.']);
    await show('2027-03-20');
    expect(textsOf('.picking li')).toEqual(['Маруля']);
    await show('2027-12-20');
    expect(textsOf('.picking li')).toEqual(['Маруля']);
    await show('2027-12-21');
    expect(textsOf('.picking .nothing')).toEqual(['Вече нищо.']);
  });

  it('says „Сега нищо.“ between two pickings, and in a year without any', async () => {
    const { textsOf, show } = await open('2027-04-08');
    expect(textsOf('.picking .nothing')).toEqual(['Сега нищо.']);
    await show('2028-04-08');
    expect(textsOf('.picking .nothing')).toEqual(['Сега нищо.']);
  });
});
