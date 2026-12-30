import { Component, computed, input } from '@angular/core';
import type { Day } from '../../../shared/day.ts';
import type { Bed, Crop, Planting } from '../../../shared/garden.ts';
import { placesOf } from '../../../shared/season.ts';
import { plantingView, shapeOf } from './garden-map';
import { Plant } from './plants';
import { NBSP } from './words';

const METRE = 100;
const HALF_METRE = 50;

// How many metres stand between two numbers of the ruler, and how many numbers have room on it.
const STEPS = [1, 2, 5, 10, 20];
const MOST_NUMBERS = 9;

export interface NumberedPlanting {
  number: number;
  planting: Planting;
  crop: Crop;
}

// The bed from near with what stands in it. A bed that is longer than wide lies on its side, with its
// northern end at the left.
@Component({
  selector: 'app-bed-close-up',
  imports: [Plant],
  template: `
    <div class="ground">
      <div class="bed" role="img" aria-label="Лехата отблизо" [style.--ratio]="ratio()">
        <svg [attr.viewBox]="'0 0 ' + along() + ' ' + across()">
          <g [attr.transform]="lies() ? 'translate(0 ' + across() + ') rotate(-90)' : null">
            <g [class]="bed().kind">
              <rect
                class="wall"
                [attr.width]="bed().width"
                [attr.height]="bed().length"
                [attr.rx]="shape().rounding"
              />
              <rect
                class="soil"
                [attr.x]="shape().edge"
                [attr.y]="shape().edge"
                [attr.width]="bed().width - 2 * shape().edge"
                [attr.height]="bed().length - 2 * shape().edge"
                [attr.rx]="shape().rounding"
              />
            </g>
            @for (planting of drawn(); track planting.id) {
              @for (line of planting.lines; track $index) {
                <line
                  [attr.x1]="line.x1"
                  [attr.y1]="line.y1"
                  [attr.x2]="line.x2"
                  [attr.y2]="line.y2"
                  [attr.stroke]="planting.lineColour"
                  [attr.stroke-width]="planting.width"
                  [attr.stroke-dasharray]="'0 ' + line.gap"
                />
                @if (planting.ripe && planting.crop.shape === 'root') {
                  <line
                    [attr.x1]="line.x1"
                    [attr.y1]="line.y1"
                    [attr.x2]="line.x2"
                    [attr.y2]="line.y2"
                    [attr.stroke]="planting.crop.colour"
                    [attr.stroke-width]="planting.width * 0.4"
                    [attr.stroke-dasharray]="'0 ' + line.gap"
                  />
                }
              }
              @for (transform of planting.transforms; track $index) {
                <g
                  class="plant"
                  [appPlant]="planting.crop"
                  [ripe]="planting.ripe"
                  [attr.transform]="transform"
                />
              }
            }
          </g>
        </svg>
        @for (mark of ruler(); track $index) {
          <span class="mark" [style.left.%]="mark.left">{{ mark.words }}</span>
        }
        @for (disc of discs(); track disc.number) {
          <span class="disc" [style.left.%]="disc.left" [style.top.%]="disc.top">{{
            disc.number
          }}</span>
        }
      </div>
    </div>
    @if (lies()) {
      <p>Северният край е вляво.</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }

    /* A plant that reaches further than its bed is seen on the lawn, but not outside of it. */
    .ground {
      padding: var(--close-up-top) var(--close-up-side) var(--close-up-side);
      border-radius: var(--corner);
      background: var(--lawn);
      overflow: hidden;
    }

    .bed {
      position: relative;
      width: min(100%, var(--close-up-height) * var(--ratio));
      margin: 0 auto;
      aspect-ratio: var(--ratio);
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
    }

    .wall {
      fill: var(--board);
    }

    .crate .wall {
      fill: var(--crate);
    }

    .round .wall {
      fill: var(--pot);
    }

    .soil {
      fill: var(--soil);
    }

    line {
      stroke-linecap: round;
    }

    .mark {
      position: absolute;
      bottom: 100%;
      padding-bottom: calc(var(--ruler-tick) + var(--ruler-gap));
      color: var(--ink-soft);
      font-size: var(--ruler-letters);
      line-height: 1;
      white-space: nowrap;
      transform: translateX(-50%);
    }

    .mark::after {
      position: absolute;
      bottom: var(--ruler-gap);
      left: calc(50% - var(--line-thin) / 2);
      width: var(--line-thin);
      height: var(--ruler-tick);
      background: var(--ink-soft);
      content: '';
    }

    .disc {
      position: absolute;
      transform: translate(-50%, -50%);
    }

    p {
      margin: var(--space-2) 0 0;
      color: var(--ink-soft);
      font-size: var(--small-size);
    }
  `,
})
export class BedCloseUp {
  readonly bed = input.required<Bed>();
  readonly day = input.required<Day>();
  // What stands in the bed on the day.
  readonly standing = input.required<NumberedPlanting[]>();

  protected readonly shape = computed(() => shapeOf(this.bed()));
  protected readonly lies = computed(() => this.bed().length > this.bed().width);
  protected readonly along = computed(() => Math.max(this.bed().width, this.bed().length));
  protected readonly across = computed(() => Math.min(this.bed().width, this.bed().length));
  protected readonly ratio = computed(() => this.along() / this.across());

  protected readonly drawn = computed(() =>
    this.standing().map((one) => plantingView(this.bed(), one, this.day())),
  );

  // A mark at every half metre from the left. Each metre has its number, or fewer of them on a long
  // bed. A bed shorter than a metre has only the half one to tell.
  protected readonly ruler = computed(() => {
    const along = this.along();
    const step = STEPS.find((metres) => along / METRE / metres <= MOST_NUMBERS) ?? STEPS.at(-1)!;
    return Array.from({ length: Math.floor(along / HALF_METRE) + 1 }, (_, index) => {
      const at = index * HALF_METRE;
      const isNumbered = at % (step * METRE) === 0 || along < METRE;
      return { left: (100 * at) / along, words: isNumbered ? metreWords(at) : '' };
    });
  });

  // On the first plant of each planting.
  protected readonly discs = computed(() =>
    this.standing().flatMap(({ number, planting }) => {
      const [first] = placesOf(this.bed(), planting);
      if (first === undefined) {
        return [];
      }
      const { x, y } = this.lies() ? { x: first.y, y: this.across() - first.x } : first;
      return [{ number, left: (100 * x) / this.along(), top: (100 * y) / this.across() }];
    }),
  );
}

const metreWords = (at: number): string =>
  at === 0 ? '0' : `${String(at / METRE).replace('.', ',')}${NBSP}м`;
