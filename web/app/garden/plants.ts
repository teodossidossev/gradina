import { Directive, effect, ElementRef, inject, input } from '@angular/core';
import { daysBetween, type Day } from '../../../shared/day.ts';
import type { Bed, Crop, Planting } from '../../../shared/garden.ts';
import { placesOf } from '../../../shared/season.ts';

// How a plant looks from above. The growth is a drawing and not a forecast.

const DAYS_TO_FULL_WITHOUT_HARVEST = 60;
const FIRST_SHARE = { planted: 1 / 3, sown: 1 / 8 } as const;

const DENSE_COUNT = 24;
const DENSE_GAP = 12;

const SVG = 'http://www.w3.org/2000/svg';

// One element of a symbol. The colour of a crop comes from the data, so it is only ever set as an
// attribute and never written into HTML.
export interface Part {
  tag: 'path' | 'circle' | 'ellipse' | 'rect';
  attributes: Record<string, string | number>;
}

export interface DottedLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  gap: number;
}

export function widthOn({ from, harvest, spread, start }: Planting, day: Day): number {
  const daysToFull =
    harvest === null ? DAYS_TO_FULL_WITHOUT_HARVEST : daysBetween(from, harvest.from);
  const days = daysBetween(from, day);
  if (days >= daysToFull) {
    return spread;
  }
  const first = FIRST_SHARE[start];
  const way = Math.max(0, days) / daysToFull;
  return spread * (first + (1 - first) * Math.sqrt(way));
}

// Null when the plants are drawn one by one.
export function dottedLines(bed: Bed, planting: Planting): DottedLine[] | null {
  const { layout } = planting;
  const places = placesOf(bed, planting);
  if (layout.kind !== 'grid' || places.length <= DENSE_COUNT) {
    return null;
  }
  const { columns, columnGap, rowGap } = layout;
  const gap = Math.min(columnGap, rowGap);
  if (gap >= DENSE_GAP) {
    return null;
  }
  const alongRows = columnGap <= rowGap;
  const lines = new Map<number, DottedLine>();
  places.forEach(({ x, y }, index) => {
    const key = alongRows ? Math.floor(index / columns) : index % columns;
    const line = lines.get(key) ?? { x1: x, y1: y, x2: x, y2: y, gap };
    // Half a gap further than the last plant, so that rounding cannot cut off its dot.
    line.x2 = alongRows ? x + gap / 2 : x;
    line.y2 = alongRows ? y : y + gap / 2;
    lines.set(key, line);
  });
  return [...lines.values()];
}

const leaf = (r: number, w: number): string =>
  `M0 0C${w} ${-r * 0.3} ${w} ${-r * 0.75} 0 ${-r}C${-w} ${-r * 0.75} ${-w} ${-r * 0.3} 0 0Z`;

const VINE_LEAF =
  'M0 0C.12 -.3 .5 -.45 .42 -.82C.2 -.78 .14 -1 0 -1C-.14 -1 -.2 -.78 -.42 -.82C-.5 -.45 -.12 -.3 0 0Z';

const path = (d: string, fill: string, more: Part['attributes'] = {}): Part => ({
  tag: 'path',
  attributes: { d, fill, ...more },
});

const circle = (r: number, fill: string, more: Part['attributes'] = {}): Part => ({
  tag: 'circle',
  attributes: { r, fill, ...more },
});

// A long fruit that points away from the middle of the plant.
const pod = (
  width: number,
  y: number,
  height: number,
  fill: string,
  more: Part['attributes'],
): Part => ({
  tag: 'rect',
  attributes: { x: -width / 2, y, width, height, rx: width / 2, fill, ...more },
});

const around = (count: number, { tag, attributes }: Part, from = 0): Part[] =>
  Array.from({ length: count }, (_, index) => ({
    tag,
    attributes: { ...attributes, transform: `rotate(${from + (index * 360) / count})` },
  }));

const stroke = (colour: string, width: number): Part['attributes'] => ({
  stroke: colour,
  'stroke-width': width,
});

