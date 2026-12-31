import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

// The links at the top of every page.
@Component({
  selector: 'app-site-nav',
  imports: [RouterLink],
  template: `
    <nav aria-label="Страници">
      <a
        routerLink="/"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'map' ? 'page' : null"
        >Карта</a
      >
      <a
        routerLink="/calendar"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'calendar' ? 'page' : null"
        >Календар</a
      >
      <a
        routerLink="/crops"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'crops' ? 'page' : null"
        >Зеленчуци</a
      >
      <a
        routerLink="/notes"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'notes' ? 'page' : null"
        >Записки</a
      >
      <a
        routerLink="/journal"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'journal' ? 'page' : null"
        >Дневник</a
      >
      <a
        routerLink="/chat"
        [queryParams]="position()"
        [attr.aria-current]="page() === 'chat' ? 'page' : null"
        >Чат</a
      >
    </nav>
  `,
  styles: `
    nav {
      display: flex;
      gap: var(--space-5);
      box-sizing: border-box;
      height: var(--nav-height);
      padding: 0 var(--page-side);
    }

    a {
      display: flex;
      align-items: center;
      box-sizing: border-box;
      min-height: var(--control-height);
      border-block: var(--line-thick) solid transparent;
      color: var(--ink-soft);
      font-weight: 600;
      text-decoration: none;
    }

    a:hover {
      color: var(--ink);
    }

    /* Not bolder than the others, because then the row would move from page to page. */
    a[aria-current] {
      border-bottom-color: var(--nav-mark);
      color: var(--ink);
    }

    /* The six links have no room in one row at 360 px. They fill two, which --nav-height counts with. */
    @media (max-width: 699.98px) {
      nav {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: var(--space-2) var(--space-3);
      }

      a {
        justify-content: center;
      }
    }
  `,
})
export class SiteNav {
  readonly page = input.required<'map' | 'calendar' | 'crops' | 'notes' | 'journal' | 'chat'>();
  // The day and the bed of the map, which every link keeps. Null for what is not chosen.
  readonly day = input<string | null>(null);
  readonly bed = input<string | null>(null);

  protected readonly position = computed(() => ({ day: this.day(), bed: this.bed() }));
}
