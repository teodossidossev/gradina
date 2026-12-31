import type { Crop, Garden, Variety } from './garden.ts';
import { countOf, type EventKind, type GardenEvent } from './season.ts';

// Keeps a number and what it counts on one line.
export const NBSP = ' ';

export const countWords = (count: number): string => `${count}${NBSP}бр.`;

export const EVENT_WORDS: Record<EventKind, string> = {
  sow_seedlings: 'Засей разсад',
  sow: 'Засей',
  plant: 'Засади',
  harvest: 'Започни да береш',
  clear: 'Извади',
};

// What is counted when it happens. Picking and clearing are about the whole planting.
const COUNTED: readonly EventKind[] = ['sow_seedlings', 'sow', 'plant'];

// What an event is about, after its own word: „Домат Ранна зора, 8 бр.“.
export function aboutWords(event: GardenEvent, sort: Sort | undefined): string {
  const amount = COUNTED.includes(event.kind) ? `, ${countWords(countOf(event))}` : '';
  return (sort === undefined ? '' : sortWords(sort)) + amount;
}

export interface Sort {
  crop: Crop;
  variety: Variety;
}

export const sortWords = ({ crop, variety }: Sort): string => `${crop.name} ${variety.name}`;

// Every variety with its crop, by the id of the variety.
export function sortsOf({ crops, varieties }: Garden): Map<string, Sort> {
  const cropOf = new Map(crops.map((crop) => [crop.id, crop]));
  return new Map(
    varieties.flatMap((variety): [string, Sort][] => {
      const crop = cropOf.get(variety.crop);
      return crop === undefined ? [] : [[variety.id, { crop, variety }]];
    }),
  );
}
