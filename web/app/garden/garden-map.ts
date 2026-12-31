import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  InjectionToken,
  input,
  output,
  signal,
  viewChild,
  type Signal,
} from '@angular/core';
import type { Day } from '../../../shared/day.ts';
import type { Bed, Crop, Garden, Planting, Structure } from '../../../shared/garden.ts';
import {
  nextPlantingDay,
  placesOf,
  stageOn,
  standingOn,
  type Place,
} from '../../../shared/season.ts';
import { dottedLines, lineColourOf, Plant, widthOn, type DottedLine } from './plants';
import { FREE, NBSP, sortsOf, sortWords, untilWords, type Sort } from './words';

const METRE = 100;

// The strip below the ground with the bar of a metre, as a share of the longer side of the drawing.
const FOOT = 0.05;
// Where the bar begins, from the left.
const BAR_START = 4;
// The words beside the bar with the spaces between them, as a multiple of their size.
const FOOT_WORDS = 7;
// What the drawing leaves for these words, however narrow the garden is: in centimetres, and as a
// share of the length of the garden, since a long one is drawn smaller.
const LEAST_FOR_WORDS = 46;
const SHARE_FOR_WORDS = 0.2;

// Names are as large on the screen as the width of the ground allows, in pixels.
const SMALLEST_NAME = 9;
const LARGEST_NAME = 12.5;
const NAMES_IN_WIDTH = 40;
// A name that is too long becomes smaller down to this share of its size. Below it nobody can read
// it, so it loses its last letters instead.
const LEAST_SHRINKING = 0.8;
// The dark edge of a name on both sides together, as a share of its size.
const NAME_EDGE = 0.25;
// A place with less room is only taken when there is no better one, as a multiple of the size.
const LEAST_ROOM = 2;

// The smallest side of what a finger can hit, in pixels.
const FINGER = 24;

// From the middle of a name to the edge above or below which it stands, as a share of its size.
const BESIDE = 0.9;

// From the middle of a line in an empty bed to the middle of the next one, as a share of its size.
// The letters of the typeface need 1.2 from top to bottom.
const LINE = 1.25;

// How much further each plant is turned than the one before it, in degrees.
const TURN = 47;

// Less than a person can measure, for what sums of decimals leave behind.
const HAIR = 0.001;

// The size in which names are measured, in pixels: so large that rounding does not matter.
const RULER_SIZE = 100;
// The weights of the names in `garden-map.css`. A few signs are wider in the lighter one.
const NAME_WEIGHTS = ['600', '700'];

// The width of a name in the typeface of the map, as a multiple of its size. A computed signal that
// asks for it asks again when more letters of the typeface have arrived.
export const TEXT_WIDTH = new InjectionToken<(text: string) => number>('TEXT_WIDTH', {
  providedIn: 'root',
  factory: () => {
    const document = inject(DOCUMENT);
    const ruler = document.body.appendChild(document.createElement('span'));
    ruler.className = 'name-ruler';
    ruler.setAttribute('aria-hidden', 'true');
    ruler.style.fontSize = `${RULER_SIZE}px`;
    const known = signal(new Map<string, number>());
    document.fonts.addEventListener('loadingdone', () => known.set(new Map()));

    const measure = (text: string): number => {
      ruler.textContent = text;
      const widths = NAME_WEIGHTS.map((weight) => {
        ruler.style.fontWeight = weight;
        return ruler.getBoundingClientRect().width / RULER_SIZE;
      });
      return Math.max(...widths);
    };
    return (text) => {
      const widths = known();
      const width = widths.get(text) ?? measure(text);
      widths.set(text, width);
      return width;
    };
  },
});

// A box in centimetres from the north-west corner of the area.
interface Box {
  x: number;
  y: number;
  width: number;
  length: number;
}

interface Name {
  text: string;
  // The middle of the text.
  x: number;
  y: number;
  size: number;
  // How long the text is in this size.
  long: number;
  turned: boolean;
}

