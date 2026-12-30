# Rules for changing this repository

Install with `npm ci`. Before a change is finished, `npm run check` passes.

## Private data

The repository is public. The real garden never enters it: no place, no name of a person, no photo,
no list of what its owner grows. Tests, samples, commit messages and pull requests use only the
made-up garden of the samples.

## Languages

- What a person reads on the site is Bulgarian, plain and short, with „ти“. Dates read `15 април`,
  weights `2,5 кг`.
- Code, comments, commit messages, documents and the MCP server's texts are English. The texts inside
  the data are the owner's, so they are Bulgarian too.

## Structure

- `shared/` knows neither side. It has the types, the rules and pure functions over them. A rule
  about the garden stands there once, and the server and the pages both use it.
- `server/` runs as TypeScript in Node without a build. Imports name the file with its `.ts` ending,
  and only syntax that can be erased is allowed.
- `web/` is Angular: standalone components, signals, `inject()`, the built-in control flow. A
  component gets its data through inputs and says what happened through outputs. Only a page or a
  service talks to the API.
- A new package needs a reason that the Task names. Node, the browser and Angular come first.

## Pages

- Light theme only. Colours, sizes and spaces are custom properties in `web/styles.css`.
- No dialogs, drawers or popups over the content: what opens, opens in its place on the page.
- Everything works with the keyboard and at a width of 360 px without scrolling sideways. Text has a
  contrast of at least 4.5:1. An icon alone has a name for screen readers.
- What the reader chose (the day, the bed) stands in the address, so a reload and a link keep it.
- Loading, an empty garden and a failed request each have their own plain words.

## Tests

- A test names a behaviour that a person or a caller would notice. It does not repeat the code.
- Rules are tested in `shared/`, the API over HTTP in `server/`, a component by what stands on the page,
  and only the main paths in a browser.
- No test depends on today's date, on the network or on another test.

## Comments and commits

- A comment says why, or what the code cannot show. No comment tells what the next line does.
- Commits follow Conventional Commits: `feat: show the map by date`.
