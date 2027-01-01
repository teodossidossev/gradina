# gradina

A site for a vegetable garden: a map of the beds drawn to scale, what stands where on every day of
the year, and what to sow, plant and harvest when. Changes go in through an MCP server, so an
assistant such as Claude can make them for you. On the page of the crops an owner also writes how many
kilograms of a crop are wanted, and changes the number of roots. On the page of the journal an owner
writes what was seen, done or picked, with photos.

The site is in Bulgarian. It runs on your own computer and is meant to be reached only through your
own network, for example with [Tailscale](https://tailscale.com/). This repository holds the bare
software. Your garden, your photos and your notes stay in a folder of your computer and never come
here.

## Run it

You need Node.js 24 or newer.

```bash
git clone <the address of this repository> gradina
cd gradina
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

| Name                 | Default                  | Meaning                                                                                                                                           |
| -------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GRADINA_PORT`       | `8791`                   | The port on 127.0.0.1                                                                                                                             |
| `GRADINA_DATA`       | `~/.local/share/gradina` | The folder of the data, as an absolute path                                                                                                       |
| `GRADINA_COPIES`     | `copies` in that folder  | The folder of the nightly copies, as an absolute path                                                                                             |
| `GRADINA_HOSTS`      | empty                    | Further host names under which you open the site, with commas (`garden.example.ts.net`)                                                           |
| `GRADINA_OWNERS`     | empty                    | The Tailscale logins that may change the garden and ask in the chat, with commas. Every other login reads both and ticks off works                |
| `GRADINA_ASSISTANT`  | `codex`                  | The program that answers in [the chat](#ask-on-the-site): `codex` or `claude`                                                                     |
| `GRADINA_PLACE`      | empty                    | The latitude and the longitude of the nearest town, for [the forecast](#get-the-forecast): `42.5,25.5`                                            |
| `GRADINA_NTFY_TOPIC` | empty                    | The secret topic of ntfy for [the message of the day](#get-the-works-of-the-day-on-your-phone): up to 64 letters a-z and A-Z, digits, `-` and `_` |
| `GRADINA_ADDRESS`    | empty                    | The whole address of the site, with its port where it has one, for the link in that message: `https://garden.example.ts.net:8443`                 |

Only this computer reaches the port, and whoever uses this computer itself counts as an owner. For
your other devices see [below](#open-it-on-your-other-devices).

## Install it

On a Linux computer with systemd the site can run as a service of your user. It starts with the
computer and restarts after a failure. In a clean checkout, without root:

```bash
deploy/install.sh
```

Settings go into `~/.config/gradina/env`, one `NAME=value` on each line. After a change of the port or
of a folder run `deploy/install.sh` again, because the service may write only to the folders that it
was installed with, and to `~/.codex` and `~/.claude` for [the chat](#ask-on-the-site). Neither the
data nor the copies can be where the installation removes files, such as in `~/.local/lib/gradina`,
nor in `/tmp` or `/var/tmp`, which the service sees as empty folders of its own. After any other
change this is enough:

```bash
systemctl --user restart gradina
```

To update, get the new commit and install again:

```bash
git pull
deploy/install.sh
```

When the new release does not answer within 20 seconds, the script shows the end of its log and goes
back to the one before. The last three releases stay in `~/.local/lib/gradina`. The service keeps the
Node.js that installed it, so install again before you remove that version.

`journalctl --user -u gradina` shows the log, and http://127.0.0.1:8791/api/health tells the commit
that runs and how the newest copy went.

### Open it on your other devices

[Tailscale](https://tailscale.com/) carries the site to the devices of your own network, and tells it
who is asking:

```bash
tailscale serve --bg 8791
tailscale serve status    # shows the address, such as https://garden.example.ts.net
```

Put the name of that address and your login into `~/.config/gradina/env`, and restart the service:

```bash
GRADINA_HOSTS=garden.example.ts.net
GRADINA_OWNERS=you@example.com
```

### Get the forecast

The site can fetch the forecast of seven days from [Open-Meteo](https://open-meteo.com/). Put the
latitude and the longitude of the nearest town, and not of your garden, into `~/.config/gradina/env`,
with a comma and no space, and restart the service:

```bash
GRADINA_PLACE=42.5,25.5
```

Only these two numbers go to Open-Meteo, rounded to two decimals, and nothing else about your garden.
The site asks only when somebody wants the forecast, and at most once an hour as long as an answer
comes. Without the setting it asks nobody. The service is
[free for private use](https://open-meteo.com/en/terms).

http://127.0.0.1:8791/api/weather shows what came. When `days` is empty there although the setting is
in its place, `journalctl --user -u gradina` tells why.

### Get the works of the day on your phone

At 7 in the morning the site can send the works that begin or end on that day to your phone, through
[ntfy](https://ntfy.sh/). The same message warns of the weather:

- of a night that is too cold for something in the beds, with the names of the crops to cover;
- of heat from 35 °C on, of rain from 10 mm on, of a storm, and of gusts of wind from 60 km/h on.

At 17 a second message comes when something has to be covered for the night. A morning without works to
do and without a warning has no message, and neither has an evening with nothing to cover.

The warnings need `GRADINA_PLACE`, as [above](#get-the-forecast): the site then asks for the forecast at
7 and at 17 too. A crop is named only when the garden says below how many degrees it has to be covered.
Tell that to [the assistant below](#let-an-assistant-work-on-it), for example: “Cover the tomatoes below
5 degrees.” The forecast is for the open air, so plants in a greenhouse are named too.

Choose a long random topic, because whoever knows it reads the messages. This makes one:

```bash
node -p 'crypto.randomUUID()'
```

Put the topic into `~/.config/gradina/env` with the address under which you open the site, so that a
press on the message opens the calendar on that day, and restart the service:

```bash
GRADINA_NTFY_TOPIC=your-long-random-topic
GRADINA_ADDRESS=https://garden.example.ts.net
```

When the address has a port, it belongs there too: `https://garden.example.ts.net:8443`. Without the
address the message comes without a link, and without the topic no message goes out.

Then subscribe on your phone. On an Android phone with the ntfy app, open „Календар“ as an owner and
press „Отвори в ntfy“ below the weather. On any other phone, type the topic into the ntfy app by hand.
Only an owner sees that link.

The names of the crops and of their varieties, the titles of the chores and the warnings go to ntfy.sh as
they are. A message that was not sent does not go out again, and `journalctl --user -u gradina` tells
why. When the site does not run at 7 or at 17, the message of that hour does not come. A computer that
slept at that hour sends it when it wakes on the same day, and after a sleep over both hours only that of
the morning, which tells of the night too.

### Put a copy back

Each night after 3 o'clock the site copies the garden's file to `garden-2027-04-15.sqlite` in the
folder of the copies, unless nothing has changed since the newest one. New questions in the chat alone
make no copy, but every copy has the conversation up to its night. The last 30 copies stay, and of the
older ones the first of each month. A folder of your own for them has to be on a disk that
knows hard links, so not on one with FAT or exFAT.

The photos of the journal are copied too, each one once, also on a night without a copy of the garden.
All copies share them in the folder `photos` beside them, and nothing is removed there.

To put a copy back, write your folder of the data and the copy into the first two lines, and run the
whole block at once, with its brackets. It also brings back the photos that are missing in your data:

```bash
(
  set -eu
  data=~/.local/share/gradina
  copy="$data/copies/garden-2027-04-15.sqlite"
  before="$data/before-$(date +%Y-%m-%d-%H%M%S)"

  # Both files are there, and the copy is whole.
  ls -l "$data/garden.sqlite" "$copy"
  node -e '
    const { DatabaseSync } = require("node:sqlite");
    const copy = new DatabaseSync(process.argv[1], { readOnly: true });
    const { integrity_check: result } = copy.prepare("PRAGMA integrity_check").get();
    const { at } = copy.prepare("SELECT at FROM changes ORDER BY number DESC").get();
    console.log(`Check of the copy: ${result}. Its last change: ${at}`);
    process.exit(result === "ok" ? 0 : 1);
  ' "$copy"
  # A folder of photos that cannot be read would look like one without photos.
  photos="$(dirname "$copy")/photos"
  if [ -e "$photos" ]; then ls "$photos/." > /dev/null; fi
  mkdir "$before"
  cp "$copy" "$before/new.sqlite"

  systemctl --user stop gradina
  for file in garden.sqlite garden.sqlite-wal garden.sqlite-shm; do
    if [ -e "$data/$file" ]; then cp "$data/$file" "$before/$file"; fi
  done
  # Only the photos that are missing. Without such a folder there is nothing to do.
  for photo in "$photos"/*.jpg; do
    place="$data/photos/$(basename "$photo")"
    if [ -e "$photo" ] && [ ! -f "$place" ]; then
      # `mv` would put the photo into a folder of that name, or write over a broken link.
      if [ -e "$place" ] || [ -L "$place" ]; then
        echo "Something that is no photo stands at $place" >&2
        exit 1
      fi
      mkdir -p -m 700 "$data/photos"
      cp "$photo" "$before/new.jpg"
      mv "$before/new.jpg" "$place"
    fi
  done
  rm -f "$data/garden.sqlite-wal" "$data/garden.sqlite-shm"
  mv -f "$before/new.sqlite" "$data/garden.sqlite"
  systemctl --user start gradina
  echo "The copy is in its place. The garden before it is in $before"
)
```

It stops at the first step that fails. Until the service is stopped, nothing has changed. After that
the service stays stopped, and the garden from before is in `garden.sqlite` or in the new `before-…`
folder. The files `-wal` and `-shm` belong to the old `garden.sqlite` and would damage the copy. When
`garden.sqlite` itself is gone, restart the service first: it makes an empty one. When the block names
something that stands in the place of a photo, move that away and run the block again.

The conversation of the chat comes back with the copy, as it was that night. The assistant keeps its own
memory of it, Codex in `~/.codex` and Claude Code in `~/.claude`, so it may still remember what was said
after that.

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
- `coverBelowC` of a crop says below how many degrees Celsius at night its plants have to be covered,
  from -20 to 20. It may be `null` or left out, which means that the cold does not matter to the crop.
- Every field of the garden above has to be there, `null` or `""` where there is nothing to say.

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
- `export` without a file name prints the garden. It never writes over an existing file. Of the photos
  the file has only the names: they themselves are in the folder `photos` of the data.
- Both use the folder of `GRADINA_DATA`, and the site may run meanwhile.

## Keep a journal

The page „Дневник“ shows what was seen, done or picked in the garden. An owner writes, corrects and
removes its entries, and every other login only reads them. The assistant in
[the chat](#ask-on-the-site) writes entries too, when an owner tells it such a thing.

- An entry can have up to 6 photos. The browser makes each one anew before it sends it to the site: with
  at most 1600 px on the longer side and without the metadata, so without the place where it was taken.
- Removing a photo or an entry leaves the file of the photo in the folder `photos` of the data, because
  an undo and the copies need it.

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

### Ask on the site

The page „Чат“ asks [Codex](https://github.com/openai/codex) on the computer of the site, which reads
and changes the garden through the same MCP server and can search the web. The site uses the login of
the user who runs it. Install Codex with the Node.js that runs the site, because the site looks for it
beside that one first, and log in before you restart the service:

```bash
npm install --global @openai/codex
codex login
systemctl --user restart gradina
```

Claude Code can answer in its place, for example when the allowance of Codex has ended. Install it with
the same Node.js too, and log in before you restart the service: start `claude` and write `/login`.

```bash
npm install --global @anthropic-ai/claude-code
claude
```

Then put this line into `~/.config/gradina/env` and restart the service. With `codex`, or without the
line, Codex answers again after the next restart:

```bash
GRADINA_ASSISTANT=claude
```

The site never changes the assistant by itself. The new one does not know the conversation so far, and
the page says so at its first answer.

- An owner asks, and every other login reads the conversation. There is one for the whole site, and it
  is kept in the garden's file.
- „Попитай помощника“ at an entry with photos opens the chat for a question about it. When you send that
  question, the entry and its photos go to the service of the assistant, which is that of OpenAI for
  Codex and of Anthropic for Claude Code. The questions after it go on in the same conversation, so
  the photos can go there again with them. The site itself adds photos to no other question, but for any
  question the assistant can read the words of the journal.
- One question is answered at a time, within 3 minutes. The page may be closed meanwhile.
- The assistant has the instruction to tell you about a large change first and to make it only after you
  have written „да“. Nothing in the site enforces that, but every change can be taken back.
- Under each question stand the changes that the assistant has made for it, also when no answer came. An
  owner takes one back with „Върни“.
- The service may write to its data, its copies, `~/.codex` and `~/.claude`, where Codex and Claude Code
  have their logins and their conversations. When the folder of the assistant was missing at the start
  of the service, restart it after the login.
- When the page says that the login has ended, run `codex login`, or `claude` and then `/login`, on the
  computer of the site and ask again. When the allowance of your plan has ended, ask again once it is
  renewed. For every other question without an answer `journalctl --user -u gradina` tells why.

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
| `deploy/` | The installation as a service                                                 |

[AGENTS.md](AGENTS.md) has the rules for whoever changes the code.

## License

[Apache License 2.0](LICENSE)