// What all names are fitted by.
interface Naming {
  garden: Garden;
  // The size of a name that has room enough.
  size: number;
  widthOf: (text: string) => number;
}

// The name of what stands in a crate or a round bed.
interface NameUnder extends Name {
  // The id of the bed.
  id: string;
  onBed: boolean;
}

// The height and the room for such a name.
interface NamePlace {
  y: number;
  left: number;
  right: number;
  onBed: boolean;
}

interface StructureView extends Structure {
  // Lines across it: ribs, hatches or joints, from its own corner.
  lines: string;
  // How far the lighter part of a hedge or a compost box stands from its edge.
  inset: number;
  trunk: number;
}

export interface PlantingView {
  id: string;
  crop: Crop;
  ripe: boolean;
  width: number;
  // One of the two is empty.
  lines: DottedLine[];
  lineColour: string;
  transforms: string[];
}

interface BedShape {
  // The radius of its corners, which makes a circle of a round one.
  rounding: number;
  // The thickness of its boards.
  edge: number;
}

interface BedView extends Bed, BedShape {
  label: string;
  plantings: PlantingView[];
  reach: Reach;
}

// How much further than its edges a bed can be hit.
interface Reach {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Growing extends Sort {
  planting: Planting;
}

// What has one name in a raised bed: a planting, or several of one crop.
interface Spot {
  // The id of the planting, or of one of several.
  id: string;
  crop: Crop;
  // How wide its plants become, or the widest of them.
  spread: number;
  places: Place[];
  name: Name;
}

// Tells the size of an element of the component, now and whenever it changes.
export function watchSize(
  element: Signal<ElementRef<Element>>,
  tell: (width: number, height: number) => void,
): void {
  const destroyRef = inject(DestroyRef);
  afterNextRender(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        tell(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(element().nativeElement);
    destroyRef.onDestroy(() => observer.disconnect());
  });
}

@Component({
  selector: 'app-garden-map',
  imports: [Plant],
  templateUrl: './garden-map.html',
  styleUrl: './garden-map.css',
})
export class GardenMap {
  readonly garden = input.required<Garden>();
  readonly day = input.required<Day>();
  // The id of the chosen bed.
  readonly chosen = input<string | null>(null);
  readonly chosenChange = output<string | null>();

  private readonly widthOf = inject(TEXT_WIDTH);
  private readonly svg = viewChild.required<ElementRef<Element>>('svg');
  private readonly drawn = signal<{ width: number; height: number } | null>(null);

  protected readonly metre = METRE;
  protected readonly metreWords = `1${NBSP}м`;

  protected readonly barStart = BAR_START;

  // The ground with the foot below it. A garden that is too narrow for the foot stands in its middle.
  protected readonly drawing = computed(() => {
    const { width: ground, length } = this.garden().area;
    const words = Math.max(LEAST_FOR_WORDS, SHARE_FOR_WORDS * length);
    const width = Math.max(ground, BAR_START + METRE + words);
    const foot = FOOT * Math.max(width, length);
    return { left: (ground - width) / 2, width, foot, height: length + foot };
  });

  // The bar of a metre with a mark at both ends and a smaller one in its middle.
  protected readonly bar = computed(() => {
    const mark = this.drawing().foot / 11;
    const end = BAR_START + METRE;
    return `M${BAR_START} ${-mark}V${mark}H${end}V${-mark}M${end - METRE / 2} ${mark}V0`;
  });

  // How many pixels a centimetre has.
  private readonly scale = computed(() => {
    const drawn = this.drawn();
    const { width, height } = this.drawing();
    return drawn === null || drawn.width === 0 || drawn.height === 0
      ? 1
      : Math.min(drawn.width / width, drawn.height / height);
  });

  // Around a bed, a few pixels away from its own dark wall. The one of the focus stands around the
  // one of the chosen bed, so that both are seen.
  protected readonly frames = computed(() => [
    { name: 'frame', away: 3 / this.scale() },
    { name: 'focus', away: 6 / this.scale() },
  ]);

