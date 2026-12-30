# gradina

A site for a vegetable garden: a map of the beds drawn to scale, what stands where on every day of
the year, and what to sow, plant and harvest when. Changes go in through an MCP server, so an
assistant such as Claude can make them for you.

The site is in Bulgarian. It runs on your own computer and is meant to be reached only through your
own network, for example with [Tailscale](https://tailscale.com/). This repository holds the bare
software. Your garden, your photos and your notes stay in a folder of your computer and never come
here.

## Run it

You need Node.js 24 or newer.

```bash
npm ci
npm run build
npm start        # http://127.0.0.1:8791
```

The garden is empty until you import one. To look around first, try the sample in a folder of its
own, so that it never mixes with your garden:

```bash
export GRADINA_DATA=/tmp/gradina-sample
npm run garden -- import samples/garden.json
npm start        # the garden is at http://127.0.0.1:8791/api/garden
```

The settings are environment variables:

| Name             | Default                  | Meaning                                                                                       |
| ---------------- | ------------------------ | --------------------------------------------------------------------------------------------- |
| `GRADINA_PORT`   | `8791`                   | The port on 127.0.0.1                                                                         |
| `GRADINA_DATA`   | `~/.local/share/gradina` | The folder of the data, as an absolute path                                                   |
| `GRADINA_HOSTS`  | empty                    | Further host names under which you open the site, with commas (`garden.example.ts.net`)       |
| `GRADINA_OWNERS` | empty                    | The Tailscale logins that may change the garden, with commas. Every other login only reads it |

Only this computer reaches the port. For your other devices put `tailscale serve` in front of it and
name its host in `GRADINA_HOSTS`. Whoever uses this computer itself counts as an owner.

## Describe your garden

A garden is one JSON file. Keep yours outside this repository, or in its `data/` folder, which Git
ignores. This is a whole garden with one bed and one planting:

```json
{
  "name": "Малка градина",
  "area": { "width": 400, "length": 300 },
  "frost": { "until": "04-18", "from": "10-25" },
  "structures": [],
  "beds": [
    {
      "id": "first-bed",
      "name": "Първа леха",
      "kind": "raised",
      "x": 50,
      "y": 40,
      "width": 120,
      "length": 200,
      "depth": 30,
      "structure": null,
      "note": ""
    }
  ],
  "crops": [
    {
      "id": "tomato",
      "name": "Домат",
      "family": "Картофови",
      "shape": "fruit",
      "colour": "#d64532"
    }
  ],
  "varieties": [
    { "id": "tomato-dawn", "crop": "tomato", "name": "Ранна зора", "link": null, "note": "" }
  ],
  "plantings": [
    {
      "id": "early-tomatoes",
      "bed": "first-bed",
      "variety": "tomato-dawn",
      "count": 6,
      "layout": {
        "kind": "grid",
        "x": 30,
        "y": 40,
        "columns": 2,
        "rows": 3,
        "columnGap": 60,
        "rowGap": 50
      },
      "spread": 50,
      "start": "planted",
      "seedlings": { "sow": "2027-02-10", "count": 8 },
      "from": "2027-04-20",
      "to": "2027-09-30",
      "harvest": { "from": "2027-06-20", "to": "2027-09-15" },
      "yieldKg": 18,
      "note": ""
    }
  ]
}
```

- Lengths are centimetres. `x` grows to the east and `y` to the south: for beds and structures from
  the north-west corner of the area, for a `layout` from the north-west corner of its bed.
- `structures` are what else a person sees there: a greenhouse, a path, a tree. They may reach beyond
  the area on every side, with a negative `x` or `y` to the west and the north. A bed inside one names
  it in `structure`.
- A `round` bed has its diameter as both `width` and `length`. Plants can stand on a circle around
  the middle of any bed: `{ "kind": "ring", "radius": 45 }`.
- `from` and `to` are the first and the last day in the bed. A planting that stays has `null` for
  `to`.
- Every field has to be there, `null` or `""` where there is nothing to say.

[samples/garden.json](samples/garden.json) is a bigger garden, and
[shared/garden.ts](shared/garden.ts) has every field with its limits.

Check a file before you use it:

```bash
npm run garden -- check data/garden.json
```

It names what is wrong (`error`: such a garden cannot be saved) and what only looks wrong (`remark`:
for example plants that stand very near to each other), and ends with 0 when there are no errors.

Then put it into the site, and take it out again as a file when you want one:

```bash
npm run garden -- import data/garden.json
npm run garden -- export data/exported.json
```

- `import` checks the file in the same way and refuses errors. When there is a garden already, it
  needs `--replace`. An import is a change like any other, so it can be undone.
- `export` without a file name prints the garden. It never writes over an existing file.
- Both use the folder of `GRADINA_DATA`, and the site may run meanwhile.

## Let an assistant work on it

The site has an MCP server at `/mcp`, so an assistant can read the garden and change it for you. Claude
Code on the same computer is connected with:

```bash
claude mcp add --transport http gradina http://127.0.0.1:8791/mcp
```

On another computer it goes through Tailscale. The host has to be in `GRADINA_HOSTS` and your login in
`GRADINA_OWNERS`, because only an owner may use the MCP server:

```bash
claude mcp add --transport http gradina https://garden.example.ts.net/mcp
```

Then ask in your own words, for example:

- “What do I sow next week, and in which bed?”
- “Move the thyme to the round bed in the east.”

The assistant tells you the number of every change. To take one back, say “undo change 12”.

## Work on it

`npm run dev` serves the pages with live reload on http://localhost:4200 and asks the server of
`npm start` for the data.

`npm run check` runs everything that a change has to pass: the types, the lint rules, the format,
the tests, the build and the tests in a browser (Google Chrome).

| Folder    | What is in it                                                                 |
| --------- | ----------------------------------------------------------------------------- |
| `shared/` | The model of a garden and its rules, known to both sides. No input, no output |
| `server/` | The Node server: the data, the API, the MCP server and the built site         |
| `web/`    | The pages (Angular)                                                           |
| `e2e/`    | Tests that open the built site in a browser                                   |

[AGENTS.md](AGENTS.md) has the rules for whoever changes the code.

## License

[Apache License 2.0](LICENSE)
