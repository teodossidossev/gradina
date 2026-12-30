import { TestBed } from '@angular/core/testing';
import type { Garden, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { WeekCards } from './week-cards';
import { NBSP } from './words';

const garden = sample as Garden;
const plantingOf = (id: string): Planting => garden.plantings.find((one) => one.id === id)!;

async function open(day: string, plantings = garden.plantings) {
  const fixture = TestBed.createComponent(WeekCards);
  const show = async (shown: string) => {
    fixture.componentRef.setInput('day', shown);
    await fixture.whenStable();
  };
  fixture.componentRef.setInput('garden', { ...garden, plantings });
  await show(day);
  const cards = fixture.nativeElement as HTMLElement;
  const chosen: string[] = [];
  fixture.componentInstance.bedChosen.subscribe((bed) => chosen.push(bed));
  const textsOf = (selector: string, within: Element = cards): string[] =>
    [...within.querySelectorAll(selector)].map((one) =>
      (one.textContent ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim(),
    );
  // The day, the words and the bed of every line.
  const linesOf = (selector: string): string[] =>
    [...cards.querySelectorAll(`${selector} li`)].map((one) =>
      textsOf('.when, p, button', one).join(' '),
    );
  const press = (selector: string, index = 0) =>
    cards.querySelectorAll<HTMLElement>(`${selector} button`)[index]?.click();
  // What stands in the lines for the eye: a day that is only for a screen reader is not among it.
  const daysSeen = (selector: string): string[] =>
    [...cards.querySelectorAll(`${selector} li`)].map((one) =>
      textsOf('.when:not(.visually-hidden)', one).join(' '),
    );
  return { show, textsOf, linesOf, daysSeen, press, chosen };
}

describe('„Тази седмица“', () => {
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
    expect(textsOf('.week .when')).toEqual(['27 дек', '2 ян 2028']);
    await show('2028-01-01');
    expect(textsOf('.days')).toEqual(['27 декември 2027 – 2 януари']);
    expect(textsOf('.week .when')).toEqual(['27 дек 2027', '2 ян']);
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

  it('chooses the bed of a line', async () => {
    const { press, chosen } = await open('2027-04-08');
    press('.week', 1);
    expect(chosen).toEqual(['greenhouse-west']);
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
