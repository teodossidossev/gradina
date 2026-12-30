import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, inject, Injectable, InjectionToken, signal } from '@angular/core';
import type { Subscription } from 'rxjs';
import type { Garden } from '../../../shared/garden.ts';

export const EVENT_SOURCE = new InjectionToken<(url: string) => EventSource>('EVENT_SOURCE', {
  providedIn: 'root',
  factory: () => (url) => new EventSource(url),
});

// `failed` says nothing about the garden: one that was read before is still there.
export type GardenState = 'loading' | 'ready' | 'absent' | 'failed';

@Injectable({ providedIn: 'root' })
export class GardenData {
  private readonly http = inject(HttpClient);
  private readonly latest = signal<Garden | null>(null);
  private readonly present = signal<GardenState>('loading');
  private reading?: Subscription;

  readonly garden = this.latest.asReadonly();
  readonly state = this.present.asReadonly();

  constructor() {
    this.listen();
    // Without waiting for the line, which may never open.
    this.read();
  }

  read(): void {
    // An older answer that comes late must not cover a newer one.
    this.reading?.unsubscribe();
    if (this.present() === 'failed' && this.latest() === null) {
      this.present.set('loading');
    }
    this.reading = this.http.get<{ garden: Garden }>('/api/garden').subscribe({
      next: ({ garden }) => {
        this.latest.set(garden);
        this.present.set('ready');
      },
      error: (error: unknown) => {
        const absent = isAbsent(error);
        if (absent) {
          this.latest.set(null);
        }
        this.present.set(absent ? 'absent' : 'failed');
      },
    });
  }

  private listen(): void {
    const line = inject(EVENT_SOURCE)('/api/events');
    line.addEventListener('change', () => this.read());
    // The server tells only of changes made while the line is open, so whatever was read before it
    // opened, for the first time or again, may be old.
    line.addEventListener('open', () => this.read());
    inject(DestroyRef).onDestroy(() => {
      line.close();
      this.reading?.unsubscribe();
    });
  }
}

function isAbsent(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 404 &&
    (error.error as { error?: unknown } | null)?.error === 'no_garden'
  );
}
