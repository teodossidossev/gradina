import type { Routes, UrlMatcher } from '@angular/router';
import { CalendarPage } from './calendar/calendar-page';
import { ChatPage } from './chat/chat-page';
import { CropsPage } from './crops/crops-page';
import { MapPage } from './garden/map-page';
import { JournalPage } from './journal/journal-page';
import { NotesPage } from './notes/notes-page';

// `/notes` and `/notes/<id>` as one route, so that the page stays when the reader opens a note.
const notes: UrlMatcher = (segments) => {
  const [first, id] = segments;
  return first?.path === 'notes' && segments.length <= 2
    ? { consumed: segments, ...(id !== undefined && { posParams: { id } }) }
    : null;
};

export const routes: Routes = [
  { path: '', component: MapPage },
  // All are loaded at once: a page would write its day over a navigation that waits for another file.
  { path: 'calendar', component: CalendarPage },
  { path: 'crops', component: CropsPage },
  { matcher: notes, component: NotesPage },
  { path: 'journal', component: JournalPage },
  { path: 'chat', component: ChatPage },
];
