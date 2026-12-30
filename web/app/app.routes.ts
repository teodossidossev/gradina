import type { Routes, UrlMatcher } from '@angular/router';
import { MapPage } from './garden/map-page';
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
  // Loaded with the map, which would write its day over a navigation that waits for another file.
  { matcher: notes, component: NotesPage },
];
