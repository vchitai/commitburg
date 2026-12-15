# Commitburg

See what you've built, as a 3D city. Commitburg replays the whole history of a Git repository:
every file goes up as a building, every top-level directory is a district, and every floor is
painted in the colour of the author who added it. Releases set off fireworks. Years of work
in 45 seconds.

![pocketbase replayed as a city](docs/city.jpg)

**[See it running: vchitai.github.io/commitburg](https://vchitai.github.io/commitburg/)**

**Status: first release, 0.1.0.** Replay, Kenney models, construction animation, shareable
links, image and video export, a one-command static site and a GitHub Action all work.
Not yet done: `city.yml` overrides, live mode. Frame costs are measured on one machine only.

## Try it

Needs Bun (checked with 1.2.23) and git.

```sh
bun install
bun run generate --repo /path/to/any/repo --out packages/viewer/public/city.json
bun run dev
```

No repository at hand? Use one of the prebuilt examples:

```sh
cp examples/pocketbase.city.json packages/viewer/public/city.json
bun run dev
```

The repository must have its full history. A shallow clone is refused with a message that
says how to fix it.

Space toggles play and pause. Drag to rotate, scroll to zoom, click a building to see its file.
The camera pulls back no further than shows the whole island with a rim of sea, and the place
it looks at stays in or just round the town: there is nothing out on the open water to find.

- **Find a file.** Type part of a name in the box at the top left (or press `/`), pick one, and the camera flies to its building and pins its name over it.
- **Names.** Each district carries the name of its directory. `N` or the Names button puts them away.
- **Which files have no test, or no doc.** Press "With a test" or "With a doc": source files with nothing paired to them turn red and the rest of the city is washed out. Press again, or Esc, to put the colours back. The pairing is a guess from names (see below), not measured coverage.
- **The strip above the timeline** shows how many files each stretch of the history changed, and where the years begin (months, for a history under a year and a half). The timeline runs by commit, so the strip shows how large commits were, not how many a month had.

### Without cloning this repository

Any repository can be looked at with Node 20 and git alone:

```sh
npx commitburg              # the repository in this folder
npx commitburg ../api       # another one
```

It builds the site in a temporary folder, serves it on localhost and opens the browser. Nothing leaves the machine. `bun run release:npm` writes the package to `npm-dist/`.

## Look at any public repository

Type `github.com/owner/project` into the box in the top-left panel, or open the page with
`?repo=owner/project`. A page with no `city.json` of its own opens on that box.

This is a **preview**, not a replay. It asks GitHub for the list of files as it is now (two
requests, no sign-in) and puts every building where it will stand. What it cannot know
without the history, it says so in the panel:

- heights are guessed from file sizes, at 32 bytes to a line;
- floors have no authors and are grey;
- the steps the city goes up in are directories in alphabetical order, source before tests
  and docs, not commits; there are no cars, no construction sites, no abandoned lots;
- GitHub allows a visitor sixty requests an hour, so about thirty repositories, and cuts the
  list short for repositories with more files than one answer holds (the panel says when).

A replay needs the history, and the history needs something that can run `git`: the command
below, or the action.

## Put a city on GitHub Pages

One command writes a complete static site (viewer, models, `city.json`, `badge.svg`):

```sh
bun run build:site --repo /path/to/repo --out site --url https://you.github.io/repo
bun run serve --repo /path/to/repo              # or look at it on localhost first
```

In CI, copy `examples/workflow.yml` into `.github/workflows/` (it uses `vchitai/commitburg@v1`). The action needs no Node setup
and no install step: `action/dist` holds the CLI as one file plus the prebuilt viewer. After
changing the code, run `bun run release:action` and commit `action/dist`.

Commit a `city-preview.png` to the root of your repository to replace the default link preview.

## Sharing

The Share button offers three things:

- **Copy link.** The address carries the commit, the camera and the speed
  (`#c=1520&cam=12,40,30,0,0,0&speed=4`), so whoever opens it sees the same moment from the same spot.
- **Save image.** A 1200 x 630 PNG of the current view, the size link previews use.
- **Record video.** Replays the whole history in 20 seconds with the camera circling, at 1280 x 720.
  The browser picks the container: MP4 where it can, WebM otherwise.

## How it reads

| You see | It means |
| --- | --- |
| A house | A source file under 150 lines. The roof colour is the language. |
| A tower of tinted storeys | A larger source file. Each storey carries the colour of the author whose commit added it. |
| Factory, containers | Infrastructure: Dockerfiles, CI, Makefiles, Terraform. |
| Tank, warehouse | Data: SQL and migrations. |
| Shop | Interfaces: proto, OpenAPI, GraphQL. |
| Solar panels | Any other config. |
| Park on a lot of its own | A doc matched to no single source file. If its name shares a word with some source file it stands on that file's street; only docs that match nothing are left in the `docs/` district. A short note is a planter under a tree, a long document a grove. |
| A patch of grass with a tree at a front corner of a lot | A doc about the file on that lot, wherever in the repository the doc lives. Up to two a lot. |
| Plain office block | Machine-written code: `*.pb.go`, mocks, snapshots, anything marked `linguist-generated` or carrying a "do not edit" header. One storey whatever its size, and no author colours. |
| Town hall on the central square | The root README. |
| One public building in the corner of each block | A root-level file that is not code, spread one per block so they do not crowd the centre. |
| Goods depot | A dependency manifest: `package.json`, `go.mod`, `Cargo.toml`. |
| Windmill, water tower | Build and compiler settings: `tsconfig.json`, `.goreleaser.yaml`. |
| A large traffic light and signs on a lot of their own | Linters and formatters: `.eslintrc`, `.editorconfig`. |
| Dumpster | `.gitignore` and friends. |
| Billboard | The licence. |
| A tan shed along the back of a lot | A test of the file on that lot, wherever in the repository the test lives. Up to three a lot. A street of houses with no sheds is untested code. |
| An old stone hall with a blue roof on a paved square | No single file. The district has passed another 100 buildings: a school (long and low) each time, a library (two storeys behind columns) every third time, a landmark with two towers every tenth. Counted per district, on lots of their own; sheds and gardens do not count. It comes down if the district shrinks back. |
| Yellow lot with barriers | Three or more commits in the last 30 days of replay time. |
| Grey lot, washed-out building | No commit for two years. |
| Cars driving between districts | One commit changed files in both districts. Each car pulls off the kerb beside a building the commit changed and drives to one it changed in the other district. Coloured by author. |
| Benches under a tree, or a fountain, on the corner of a block | No single file. The neighbourhood (up to four blocks) has built on 80% of its lots and less than 15% of them are parks, so it gets a public space on a civic corner no file is using: a fountain square from 40 buildings up, a pocket park below that. It goes again if the neighbourhood empties or a root-level file claims the corner. |
| A worker in a hard hat beside a building, for a couple of seconds | That file was just added, or grew a floor. |
| Fireworks over the town square | A tag was reached: a release. One display at a time: tags that follow within a second and a half get none of their own. |
| People walking round the blocks, birds circling, boats riding the swell | Nothing. They are there so the town looks lived in. About two people to three blocks, seventy at most. None of them casts a shadow, and with "reduce motion" set none of them appears. |
| Street lamps, small lights at crossings | Nothing. Street furniture. |
| Two or four blocks drawn as one, a tree-lined footpath where the road was | Nothing about the files. Neighbouring blocks of one district are joined here and there so the grid is not all squares. |
| Sun, clouds and the shade the clouds cast | Nothing. The clouds drift on the wind and each darkens the ground under it, up the sunbeam from its shadow. A cloud that would come between you and the town, seen from above, thins to nothing; its shadow still crosses. The sun is drawn lower than the light really comes from, on the same side, because the view cannot tilt up far enough to show it where it is. With "reduce motion" set the clouds stand still. Birds are drawn larger the further off you are, or they would be too small to see. |
| Woods, hills, mountains, beach, sea, boats | Nothing. The island is shaped once, from the land the city will have claimed by the end of the history. Woods are cleared block by block as the city builds on them. |

Tests and docs are paired with source files by name alone. A test first tries the source next
to it (`fee_rules_test.go` with `fee_rules.go`, then `fee.go`). After that a test or a doc goes
to the source file sharing two words of its name, or the whole name when that is one word:
`docs/specs/rounding-of-fee-rules.md` lands in the yard of `fee_rules.go`. Words that say
what kind of file it is (`test`, `spec`, `plan`, `design`, dates, version numbers) are ignored.
This is a guess from names, not coverage measured by running anything: it misses tests named
after behaviour rather than files, and it will pair a doc with a file that merely shares its
topic. The two figures in the panel, "With a test" and "With a doc", count source files with at
least one shed or garden under this rule. A file is paired once, when it is added, with what
stands at that moment; it does not move when a better match is added later. Set
`pairByName: false` to pair only a test with the source next to it, and `publicFiles: 0` for no
public buildings.

While the replay runs the camera goes to where the building is: the town is cut into squares two
blocks wide, each counts the buildings put up or raised in it over the last few seconds, and the
camera glides to the busiest and stays at least two and a half seconds before a busier one takes
it away. With nothing being built it pulls back to the whole city. Drag, zoom or pan and the
camera is yours until you press Play again. When the last commit has landed the camera pulls
back, turns once around the finished city in twelve seconds, and the name of the project comes
up. A video export keeps its own slow fly-around. With "reduce motion" set in the system, the
camera frames the whole city throughout and the name comes up without the turn.

Floor ownership follows commit history, not `git blame`: a floor belongs to whoever made the
file tall enough to need it, and floors come off from the top when the file shrinks.

## Layout

```
packages/
  core/        pure TypeScript, no DOM, no three.js
    classify   file -> kind of building
    tiers      line count -> tier and floors, with hysteresis
    layout     districts, superblocks, lots: append-only
    streets    which blocks are joined, where roads run, how cars get around
    amenities  which full neighbourhoods get a public space, and where
    sim        replays city.json commit by commit and emits render ops
    schedule   when each commit lands during playback
  generator/   CLI: git log -> city.json
  viewer/      Vite + three.js, draws the ops
    assets     loads Kenney GLBs, flattens them, marks the surfaces to repaint
    render     the table of which model stands for what, and where each piece goes
    streets    road tiles, footpaths, lamps and crossing lights
    scenery    the island: terrain mesh, sea, woods, boats
    sky        sun, sky, clouds and the shade under them
    pool       instanced copies of one model
scripts/
  check-city.ts  replay a city.json and report lot stability and timings
examples/        prebuilt city.json files
pages/           the project's own site; `node scripts/build-pages.mjs` puts it together with the viewer and the examples
```

The generator only records facts from Git. Every mapping rule lives in `core` and runs in
the viewer, so changing a rule never requires regenerating data.

## Checks

```sh
bun run test        # 268 tests: classification, tiers, land allocation, streets, pairing tests and docs, public spaces and buildings, previews from a file list, replay schedule, camera, drawing by regions, finding files, the timeline strip, island shape, git log parsing, site build
bun run typecheck
bun scripts/check-city.ts examples/pocketbase.city.json
```

Measured on three repositories (Node 22, one run each, cloud sandbox):

| Repository | Commits | Paths | city.json gzipped | Full replay | Buildings that changed lot |
| --- | ---: | ---: | ---: | ---: | ---: |
| sindresorhus/ky | 596 | 154 | 17 KB | 15 ms | 0 |
| gin-gonic/gin | 1,304 | 232 | 32 KB | 20 ms | 0 |
| pocketbase/pocketbase | 2,204 | 1,454 | 80 KB | 88 ms | 0 |

What a frame costs, measured in Chrome on an Apple M4 Pro at 2880 x 1800 by drawing the
finished city thirty times and waiting for the graphics card each time. These are
milliseconds to draw one frame, not frame rates seen on screen, and one machine only.

| City | Files | Whole city, standing still | Whole city, things moving | Close up, things moving |
| --- | --- | --- | --- | --- |
| payment service (private) | 2,745 | 5.5 | 6.2 | 5.0 |
| microsoft/vscode (preview) | 21,955 | 8.3 | 10.3 | 10.0 |

What keeps a city drawable, large or small:

- **Shadows are drawn again only when something that casts one changed**, and then at most
  twenty times a second. A city standing still pays for them once.
- **Above 6,000 files the city is drawn by regions** twelve blocks wide. A region further
  than 100 to 140 units from the camera is drawn with stand-ins: each model as a box in its
  own colours, ten triangles for a thousand, and lamp posts and traffic cones not at all.
  vscode drew 16.4 million triangles a frame before this and took 16.9 ms; drawn whole, it
  still would. Smaller cities are drawn whole as before: measured on the 2,745-file city,
  regions made a frame slower, because a draw call costs about as much as eight thousand
  triangles.
- **A smaller city is drawn whole, and its models change over together**: all the copies of a
  model become stand-ins once the nearest of them is further off than full models are drawn,
  and lamps, barriers, cones, benches and people are left out. To begin with that is 260 units,
  further than the camera can pull back from such a town, so nothing changes. It matters once
  the viewer has stepped down on a slow machine: a whole city of 2,745 files seen from 140
  units is 2.11 million triangles a frame in full, 1.73 million two steps down and 0.68 million
  at the last step. Before, those steps did nothing for a city under 6,000 files. Seen from
  close by nothing changes at any step: every copy is still drawn in full, on screen or off,
  because splitting the town to leave out what is off screen costs more draws than it saves.
- **When nothing is happening, thirty frames a second are drawn.** With the replay paused, the
  camera at rest and nothing being built, all that moves is scenery, and the viewer leaves out
  every other frame of a 60 Hz screen (three in four at 120 Hz). It is back to every frame on the
  next pointer move, key, or change. Measured: 28 frames drawn a second at rest, the screen's own
  rate while dragging or playing.
- **When the middle frame of the last ninety takes over 25 ms**, the viewer steps down and
  does not step back up: stand-ins nearer, then fewer pixels, then no shadows.

## Known gaps

- With one dominant author, every tower is the same colour. Demo repositories need several contributors.
- Tower pieces only have windows on one side; the other three walls are blank.
- Thresholds (tiers, construction, abandoned) are starting values, not tuned.
- Repositories with many small top-level directories still look sparse: each directory claims a
  whole superblock. Shrinking blocks from 6x6 to 4x4 lots raised gin from 16% to 31% of claimed
  lots in use and pocketbase from 51% to 65%. Letting small districts share a block is the real fix.
- The island is sized for the end of the history, so early in a replay a small town sits on a large island.
- A road between two joined blocks turns into a footpath once the second block is built, so during a replay a street can disappear.
- A large city is limited by draw calls, not triangles: vscode still takes some 600 for the main pass. Putting the stand-ins of every model into one mesh would remove most of them and is not done.
- Not measured: any machine but the one above, and frame rates as seen on screen.
- Scenery is not free: it adds about a quarter to the triangle count and some 20 draw calls (pocketbase 0.85 to 1.10 million triangles a frame, 88 to 110 calls).
- Pocket parks and fountain squares only use the one civic corner each block already reserves, about 5% of the land. Public buildings get the middle four lots of about one block in six, set aside as a district grows. No free CC0 pack has a school or a library in the City Kit style, so they are put together from Fantasy Town Kit wall and roof pieces and look older than the town around them.
- `city.yml` overrides and live mode are not built yet.
- Generated code is found by file name, by `linguist-generated`, and by a "do not edit" comment in the first five lines of the file at the tip of the branch. A generated file with none of these still becomes a tower.
- Video recorded in a headless software renderer comes out at about 3 frames a second. It has not been tried on a real GPU.
- Link previews show the default image until you commit your own `city-preview.png`.
- Generating pocketbase takes about 19 s, nearly all of it inside `git log` rename detection.

## How the colours work

Kenney packs paint every model from one shared palette image. Tinting a whole model by
multiplying turns grey walls olive, and repainting palette cells costs a texture and a draw
call per colour. Instead each model gets a per-vertex mask marking its roof or wall faces,
and a small shader patch swaps the palette colour there for the instance colour while keeping
the palette's own shading. pocketbase (811 buildings) draws in 64 calls, shadow pass included.

## Art

3D models by [Kenney](https://www.kenney.nl), CC0. See `packages/viewer/public/models/CREDITS.txt`.
The terrain and the sea are generated in the viewer; the trees and boats on them are Kenney models.

## Privacy

`city.json` contains every file path and author name in the history, and no email
addresses. Publishing it from a private repository reveals that repository's structure.

## Licence

MIT for the code.
