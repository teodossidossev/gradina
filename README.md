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