  // The size of a name in centimetres.
  private readonly readableSize = computed(() => {
    const scale = this.scale();
    const fitting = (this.garden().area.width * scale) / NAMES_IN_WIDTH;
    return between(fitting, SMALLEST_NAME, LARGEST_NAME) / scale;
  });
  // On a strip of ground no name is higher than the ground itself.
  private readonly naming = computed<Naming>(() => {
    const garden = this.garden();
    const { width, length } = garden.area;
    const size = Math.min(this.readableSize(), Math.min(width, length) / (1 + NAME_EDGE));
    return { garden, size, widthOf: this.widthOf };
  });
  protected readonly footSize = computed(() =>
    Math.min(this.readableSize(), (this.drawing().width - BAR_START - METRE) / FOOT_WORDS),
  );

  protected readonly metres = computed(() => {
    const { width, length } = this.garden().area;
    return linesAcross(width, METRE, (x) => `M${x} 0V${length}`).concat(
      linesAcross(length, METRE, (y) => `M0 ${y}H${width}`),
    );
  });

  private readonly structures = computed<StructureView[]>(() =>
    this.garden().structures.map((structure) => ({
      ...structure,
      lines: linesOn(structure),
      inset: Math.min(structure.width, structure.length) / 8,
      trunk: trunkOf(structure),
    })),
  );
  protected readonly low = computed(() => this.structures().filter(({ kind }) => kind !== 'tree'));
  protected readonly trees = computed(() =>
    this.structures().filter(({ kind }) => kind === 'tree'),
  );

  private readonly growing = computed(() => {
    const garden = this.garden();
    const sorts = sortsOf(garden);
    return new Map(
      garden.beds.map((bed) => [
        bed.id,
        standingOn(garden, bed.id, this.day()).flatMap((planting): Growing[] => {
          const sort = sorts.get(planting.variety);
          return sort === undefined ? [] : [{ planting, ...sort }];
        }),
      ]),
    );
  });

  // What every empty bed says, by its id: that it is free, and until when if something comes later.
  private readonly freeWords = computed(() => {
    const [garden, day] = [this.garden(), this.day()];
    return new Map(
      garden.beds
        .filter(({ id }) => this.growing().get(id)?.length === 0)
        .map(({ id }) => {
          const next = nextPlantingDay(garden, id, day);
          return [id, next === null ? [FREE] : [FREE, untilWords(next, day.slice(0, 4))]];
        }),
    );
  });

  protected readonly beds = computed<BedView[]>(() =>
    this.garden().beds.map((bed, _, beds) => {
      const growing = this.growing().get(bed.id) ?? [];
      return {
        ...bed,
        ...shapeOf(bed),
        label: `${bed.name}: ${
          this.freeWords().get(bed.id)?.join(' ') ??
          growing.map((one) => labelOf(bed, one)).join('; ')
        }`,
        plantings: growing.map((one) => plantingView(bed, one, this.day())),
        reach: reachOf(bed, beds, FINGER / this.scale()),
      };
    }),
  );

  protected readonly structureNames = computed(() =>
    this.garden().structures.flatMap((structure) => {
      const { id, kind } = structure;
      const name = nameOfStructure(structure, this.naming());
      const light = kind === 'hedge' || kind === 'compost';
      return name === null ? [] : [{ ...name, id, kind, light }];
    }),
  );

  protected readonly namesInside = computed(() =>
    this.garden()
      .beds.filter(({ kind }) => kind === 'raised')
      .flatMap((bed) => namesIn(bed, this.growing().get(bed.id) ?? [], this.naming())),
  );

  protected readonly linesInEmpty = computed(() =>
    this.garden()
      .beds.filter(({ kind }) => kind === 'raised')
      .flatMap((bed) => linesInMiddle(bed, this.freeWords().get(bed.id) ?? [], this.naming())),
  );

  protected readonly namesUnder = computed(() =>
    namesUnder(this.growing(), [...this.structureNames(), ...this.linesInEmpty()], this.naming()),
  );

  constructor() {
    watchSize(this.svg, (width, height) => this.drawn.set({ width, height }));
  }

