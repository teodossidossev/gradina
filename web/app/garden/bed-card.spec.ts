import { TestBed } from '@angular/core/testing';
import type { Garden, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { BedCard } from './bed-card';
import { NBSP } from './words';

const garden = sample as Garden;
const plantingOf = (id: string): Planting => garden.plantings.find((one) => one.id === id)!;

async function open(bedId: string, day: string, shown = garden) {
  const fixture = TestBed.createComponent(BedCard);
  const show = async (inputs: object) => {
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
  };
  await show({ garden: shown, bed: shown.beds.find(({ id }) => id === bedId), day });
  const card = fixture.nativeElement as HTMLElement;
  const textsOf = (selector: string, within: Element = card): string[] =>
    [...within.querySelectorAll(selector)].map((one) =>
      (one.textContent ?? '').replaceAll(NBSP, ' ').trim(),
    );
  const discs = (): HTMLElement[] => [...card.querySelectorAll<HTMLElement>('.bed .disc')];
  return {
    fixture,
    show,
    card,
    textsOf,
    discs,
    // The number, the name and whether it is paler, of every planting in the list.
    list: () =>
      [...card.querySelectorAll('li')].map((one) =>
        [...textsOf('.disc, h3', one), ...(one.classList.contains('pale') ? ['paler'] : [])].join(
          ' ',
        ),
      ),
  };
}

describe('BedCard', () => {
  it('tells the name, the size and the note of the bed', async () => {
    const { textsOf } = await open('open-bed', '2027-06-28');
    expect(textsOf('h2')).toEqual(['Голямата леха']);
    expect(textsOf('.size')).toEqual(['1,2 × 3 м, дълбочина 30 см']);
    expect(textsOf('section > .note')).toEqual(['Слънце през целия ден.']);
    const round = await open('round-west', '2027-06-28');
    expect(round.textsOf('.size')).toEqual(['Ø 120 см, дълбочина 35 см']);
    expect(round.textsOf('section > .note')).toEqual([]);
  });

  it('gives the bed up with „Цялата градина“', async () => {
    const { fixture, card } = await open('crate-1', '2027-06-28');
    let times = 0;
    fixture.componentInstance.closed.subscribe(() => times++);
    card.querySelector('button')?.click();
    expect(times).toBe(1);
  });

  it('lists the whole year by the first day, with the numbers of what stands in the drawing', async () => {
    const { list, discs, show } = await open('greenhouse-west', '2027-04-08');
    expect(list()).toEqual([
      '1 Маруля Пролетна роза paler',
      '2 Домат Ранна зора',
      '3 Домат Есенна жарава paler',
      '4 Маруля Снежна глава paler',
    ]);
    const numbers = () => discs().map((disc) => disc.textContent);
    expect(numbers()).toEqual(['2']);
    await show({ day: '2027-06-28' });
    expect(numbers()).toEqual(['2', '3']);
    await show({ day: '2027-12-21' });
    expect(numbers()).toEqual([]);
    expect(list().every((one) => one.endsWith('paler'))).toBe(true);
  });

  it('has two lines for a bed used twice, and on a day of the second the first is paler', async () => {
    const twice = {
      ...garden,
      plantings: [
        { ...plantingOf('cut-lettuce'), id: 'again', from: '2027-08-01', to: null, harvest: null },
        plantingOf('cut-lettuce'),
      ],
    };
    const { list, discs, card } = await open('crate-2', '2027-08-01', twice);
    expect(list()).toEqual(['1 Маруля Пролетна роза paler', '2 Маруля Пролетна роза']);
    expect(discs().map((disc) => disc.textContent)).toEqual(['2']);
    expect(card.querySelectorAll('app-season-line')).toHaveLength(2);
  });

  it('tells how much, when and where of a planting with seedlings, a sown one and one that stays', async () => {
    const told = async (bed: string) => {
      const { textsOf, card } = await open(bed, '2027-06-28');
      return [...card.querySelectorAll('li')].map((one) =>
        textsOf('.amount, .season, .layout, .note', one),
      );
    };
    expect((await told('greenhouse-west'))[1]).toEqual([
      '10 бр., около 30 кг',
      'разсад от 10 фев, засажда се 8 апр, бере се 20 юни – 15 сеп',
      'на 50 см един от друг, 2 реда на 60 см',
      'Връзват се на колчета.',
    ]);
    expect((await told('open-bed'))[1]).toEqual([
      '200 бр., около 12 кг',
      'сее се 20 март, бере се 15 юни – 10 юли',
      'в редове през 20 см',
      'Сеят се на редове.',
    ]);
    expect(await told('round-west')).toEqual([
      [
        '6 бр., около 400 г',
        'засажда се 15 апр, бере се 1 юни – 30 сеп, остава',
        'в кръг на 45 см от средата',
        'Остава и през следващите години.',
      ],
      [
        '1 бр., около 3,5 кг',
        'разсад от 15 март, засажда се 15 май, бере се 5 авг – 1 окт',
        'в средата',
      ],
    ]);
  });

  it('tells no weight when it is not known', async () => {
    const { textsOf } = await open('round-west', '2027-06-28', {
      ...garden,
      plantings: [{ ...plantingOf('thyme'), yieldKg: null }],
    });
    expect(textsOf('.amount')).toEqual(['6 бр.']);
  });

  it('keeps what stays from another year, with the year of its planting', async () => {
    const { textsOf } = await open('round-west', '2028-03-01');
    expect(textsOf('.season')).toEqual([
      'засажда се 15 апр 2027, бере се 1 юни 2027 – 30 сеп 2027, остава',
    ]);
  });

  it('says that nothing is planned in a year without a planting', async () => {
    const { card, textsOf } = await open('crate-1', '2028-03-01');
    expect(textsOf('.empty')).toEqual(['Тук тази година още нищо не е планирано.']);
    expect(card.querySelector('.months')).toBeNull();
    expect(card.querySelector('.bed')).not.toBeNull();
  });

  describe('the drawing', () => {
    const placeOf = (disc: HTMLElement | undefined): number[] =>
      [disc?.style.left, disc?.style.top].map((share) => Math.round(parseFloat(share ?? '')));

    it('lays a bed that is longer than wide on its side, with the north at the left', async () => {
      const { discs, textsOf, card } = await open('greenhouse-west', '2027-04-08');
      expect(textsOf('app-bed-close-up p')).toEqual(['Северният край е вляво.']);
      expect(card.querySelector('.bed svg')?.getAttribute('viewBox')).toBe('0 0 460 120');
      // 30 of 460 cm from the north and 30 of 120 cm from the west, which is below.
      expect(placeOf(discs()[0])).toEqual([7, 75]);
      expect(textsOf('.mark')).toEqual(['0', '', '1 м', '', '2 м', '', '3 м', '', '4 м', '']);
    });

    it('leaves a wide and a round bed as they are on the map', async () => {
      const wide = await open('open-bed', '2027-06-28');
      expect(wide.textsOf('app-bed-close-up p')).toEqual([]);
      expect(wide.card.querySelector('.bed svg')?.getAttribute('viewBox')).toBe('0 0 300 120');
      // The onions, which begin at 150 of 300 and 15 of 120 cm.
      expect(placeOf(wide.discs()[0])).toEqual([50, 13]);
      const round = await open('round-west', '2027-06-28');
      expect(round.textsOf('app-bed-close-up p')).toEqual([]);
    });

    it('numbers the half metre of a bed that is shorter than a metre', async () => {
      const { textsOf } = await open('crate-1', '2027-06-28');
      expect(textsOf('.mark')).toEqual(['0', '0,5 м']);
    });

    it('draws the same plants as the map', async () => {
      const { card } = await open('greenhouse-west', '2027-07-15');
      expect(card.querySelectorAll('.plant')).toHaveLength(16);
      const carrots = await open('open-bed', '2027-05-01');
      expect(carrots.card.querySelectorAll('line')).toHaveLength(5);
    });
  });
});