// Each symbol fills a circle with the radius 1.
const SYMBOLS: Record<Crop['shape'], (colour: string, ripe: boolean) => Part[]> = {
  fruit: (colour, ripe) => [
    ...around(7, path(leaf(1, 0.3), '#3f7d35')),
    ...around(6, path(leaf(0.68, 0.24), '#5c9c46'), 20),
    ...(ripe ? around(5, circle(0.17, colour, { cy: -0.5, ...stroke('#fff', 0.035) }), 12) : []),
  ],
  long: (colour, ripe) => [
    ...around(7, path(leaf(1, 0.3), '#3b7a45')),
    ...around(6, path(leaf(0.68, 0.24), '#579a52'), 20),
    ...(ripe ? around(4, pod(0.17, -0.82, 0.52, colour, stroke('#fff', 0.035)), 25) : []),
  ],
  leaf: (colour, ripe) => [
    circle(0.96, colour),
    ...around(8, path(leaf(0.98, 0.36), colour, stroke('#ffffff66', 0.035))),
    ...around(6, path(leaf(0.6, 0.3), '#ffffff44'), 18),
    ...(ripe ? [circle(0.98, 'none', stroke('#cf3f2c', 0.07))] : []),
  ],
  root: (colour, ripe) => [
    ...around(7, path(leaf(1, 0.14), '#58a04c')),
    circle(ripe ? 0.42 : 0.24, colour),
  ],
  vine: (colour, ripe) => [
    ...around(6, path(VINE_LEAF, '#3e8248', stroke('#2f6a3a', 0.02))),
    ...around(4, circle(0.16, '#5fa35a', { cy: -0.3 }), 30),
    ...(ripe ? around(3, pod(0.18, -0.66, 0.5, colour, stroke('#fff', 0.025)), 45) : []),
  ],
  herb: (colour) => [
    ...around(8, circle(0.32, colour, { cy: -0.66 })),
    ...around(5, circle(0.3, colour, { cy: -0.32, ...stroke('#ffffff55', 0.04) }), 15),
    circle(0.22, '#ffffff33'),
  ],
  pod: (colour, ripe) => [
    ...around(6, { tag: 'ellipse', attributes: { cy: -0.6, rx: 0.26, ry: 0.38, fill: colour } }),
    ...(ripe ? around(3, pod(0.14, -0.85, 0.55, '#d9eaa3', stroke('#4f7d33', 0.03)), 30) : []),
  ],
  bulb: (colour) => [...around(7, path(leaf(1, 0.1), '#4f9a6d')), circle(0.26, colour)],
};

// What a dotted line shows of the plants: their leaves.
const LINE_COLOURS: Partial<Record<Crop['shape'], string>> = {
  fruit: '#5c9c46',
  long: '#579a52',
  root: '#58a04c',
  vine: '#3e8248',
  bulb: '#4f9a6d',
};

export function symbolOf(shape: Crop['shape'], colour: string, ripe: boolean): Part[] {
  return SYMBOLS[shape](colour, ripe);
}

export function lineColourOf({ shape, colour }: Crop): string {
  return LINE_COLOURS[shape] ?? colour;
}

// Draws the symbol of a crop into a `<g>`. Playing the year moves and scales the `<g>` day by day,
// and the symbol inside is drawn again only when the fruits come or go.
@Directive({ selector: '[appPlant]' })
export class Plant {
  readonly crop = input.required<Crop>({ alias: 'appPlant' });
  readonly ripe = input.required<boolean>();

  constructor() {
    const { nativeElement } = inject<ElementRef<SVGGElement>>(ElementRef);
    effect(() => {
      const { shape, colour } = this.crop();
      nativeElement.replaceChildren(
        ...symbolOf(shape, colour, this.ripe()).map(({ tag, attributes }) => {
          const element = nativeElement.ownerDocument.createElementNS(SVG, tag);
          for (const [name, value] of Object.entries(attributes)) {
            element.setAttribute(name, String(value));
          }
          return element;
        }),
      );
    });
  }
}