  protected toggle(bed: Bed): void {
    this.chosenChange.emit(bed.id === this.chosen() ? null : bed.id);
  }

  protected turn({ x, y, turned }: Name): string | null {
    return turned ? `rotate(-90 ${x} ${y})` : null;
  }
}

function labelOf(bed: Bed, { planting, ...sort }: Growing): string {
  return `${sortWords(sort)}, ${placesOf(bed, planting).length} бр.`;
}

export function shapeOf({ kind, width, length }: Bed): BedShape {
  return {
    rounding: kind === 'round' ? width / 2 : 2,
    edge: Math.min(5, Math.min(width, length) / 10),
  };
}

// How a planting is drawn, from its bed's north-west corner.
export function plantingView(
  bed: Bed,
  { planting, crop }: Pick<Growing, 'planting' | 'crop'>,
  day: Day,
): PlantingView {
  const width = widthOn(planting, day);
  const lines = dottedLines(bed, planting);
  return {
    id: planting.id,
    crop,
    ripe: stageOn(planting, day) === 'harvest',
    width,
    lines: lines ?? [],
    lineColour: lineColourOf(crop),
    // Without the turning the neighbours would look stamped.
    transforms:
      lines === null
        ? placesOf(bed, planting).map(
            ({ x, y }, index) =>
              `translate(${x} ${y}) rotate(${(index * TURN) % 360}) scale(${width / 2})`,
          )
        : [],
  };
}

// As far around a small bed as makes its sides `least` long, but no further than half of the way to
// another bed. So each of two near beds is hit where it is seen, and beside it on its own side.
function reachOf(bed: Bed, beds: Bed[], least: number): Reach {
  const aside = Math.max(0, (least - bed.width) / 2);
  const above = Math.max(0, (least - bed.length) / 2);
  const reach = { left: aside, right: aside, top: above, bottom: above };
  for (const other of beds) {
    if (other.id === bed.id) {
      continue;
    }
    const sideX = middleOfBed(other) < middleOfBed(bed) ? 'left' : 'right';
    const sideY = other.y + other.length / 2 < bed.y + bed.length / 2 ? 'top' : 'bottom';
    const gapX = sideX === 'left' ? bed.x - other.x - other.width : other.x - bed.x - bed.width;
    const gapY = sideY === 'top' ? bed.y - other.y - other.length : other.y - bed.y - bed.length;
    // One of the two directions keeps them apart. Beds that overlap have none, so both end there.
    const overlapping = gapX < 0 && gapY < 0;
    if (gapX >= gapY || overlapping) {
      reach[sideX] = Math.min(reach[sideX], Math.max(0, gapX / 2));
    }
    if (gapX < gapY || overlapping) {
      reach[sideY] = Math.min(reach[sideY], Math.max(0, gapY / 2));
    }
  }
  return reach;
}

function linesAcross(length: number, gap: number, draw: (at: number) => string): string {
  return Array.from({ length: Math.ceil(length / gap) - 1 }, (_, index) =>
    draw((index + 1) * gap),
  ).join('');
}

function linesOn({ kind, width, length }: Structure): string {
  switch (kind) {
    case 'greenhouse':
      // The ridge runs along the longer side, and the ribs stand across it.
      return length >= width
        ? `M${width / 2} 0V${length}${linesAcross(length, METRE, (y) => `M0 ${y}H${width}`)}`
        : `M0 ${length / 2}H${width}${linesAcross(width, METRE, (x) => `M${x} 0V${length}`)}`;
    case 'building':
      return linesAcross(width + length, 20, (at) => `M${at} 0L${at - length} ${length}`);
    case 'path':
      return jointsOf(width, length);
    default:
      return '';
  }
}

// Rows of stones across the path, each row moved by half a stone.
function jointsOf(width: number, length: number): string {
  const [row, stone] = [25, 46];
  const upright = length >= width;
  const [along, across] = upright ? [length, width] : [width, length];
  const joints: string[] = [
    linesAcross(along, row, (at) => (upright ? `M0 ${at}H${across}` : `M${at} 0V${across}`)),
  ];
  for (let index = 0; index * row < along; index++) {
    for (let at = index % 2 === 0 ? stone / 2 : stone; at < across; at += stone) {
      joints.push(upright ? `M${at} ${index * row}v${row}` : `M${index * row} ${at}h${row}`);
    }
  }
  return joints.join('');
}

const between = (value: number, least: number, most: number): number =>
  Math.max(least, Math.min(value, most));

const overlap = (one: Box, other: Box): boolean =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.length &&
  other.y < one.y + one.length;

function boxOf({ x, y, size, long, turned }: Name): Box {
  const [width, length] = turned ? [size, long] : [long, size];
  return { x: x - width / 2, y: y - length / 2, width, length };
}

// The text with its `end` as large as it fits into the room, in centimetres. When not even its first
// letter does, it is longer than the room.
function fit(
  text: string,
  size: number,
  room: number,
  widthOf: Naming['widthOf'],
  end = '',
): Pick<Name, 'text' | 'size' | 'long'> {
  const whole = text + end;
  const long = size * widthOf(whole);
  if (long <= room) {
    return { text: whole, size, long };
  }
  const fitting = size * Math.max(room / long, LEAST_SHRINKING);
  const letters = [...text];
  let shown = whole;
  while (letters.length > 1 && fitting * widthOf(shown) > room + HAIR) {
    letters.pop();
    shown = `${letters.join('').trimEnd()}…${end}`;
  }
  return { text: shown, size: fitting, long: fitting * widthOf(shown) };
}

function insideArea(name: Omit<Name, 'long'>, { garden: { area }, widthOf }: Naming): Name {
  const margin = (name.size * NAME_EDGE) / 2;
  const room = (name.turned ? area.length : area.width) - 2 * margin;
  const { text, size, long } = fit(name.text, name.size, room, widthOf);
  // On a ground as narrow as a letter or two only a smaller one stays inside.
  const share = Math.min(1, room / long);
  const fitted = { ...name, text, size: size * share, long: long * share };
  const { width, length } = boxOf(fitted);
  const [aside, above] = [width / 2 + margin, length / 2 + margin];
  return {
    ...fitted,
    x: between(name.x, aside, area.width - aside),
    y: between(name.y, above, area.length - above),
  };
}

function nameOfStructure(structure: Structure, naming: Naming): Name | null {
  const { size, widthOf } = naming;
  const { area, beds } = naming.garden;
  const width = Math.min(structure.x + structure.width, area.width) - structure.x;
  const length = Math.min(structure.y + structure.length, area.length) - structure.y;
  if (width <= 0 || length <= 0) {
    return null;
  }
  const name: Omit<Name, 'long'> = {
    text: structure.name,
    x: structure.x + width / 2,
    y: structure.y + length / 2,
    size,
    turned: false,
  };
  switch (structure.kind) {
    case 'greenhouse':
    case 'tent':
      name.y = structure.y - size * BESIDE;
      break;
    case 'water': {
      // From the tap to the edge of its name, and from the name to the edge of the area.
      const spaces = size / 3 + (size * NAME_EDGE) / 2;
      const left = structure.x - spaces;
      const right = area.width - structure.x - structure.width - spaces;
      // Near the edge of the area there is only room on the other side.
      const onRight = size * widthOf(name.text) <= right || right >= left;
      const room = Math.max(0, onRight ? right : left);
      const { text, size: fitting, long } = fit(name.text, size, room, widthOf);
      name.text = text;
      name.size = fitting;
      name.x = onRight
        ? structure.x + structure.width + size / 3 + long / 2
        : structure.x - size / 3 - long / 2;
      break;
    }
    case 'tree':
      name.x = structure.x + structure.width / 2;
      name.y = structure.y + structure.length / 2 + trunkOf(structure) + size * BESIDE;
      break;
    default:
      name.turned = length > 2 * width;
  }
  const placed = insideArea(name, naming);
  return beds.some((bed) => overlap(boxOf(placed), bed)) ? null : placed;
}

// The radius of the trunk.
function trunkOf({ width, length }: Structure): number {
  return between(Math.min(width, length) / 24, 3, 12);
}

// The names of what stands in a raised bed, each in the middle of its plants. One of which at least
// half stands among wider plants gets none, since its name would cover theirs.
function namesIn(bed: Bed, growing: Growing[], naming: Naming): (Name & { id: string })[] {
  const nameAmid = (places: Place[], text: string): Name => {
    const middle = middleOf(places);
    const [x, y] = [bed.x + middle.x, bed.y + middle.y];
    return insideArea({ text, x, y, size: naming.size, turned: false }, naming);
  };
  const single = growing.map(({ planting, crop, variety }): Spot => {
    const several = naming.garden.varieties.filter((one) => one.crop === crop.id).length > 1;
    const places = placesOf(bed, planting);
    const name = nameAmid(places, several ? variety.name : crop.name);
    return { id: planting.id, crop, spread: planting.spread, places, name };
  });
  const spots = joinTouching(single, nameAmid).map((one) => ({
    ...one,
    box: boxAround(one.places),
  }));
  return spots
    .filter(({ spread, places }) => {
      const wider = spots.filter((other) => other.spread > spread);
      const among = places.filter((place) => wider.some(({ box }) => isIn(box, place)));
      return among.length < places.length / 2;
    })
    .map(({ id, name }) => ({ id, ...name }));
}

// Those of one crop whose names touch, also through others, become one with the name of the crop. Only
// their own names count: one that touches none keeps its name, also where a common one lies on it.
function joinTouching(all: Spot[], nameAmid: (places: Place[], text: string) => Name): Spot[] {
  const touch = (one: Spot, other: Spot): boolean =>
    one.crop.id === other.crop.id && overlap(boxOf(one.name), boxOf(other.name));
  let groups: Spot[][] = [];
  for (const one of all) {
    const touched = groups.filter((group) => group.some((other) => touch(one, other)));
    groups = [...groups.filter((group) => !touched.includes(group)), [...touched.flat(), one]];
  }
  return groups.map((group) => {
    const whole = group.reduce((sum, one) => ({
      ...sum,
      spread: Math.max(sum.spread, one.spread),
      places: [...sum.places, ...one.places],
    }));
    return group.length === 1 ? whole : { ...whole, name: nameAmid(whole.places, whole.crop.name) };
  });
}

// The lines one below the other in the middle of the bed. When they are wider than a bed that is
// longer than wide, they run along it from below, so that neighbours do not write across one another.
function linesInMiddle(bed: Bed, texts: string[], naming: Naming): Name[] {
  const { garden, size, widthOf } = naming;
  const longest = Math.max(...texts.map((text) => size * widthOf(text)));
  const turned = longest > bed.width && bed.length > bed.width;
  const [x, y] = [middleOfBed(bed), bed.y + bed.length / 2];
  // At the edge of the area the lines move together, else they would stand on one another.
  const step = size * LINE;
  const half = ((texts.length - 1) * step + size * (1 + NAME_EDGE)) / 2;
  const across = turned
    ? between(x, half, garden.area.width - half)
    : between(y, half, garden.area.length - half);
  return texts.map((text, index) => {
    const at = across + (index - (texts.length - 1) / 2) * step;
    const place = turned ? { x: at, y } : { x, y: at };
    return insideArea({ text, ...place, size, turned }, naming);
  });
}

function middleOf(places: Place[]): Place {
  const mean = (values: number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  return { x: mean(places.map(({ x }) => x)), y: mean(places.map(({ y }) => y)) };
}

function boxAround(places: Place[]): Box {
  const [xs, ys] = [places.map(({ x }) => x), places.map(({ y }) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, length: Math.max(...ys) - y };
}

const isIn = (box: Box, { x, y }: Place): boolean =>
  x >= box.x - HAIR &&
  x <= box.x + box.width + HAIR &&
  y >= box.y - HAIR &&
  y <= box.y + box.length + HAIR;

const isNamedBelow = ({ kind }: Bed): boolean => kind !== 'raised';

const middleOfBed = ({ x, width }: Bed): number => x + width / 2;

// What stands in the crates and the round beds, below each of them. All the crops when they fit
// between the beds and the `others`, the names that stand already, else the first one and the number
// of the rest.
function namesUnder(growing: Map<string, Growing[]>, others: Name[], naming: Naming): NameUnder[] {
  const { garden, size } = naming;
  const beds = garden.beds.filter(isNamedBelow);
  const standing = others.map(boxOf);
  const around = (bed: Bed): Box[] => [
    ...garden.beds.filter(({ id }) => id !== bed.id),
    ...standing,
  ];
  // Where each name would stand if there were no other.
  const waiting = beds.map((bed) => ({ bed, y: placeFor(bed, around(bed), garden, size).y }));
  const names: NameUnder[] = [];
  for (const bed of beds) {
    waiting.shift();
    // A name that comes later gets half of the way between the two beds.
    const kept = waiting.map(({ bed: other, y }): Box => {
      const [half, end] = [(middleOfBed(bed) + middleOfBed(other)) / 2, middleOfBed(other)];
      return { x: Math.min(half, end), y: y - size / 2, width: Math.abs(end - half), length: size };
    });
    const place = placeFor(bed, [...around(bed), ...names.map(boxOf), ...kept], garden, size);
    names.push(nameUnder(bed, growing.get(bed.id) ?? [], place, naming));
  }
  return names;
}

function nameUnder(
  bed: Bed,
  growing: Growing[],
  { left, right, y, onBed }: NamePlace,
  naming: Naming,
): NameUnder {
  const { size, widthOf } = naming;
  const crops = [...new Set(growing.map(({ crop }) => crop.name))];
  const [first = FREE, ...others] = crops;
  const all = crops.join(', ') || FREE;
  const room = right - left;
  const name =
    others.length === 0 || size * widthOf(all) <= room
      ? fit(all, size, room, widthOf)
      : fit(first, size, room, widthOf, `${NBSP}+${others.length}`);
  const x = between(middleOfBed(bed), left + name.long / 2, right - name.long / 2);
  // Where there is no room at all, the first letter may still reach out of the area.
  return { ...insideArea({ ...name, x, y, turned: false }, naming), id: bed.id, onBed };
}

// Below the bed. When something stands there, or the area ends, above it, and else on the bed itself.
function placeFor(bed: Bed, taken: Box[], { area }: Garden, size: number): NamePlace {
  const heights = [
    bed.y + bed.length + size * BESIDE,
    bed.y - size * BESIDE,
    between(bed.y + bed.length / 2, size / 2, area.length - size / 2),
  ];
  const places = heights.map((y, index) => ({
    y,
    onBed: index === heights.length - 1,
    ...roomAt(middleOfBed(bed), y, taken, area, size),
  }));
  const roomOf = ({ left, right }: NamePlace): number => right - left;
  return (
    places.find((place) => roomOf(place) >= LEAST_ROOM * size) ??
    places.reduce((best, place) => (roomOf(place) >= roomOf(best) ? place : best))
  );
}

// How far a name in the height `y` may reach to both sides of `middle`.
function roomAt(
  middle: number,
  y: number,
  taken: Box[],
  area: Garden['area'],
  size: number,
): { left: number; right: number } {
  const space = (size * NAME_EDGE) / 2;
  const [top, bottom] = [y - size / 2, y + size / 2];
  if (top < 0 || bottom > area.length) {
    return { left: middle, right: middle };
  }
  let [left, right] = [space, area.width - space];
  for (const box of taken) {
    if (box.y >= bottom || box.y + box.length <= top) {
      continue;
    }
    if (box.x + box.width >= middle) {
      right = Math.min(right, box.x - space);
    }
    if (box.x <= middle) {
      left = Math.max(left, box.x + box.width + space);
    }
  }
  // What stands right in the middle leaves no room at all.
  return left < middle && middle < right ? { left, right } : { left: middle, right: middle };
}
