# Architecture

How Colonia is put together, for whoever touches the code next.

## Big picture

```
            +------------------------- browser only --------------------------+
            |                                                                 |
 index.html |  main.js -> App (app.js) ---- Renderer (render/*)  canvas       |
 or dist/   |               |  \-------- UI (ui/*)            DOM widgets    |
            |               |  \-------- Input (input/*)      mouse/touch/keys|
            |               |  \-------- Sfx, Music (audio/*) WebAudio       |
            +---------------|-------------------------------------------------+
                            v
            +-------------- runs anywhere (browser AND Node) ----------------+
            |  Game (core/game.js)                                           |
            |    map (world/map.js)      typed-array tile layers             |
            |    buildings: Map<id, Building>   walkers: Map<id, Walker>     |
            |    units: Map<id, Unit> (soldiers + raiders), projectiles      |
            |    city: plain object (money, ratings, trade, gods...)         |
            |    systems: sim/*.js       pure functions of (game, ...)       |
            |    events: EventBus  ---> UI/audio/renderer subscribe          |
            +-----------------------------------------------------------------+
```

The simulation never touches the DOM.
That single rule is what makes the headless tests (`tests/sim.test.mjs`), the balance simulator (`scripts/simulate.mjs`) and the live main-menu background all work.

## The main loop (`app.js`)

Each animation frame:

1. Add `dt * TICKS_PER_SECOND * speed` to an accumulator and run whole simulation ticks (capped at `MAX_TICKS_PER_FRAME` so a slow frame cannot snowball).
   An auto-pause stops the loop after the tick that asked for it (below).
2. Keyboard and edge scrolling.
   Edge scrolling waits for a real pointer move on the current map (`input.mouse.game`): a menu or modal that vanishes under a still cursor only sends `pointerenter`, and its position must not read as
   "at the screen edge".
3. Render.
   The leftover fraction of a tick (`alpha`) interpolates walker positions so they glide at 60 FPS even though the sim runs at 12 Hz at 1x.
   `TICKS_PER_SECOND` only sets the real-time pace: all balance is per tick and per day.
   Walkers and soldiers count the tiles they walk (`walked`, modulo `STRIDE_WRAP`), and the art swings their legs from that, so steps match ground speed at every game speed and freeze when paused.
4. Refresh UI widgets (HUD 4x/second, info panel ~1.4x/second, advisors every 1.5 s, the Empire map every frame while it is open).
5. Feed the frame's times to the performance readout (`render/perf.js PerfMeter`: the interval since the last frame and each stage's milliseconds) and to the WebGL back end's render scale (`tune()`, see
   "Composition, render scale and the performance readout").

**Auto-pause** (`ui/autoPause.js`, *Settings*): six switches (a fire, a scouted raid or Caesar's legions setting out, raiders or legions arriving, Caesar's request or call for troops, a collapse, an
outbreak of disease; only the arrival on by default), stored in `settings.autoPause` and read through `autoPauseSwitches()` so a switch missing from older stored settings takes its default.
The sim labels the messages of those events with a `kind` (`core/game.js message()`: `fire`, `scouted`, `legionMarch`, `raid`, `legion`, `request`, `troops`, `collapse`, `disease`); nothing in the sim
reads it, so `npm run sim` is unchanged by it.
A fire spreading from one already burning is cause `spread` in `igniteBuilding()` (it reads and burns as `fire`, unlabelled).
`App.onGameMessage()` pauses when `autoPauseFor(m, settings)` names a switch, only while `app.ticking` (inside step 1): a console command, a test fast-forwarding with `runDays()` and the menu's demo
city (never subscribed) do not pause.
The loop's guard is `this.game && this.paused`: the menu's demo city ticks whatever `paused` the last game left.
The sticky toast it pushes (`Messages.push` with `sticky`, level `pause`; newer toasts trim the oldest that is not sticky) carries the message's place, `empire` or an `open` function (the Imperial
advisor for Caesar's letters, the empire map for the legions setting out) for `openMessage()`, and the frame drops it once the game runs again.

**Building to building** (`ui/cycle.js`): `stepOfKind()` (the panel's arrows and `,` / `.`, the panel's *Next idle*) and `stepIdle()` (the `I` key, through `nextIdleFrom()`, and the Production
advisor's button, shown only while something is idle), by id within a kind and by `BUILDINGS` order across kinds, wrapping.
Idle is `buildingStatus()` red, or amber unless it is only understaffed (the status carries `understaffed: true`).
The panel asks the app (`App.buildingPlace()`) for its place among its kind, so `infoPanel.js` and `cycle.js` do not import each other; `App.goToBuilding()` glides there and opens the panel.

## The tick (`core/game.js`)

```
tick():
  time.advance()                          calendar, reports new day/month/year
  updateWalkers()                         movement + arrival logic (incl. ships
                                          and fishing boats: their waits end in
                                          boatAfterWait(), sim/fishing.js)
  updateMilitary()                        soldiers, raiders, wolves (sim/wildlife.js
                                          updateWolves), native villagers
                                          (sim/natives.js updateVillager), the
                                          fleet and raider ships (sim/navy.js),
                                          towers, missiles and fire pots
  updatePrefectFights()                   prefects on their rounds fight enemies
                                          within 2 tiles (sim/prefectFight.js)
  updateCriminals()                       prefects and soldiers catch criminals
                                          beside them; every 10 ticks prefects hunt
  for buildings whose phase == tick-of-day:
      kind-specific daily logic (house evolves, farm grows, market buys,
      shipyard builds or sends its spare boat, wharf carts its catch,
      navalia builds a liburnian, a garden's or statue's care steps
      down untended: sim/gardens.js updateCare, a monument's site
      pays and builds or a finished one runs its store, a work camp
      eats, sends its crew and carts: sim/monuments.js...)
      updateServiceSpawns()               roaming walkers
      updateLaborAccess()                 can it hire? (housing within 40 road tiles)
      updateRisk()                        fire / collapse
      updateDiseaseRisk()                 homes: disease risk, outbreaks
  updateQuake()                           an earthquake's cracks, a few tries a
                                          day (sim/events.js)
  on new day:   labor, no-road notices (once per building, after 8 days
                without a road; sim/roadAccess.js), water, desirability
                (if dirty), stats, the city's
                entertainment base and wine sources, goods use on day 8,
                immigration, emigration, fires spreading, sick homes
                (spreading, calling physicians, recovering), home moods
                (day 8), caravans and ships, raid progress (a raid by sea:
                its days from the landing; the warband breaking at its
                people's losses), gladiators turning during a revolt
                (sim/revolt.js revoltDaily), trips to the Campus and the Portus
                (sim/training.js updateDrill: recalls, time limits, then
                startTrips) and supply demand for barracks
                and the navalia, then Caesar's legions (sim/legion.js
                caesarDaily: the march and its reminders, the siege, its
                end, a new march) and
                the check for a city overrun (the only defeat), then wolf
                packs (sim/wildlife.js wildlifeDaily: a pack moving on,
                growing a wolf back, or gone), then the native villages
                (sim/natives.js nativesDaily: anger, attacks and their
                villagers, traders)
  on new month: food/goods consumption, the loan's instalment (sim/loans.js,
                first, so the debt check sees the treasury it emptied), wages &
                taxes, a finished monument's upkeep (sim/monuments.js), army pay (and a
                gladiators' revolt reaching its end month), the
                governor's salary (sim/governor.js, last, so it never makes
                debt), raid
                warnings (sim/military.js raidWarning: the rumour at 6
                months, the scouts at 3, by land or by sea, sim/navy.js
                seaRaidPlan, a month away at 1) and launch, city mood, home moods, religion, ratings
                (then the month's crime flag is cleared), city health (and
                last month's grouped outbreak message), Emperor requests,
                the province's events (sim/events.js eventsMonthly: a
                mission's scheduled ones due this month, then the month's
                random draw),
                distant battles (sim/battle.js battleMonthly: recalled
                troops coming home, a request, the march, riders carrying
                a recall, the battle, the way home), news of a partner's demand
                changing (sim/tradeDemand.js tradeMonthly), the Insane winter's
                farm notice, the goods book's month, the festival and games
                cooldowns, the count of recent gifts, history, the victory check
  on new year:  tribute, ledger rollover, the year's salary against the
                governor's rank (favor), trade quotas reset, the year's
                price news (sim/prices.js pricesNewYear: prices follow the
                date, so nothing changes here), crime and disease counts
  then, on a new day: the crime roll (last, so on the 1st it sees the new
                month's home moods and counts toward the new month)
```

Buildings get a `phase` (`id % TICKS_PER_DAY`) so their daily work is spread over the 20 ticks of a day instead of spiking at midnight.

## Data model

* **Map** (`world/map.js`): one `Uint8Array`/`Int32Array` per layer, index `y * w + x`.
  Persistent layers: terrain, variant, road, aqueduct, rubble, fixedRoad, wall (wall/gate), roadblock (on road tiles: `ROADBLOCK.PRESENT` plus the bits of the walker groups it lets through; missing in
  older saves, which load without any), bridgeLow (1 on a low bridge's `Road.BRIDGE` tiles; missing in older saves, whose bridges are all ship bridges).
  Derived layers (rebuilt, never saved): building ids, desirability, water coverage bits, road network ids, distance to water, **navigable** water (connected to the map edge; ships) with `navBody`
  (which navigable water a tile is, so warships and raider ships never leave theirs) plus `seaEntry`, both split at low bridges (`splitAtLowBridges()`: a low bridge's tiles leave both, and water joined
  only through them gets a number of its own; the part holding a body's first tile keeps its number, so with no low bridge nothing changes; `navWhole` and `fishWhole` keep the unsplit bodies), and
  **fishing water** (`fishBody`: every body of water of `FISH_BODY_MIN` tiles or more, labelled); all three closed (0) under a waterside building's rows on the water (`closeBuiltWater`, before the
  split, so a building and a low bridge closing a channel together split it too; the bodies' sizes, numbers, the sea entry and the grounds come from the terrain alone), worked out again whenever such a
  building comes or goes (`Game.waterwaysChanged`) and once more as a save loads, after its buildings are down; a boat on a route planned before one went up stops short of it and plans again, as at a
  new low bridge with its `fishingGrounds` (`computeFishing()`: from the terrain and the saved `variant` bytes only, no random draws, so every map stays as it was and old saves get grounds too).
* **Map generation** (`world/mapgen.js`): `generateMap({ width, height, seed, type, regions })`, a scenario's through `mapOptions(s.map)`.
  The same options always give the same map.
  `regions` (the last campaign step's maps) gathers the fields, woods and rocky hills each in a region of its own (`REGION_KINDS`): three centres a third of a turn apart on a ring (`REGION_RING` of the
  side from the middle), turned to keep them on land, each adding up to `REGION_BONUS` to its resource's noise within `REGION_RADIUS`, with `REGION_SHARES` of the land for each; the draws come from a
  stream of their own (`${seed}:...:regions`), so maps without regions are as they always were.
  `info.regions` holds the centres (not saved: a save stores the terrain).
* **Ruins** (`sim/ruins.js`): the rubble layer is only a flag; `game.ruins` maps a rubble tile to what stood there (a building name or a home's level name), why it fell (`RUIN_CAUSES`: fire, wrath,
  raidFire, riot, collapse, raid, raidWall, and legionFire, legion, legionWall for Caesar's legions) and the month and year.
  Every tile of a footprint shares one record, cleared tile by tile when the rubble is cleared or built over (`clearRuin`; an undo puts it back).
  Saves hold one entry per record with the tiles it still covers.
  Words only: the sim never reads it.
* **Building** (`sim/entities.js`): plain object.
  `b.def` is the static definition from `data/buildings.js`.
  Every building has a `turn` (0..3, quarter turns clockwise of its art, chosen with R as it is placed: `planAction(..., turn)`, `placedTurn()`; `turnRule()` says which turn themselves, the waterside
  buildings and the arch, which stay at 0; until the player presses R for the tool in hand (`Input.handTurned`, cleared by `setTool`), a building held with a road along exactly one side is turned to put
  its front there (`planAction(..., turn, { auto: true })` asks `roadTurn()`: `(roadSide - frontSide(type)) & 3`, the front being +y, the side `door(ctx, 'left')` draws on, but for `FRONT_SIDE`'s
  buildings with none; the plan's `autoTurned` says so, and R turns on from the ghost's turn); looks only but for the hippodrome; rubble's `site.turn` keeps it for Rebuild, and the lots a home falls
  back to or breaks into keep their home's).
  Kind-specific fields: `house` (tier = housing level 0-20, pop, pantry, service timers (`police`: days of police cover from a prefect), `entBoth` two-show visits, `devolveDays` bad days in a row,
  `merged` for a 2x2 block of single-tile homes; for crime: `mood` (null while empty), `moodReason`, `moodTarget`, `hungerStreak`, `criminal` 0/1/2; for disease: `diseaseRisk`, `sick` days left), a
  garden's or statue's `tendedDay` and `careStep` (sim/gardens.js), `noRoadDays`/`noRoadWarned` (days in a row without a road, and whether the one-time message went out), `stock`/`incoming` (storage,
  markets, workshops), `orders` (granaries and warehouses: per good `'accept'`, `'refuse'` or `'get'`), `emptying` (the Empty switch) and `orderNote` (what the last Get or Empty check found, for the
  panel), `shows` (venues; one count per kind in `SHOW_KINDS`, the hippodrome's races included), `hasWater`, `fertility`; waterside buildings (`sim/entities.js isWaterside`) stand out over the water:
  `waterRows` (1 for a 2x2, 2 for a 3x3, `waterRowsFor`; derived from the terrain as placed and as a save loads, `waterRowsSide`; 0 for one wholly on land from an older save) of their front rows on
  water tiles, the side they face `waterSide`, placement `sim/construction.js checkWaterRows` (the rows as they must lie, `overWaterFit`, then `waterRowsBlocked`: not the sea entry, a fishing ground, a
  boat, another's berth or a deployed squadron's spot, and never cutting the open water in two, `map.wouldCutWater`); shipyards and wharves: `mooring` (the water tile they use, cached; like a dock's
  `berth`, the tile just past the front nearest its middle, `shoreWaterAt`; one from an older save keeps its older rule's tile: right at the water's edge, `waterEdge`, or before that the first water
  found anywhere round it) and `waterSide` (for the art), a wharf's `boatId` and `catches`, a shipyard's `spareId`, `progress`, `boatsBuilt` and `stock`/`incoming` of timber; the fleet's buildings (out
  over the water, with `berth` and `waterSide` like a dock): a navalia's `stock`/`incoming` of timber, iron and linen, `progress`, `built` and `blocked`, a naval station's `rally`; a fort's or naval
  station's `service` (the Empire service switch, `sim/battle.js`); a triumphal arch's `axis` (0: its road runs along x, 1: along y; the arch's middle tiles are building tiles that keep `map.road`, the
  one place a road lies under a building).
  Houses change footprint as they grow and split; they keep their id (and the anchor tile) when they do.
* **Linked buildings** (the hippodrome, `span: 3` in `data/buildings.js`): Colonia's footprints are square, so the 15 x 5 hippodrome is three 5 x 5 buildings, the `hippodrome` itself (staff, walker,
  shows, fire and collapse, info panel; its `parts` list the others) and two `hippodrome_part` (no staff, never burn or collapse; `main` points back, `section` 1 or 2 picks their stretch of the track's
  art).
  Turned, the row runs along y (turns 1 and 3) and section 0, the rounded end, sits at whichever end the turn takes the art's start to (`spanLayout()`: the row's size and each section's top-left;
  `spanOrigin()`: the row's top-left from the main section's; every section has the hippodrome's turn and draws its stretch turned).
  `linkedGroup()` / `mainOf()` in `sim/entities.js`: `removeBuilding()` takes the whole group, `computeAccessRoad()` takes a road beside any section (`footprintRect()`), a roamer passing a section looks
  after the main one, flames beside a section heat it, a burned or collapsed section leaves rubble over all 75 tiles whose record rebuilds the hippodrome, `planAction()` previews all three
  (`items[k].part`, with their `type` and art `state`; `items[0].origin` is the whole row) and `applyPlan()` builds them as one (one cost, one undo).
  The info panel shows the main section for a click on any part.
* **Walker**: plain object with `kind` = `roamer` (wanders serving buildings), `carrier` (goes somewhere and comes back), `traveler` (goes somewhere and vanishes), `ship` (like a traveler, but its path
  runs over water instead of roads: merchant ships over navigable water, fishing boats over their own fishing water) or `criminal` (protester, thief, rioter: `sim/crime.js`, with `hp` and the `home` it
  came from).
  Movement is always "stand on tile (x,y), walk toward (tx,ty), progress 0..1".
  A walker with `offRoad` (rioters, and prefects chasing them or walking back from a chase) follows a path over open land (`landPath`: A* with roads cheaper and trees dearer) and only plans again when a
  building or wall appears on it; `held` > 0 freezes a walker for a tick (a prefect and a criminal in a struggle).
* **Unit** (`sim/units.js`): soldiers and raiders (and a native village's villagers, side `native`) are not walkers.
  They move freely over open land in continuous tile coordinates (tile centers at .5), fight, and are drawn live by `render/militaryArt.js`.
  `px/py` keep the previous tick's position so the renderer can interpolate.
  Ships of war are units too, with `naval` in `data/units.js` (`sim/navy.js`, drawn by `render/shipArt.js`): a liburnian has its `station` and berth `slot` (and a `ramCooldown`), a raider ship its
  `invasion`, `crew` (the warriors still aboard), fire `pots` and `waitTicks` before it sets out; both follow water routes (`path` over their `navBody`).
  `updateMilitary()` sorts them out of the land lists, so soldiers, raiders, towers and the crime code never see a ship, and runs them in `updateNavy()`.
  A Roman unit is `trained` or not (`sim/training.js`), and a new liburnian on its way to the Portus has `drill` (its id) and `drillDay`, and moored there training `trainLeft`; a soldier on a trip from
  his fort to the Campus has the same, and `trainWait` (a soldier's trip in a save before version 28 is ended as it loads: `upgradeSoldierTripsV27`).
  Nobody is left inside a building placed over him: `applyPlan` (`sim/construction.js`) hands the tiles it built on (buildings and walls) to `makeRoom()` (`sim/makeRoom.js`), which moves each land unit
  standing there (and each off-road walker) to the nearest tile it may stand on.
  One sent to a distant battle (`sim/battle.js`) has `away` and `awayTick` while it walks (or sails) out; at the edge it leaves `game.units` and its record (the unit as plain data) travels in
  `military.battle.sent.men` / `.ships` (or, recalled and turned back, in a `military.recalls` entry) until it comes home and is put back with the same id.
  Caesar's legionaries (`imperial`, `sim/legion.js`) are enemy units with `legion` (their army's id, never an `invasion`) and `waitTicks` (their turn at the entrance), so raids and legions keep separate
  counts.
  A unit's `side` is `rome`, `enemy` (raiders of every people, Caesar's men, rebel gladiators with `revolt`), `wild` (wolves, with `pack` and `prey`, a walker's id) or `native` (native villagers,
  `attacking` while their village is at war); `hostileToRome(u)` (`sim/combat.js`) is the one rule soldiers, towers and prefects fight by, and only side `enemy` holds up a victory or the peace rating.
* **Reservations**: a cart on its way reserves room at its target (`incoming`; a Get cart reserves room at its own building, from the moment it sets off, for what it will bring back), settlers reserve
  beds (`house.incoming`), performers reserve a venue slot.
  `killWalker()` always releases them, so storage never overfills and houses never overbook.

Everything is serializable JSON, see `core/save.js`.
Map layers are PackBits run-length coded then base64 (`"pb:..."`, or plain base64 when that is smaller) and walker/soldier paths are packed as 16-bit tile indices (`"u16:..."`; maps are at most
256x256, so every index fits).
The save format is versioned (`SAVE_VERSION`, currently 33: 33 games and races (`city.games`: each kind's lift to the city mood, its cooldown and how many were held; `upgradeGamesV32()` starts an
older save with none held); 32 marble as a home good from the Marble Villa up (homes and markets hold it; `upgradeMarbleV31()` gives an older save's Peristyle Villas and better six months of it); 31
monuments (a monument's `mon`, a work camp's `camp`, a camp cart's `campClaim` and its reservation at the site; the ledger's `monuments` row, which `upgradeMonumentsV30()` gives an older save's
ledgers at 0; a hand-edited monument or camp record missing a part gets a fresh one); 30 waterside buildings stand out over the water (a building's front rows on water tiles, closed to boats;
`waterRows` derived from the terrain as it loads, so an older save, whose waterside buildings all stand wholly on land, needs no step: they keep their berths and look; the version moves so an older
game refuses a newer save); 29 soldiers at rest go to train (a soldier's trip to the Campus; `upgradeSoldierTripsV28()` sends an older save's soldier on a trip home untrained); 28 a prefect fights one
burning building at a time (each `fires[]` entry is `[tile, days, fire]`, the fire being the burned building's id; a prefect at a fire waits with `afterWait` `douse`); `upgradeFireGroupsV27()` ties an
older save's burning tiles together by the ruin record they share; 27 festivals cost goods and the gods mind being forgotten (each god's `monthsSinceFestival` and `festivalsHeld`);
`upgradeFestivalsV26()` starts an older save's gods on a fresh year, none held; 26 gardens and statues fade untended (each one's `tendedDay` and `careStep`); `upgradeGardensV25()` gives an older
save's every one full care, last tended the day it loads, and a step out of range (a hand edit) loads as tended; 25 numbered forts (each fort's `number`; `upgradeFortNumbersV24()` numbers an older
save's forts in id order); 24 the sandbox's events, a switch each (`upgradeEventSwitchesV23()`); 23 events, raiders' peoples, wolves, low bridges and native villages (`upgradeEventsV22()`); 22
buildings turn (`upgradeTurnsV21()`); 21 trade by partner (each trade route's `off`, the goods switched off with that partner, `sim/tradeSwitches.js`); `upgradeTradeSwitchesV20()` gives an older
save's routes an empty `off`, every switch on; 20 horses live at the Horse Ranch (a ranch's `incoming`; a new warehouse's `stock`, `incoming` and `orders` have no horses); `upgradeHorsesV19()` moves
an older save's warehouse horses to ranches with room, lowest ids first, and leaves what does not fit at its warehouse, whose supply cart takes it on to a barracks that needs it or a ranch with room
(an upgraded warehouse keeps a horses entry in `stock` and `incoming`, at 0 once empty, for the old save's carts still on the road, but no order); 17 shipyards hold timber (`stock.timber`,
`incoming.timber`); `upgradeShipyardTimberV16()` gives a yard with a boat started (progress above 0) the 100 timber it is built from and the others none, so nothing stalls mid-build (16 is another
change's); 15 the staged warnings (`military.warnStage`, `warned.noShore`, `military.caesar.noticeStage`, a message's `empire`); `upgradeWarningsV14()` counts every stage whose moment has passed as
given, from the save's own timers (a raid scouted: 2, or 3 a month out; one not scouted 6 months out or less, in a town of `RAID_MIN_POP`: 1; the legions by `noticeStageFor(countdown)`), so nothing is
posted on load or late; 14 Caesar's legions, distant battles and triumphal arches (`military.caesar`, `military.battle`, `military.battles`, `city.archesEarned`, forts' and stations' `service`, units'
`legion`, `waitTicks`, `away`, `awayTick`, an arch's `axis`); `upgradeEmpireV13()` gives an older save no legions coming, no battle, no arches and every switch off, starts `stats.peakPopulation` again
at today's population (a city that had shrunk before the overrun rule existed is not lost to the first raid after loading), and a city saved at favor 0 plays on (the legions set out the next day); 13
the governor (`city.governor`: `rank`, `salaryRank`, `savings`, `paidThisYear`; `city.gifts`: `recent`, `monthsSince`, `sent`, in place of `city.giftCooldown`; 12 is another change's);
`upgradeGovernorV12()` gives an older save the mission's rank (a sandbox the middle one) at its own rate, no savings, the salary counted as paid for the months of the year already gone, and a gift
still in the old six-month wait counted as one gift sent that long ago; 11 sea raids and the fleet (`military.seaRaids`, the switch; `navalDemand`; ship counts in `stats`; navalia, naval stations,
liburnians and raider ships; an invasion's `sea`, `landing`, `landed`, `landedDay`; `upgradeNavyV10()` turns the switch on for older saves, adds the counts at 0, and leaves a raid the scouts already
saw a raid by land); 10 the cloth industry (flax, linen and clothing; `upgradeClothV9()` gives older saves clothing at 0 in every market, the three goods at 0 in every warehouse and dock and a trade
setting each, and every home clothing at 0 but Tenements and better, which start with `CLOTHING_GRACE_MONTHS` (3) of it so a loaded city has time to build the chain); 9 fish (a fifth food), shipyards,
wharves and their boats, and the hippodrome; `upgradeFishV8()` gives older saves fish at 0 in every food list and a fish trade setting, hippodrome access and shows at 0; 8 ships waiting at the dock
while dock workers carry goods both ways; 2 added the military, 3 the packing, 4 the 20-level housing ladder, 5 home mood and crime, 6 disease, 7 granary and warehouse orders, ruins (older saves load
with rubble that has no record) and the original's five gods, 8 ships that wait at the dock (a moored ship's `unload`, `wants`, running `deal`, `mooredTick` and crane, a dock worker's export `claim`);
`upgradeGodsV6()` runs first, on the raw data before anything is built from it, and renames Jupiter to Mercury and Vesta to Venus everywhere a god's key is stored (`city.gods`, the two temple types,
every home's `religion`, priests' `god`, a sandbox scenario's unlock list), since the loader skips buildings of an unknown type; then `upgradeV4()` gives version 4 homes the crime fields,
`upgradeV5()` gives version 4 and 5 homes the disease fields, and `upgradeOrdersV6()` turns older storage's `accept` flags into `orders` (Accept or Refuse, Empty off), `upgradeShipsV7()` gives a ship
moored in a version 7 save (which traded everything on arrival and was logged then) nothing left to trade, so it casts off on the first tick without a second log entry (goods on a quay stay and are
carted on), and the Game constructor fills in `city.crime`, `city.health`, any god a save lacks and `city.venusBoost`).
Until 1.0 a release may refuse older saves (`MIN_SAVE_VERSION`, now 4), always with a readable message; fields added within a version get fresh defaults when missing.
Campaign saves store only the mission id plus `difficulty`, so they load with the mission as it is now (its goals, demand and partners; `addNewPartners()` gives a partner the mission has gained since
the save was made its route, closed); sandbox saves store their whole scenario.

**Difficulty** (`data/difficulty.js`) is one table of levers per level (funds, risk, production, winter farm growth, immigration, mood, raid size/interval, raider strength, the Emperor's request
size/interval/deadline, crime, disease, the favor bands that send Caesar's legions home or halt them, `legionHome` and `legionHalt`, in points, and a monument's upkeep `monumentUpkeep` and Insane's
`monumentRaze`).
`Game` looks the level up once (`game.difficulty`, from `scenario.difficulty`) and each system reads its own lever; campaign missions get a level through `withDifficulty()` (`data/scenarios.js`),
which also scales their funds.

## The genre mechanics, where they live

| Mechanic | File | Short version |
|---|---|---|
| Service coverage | `sim/services.js` | Roamers set per-house access timers (96 days; tax registration 48) on buildings within 2 tiles of each step. An entertainer from a venue with both kinds of show booked also sets that venue's `entBoth` timer. |
| Roaming | `sim/movement.js` | Never reverse, prefer straight, avoid recently walked tiles, stay within 13 tiles of home; the street weights are worked out only at a junction (with one way on, it is taken whatever it weighs, and the dice are thrown all the same); prefects and engineers weigh each way by the worst fire or collapse risk along it, to the next junction (`streetRisk`, up to 11 times as much at the threshold); every other service roamer weighs it by the neediest home along it (`homeNeed`: how far his access timer has run down, or for a market vendor how short its pantry is of what his market has, `sim/vendorNeed.js` `vendorNeed`), looking past junctions over every road within 8 steps, a home k steps on counting 1 - k/16 of its need and a home more than 13 tiles from his building nothing (`streetNeed`, up to 41 times as much: `SERVICE_PULL`); prefects, engineers, priests, tax collectors, barbers, physicians and bath attendants start their next round as the last one heads home (`sim/services.js` `OVERLAP_ROUNDS`); never step onto a roadblock (`map.roadblock`) that does not let the walker's group through (`data/walkers.js` `ROADBLOCK_GROUPS`). Walkers following a path (to a destination or home) ignore roadblocks. |
| House levels | `sim/housing.js`, `data/housing.js` | 20 levels. Up one level at once when the next level's needs and the current level's `up` desirability are met; down one after `game.difficulty.devolveDays` bad days in a row. Four single-tile homes of a level may join a 2x2 block, as any corner of it, laid from the west and north end of each run so no home is stranded (`tryJoinBlock`; 1 square in 5 stays four homes, `blockTile`); homes grow into 2x2 / 3x3 / 4x4 at 11 / 15 / 19 (homes of their level or lower, then clear land, then gardens; partly covered homes break up) and split when they fall back, keeping a corner with a road in reach (pieces with no road stay vacant lots). Residents over capacity leave as homeless. |
| Entertainment | `sim/entertainment.js`, `sim/housing.js` | A home's score = the city-wide base (0-20 from the three seat kinds' coverage over the population, daily; a working hippodrome adds 100% coverage to the sum, still over `ENT_SEAT_KINDS` 3, so up to `ENT_BASE_MAX` 26; then a staffed Great Arena adds a flat `ARENA_ENT_BONUS` 5 after the cap, once however many, as `seatCoverage().arena`: up to 31) + points for each venue visited (+ a bonus when it had both kinds of show; the hippodrome's charioteer 30). A venue sends its walker only while staffed and booked; the chariot maker books the hippodrome's races (`racesRunning()`, which also lifts the prosperity target by `HIPPODROME_PROSPERITY`). A building's own `roam` (the Great Arena: 52) overrides its walker type's round when `updateServiceSpawns` starts it. |
| Games and races | `sim/games.js`, `data/games.js`, `ui/gamesInfo.js` | Ludi at a Great Arena, Circenses at the hippodrome. `holdGames(game, kind, venueId)` checks `gamesBlocked` (the kind's cooldown, then the venue: staffed and `venueActive`, then money) before it takes anything, books the cost under the ledger's `festivals` row, sets `city.games[kind].boost` to the kind's `mood` (not added to what is left) and its `cooldown`. `computeSentiment` lists each boost still felt as its own factor (`games`, `races`) via `gamesMood`, then `fadeGames` keeps `GAMES_FADE` of it (dropped under 0.5); `gamesMonth` (in `onMonth`, beside the festival cooldown) counts the cooldowns down. Saved as `city.games` (version 32). The balance sim's `--games` holds both whenever it can (`holdDemoGames`). |
| Fishing | `sim/fishing.js`, `world/map.js` | Shipyard: progress by staffing x production, a boat every `SHIPYARD_BOAT_DAYS`, only while it holds `SHIPYARD_BOAT_TIMBER` (100) timber, used at launch (Colonia's own rule; logged as used). Timber comes in the workshops' delivery tier (`storage.js` `rawRoomCap`/`rawHasRoom`: producer carts, dock wagons and `updateWarehouseSupply`, nearest first), up to the yard's `inputCap` (200); the boat waits as the yard's spare until the nearest staffed boatless wharf on its water (by water route) takes it (ownership moves to the wharf, so it sinks with it). Wharf's boat: moored for (1.02 - staffing) x `BOAT_WAIT_DAYS` (not with no staff, not while the wharf holds `WHARF_FULL`), to the nearest ground by water, `FISH_DAYS` / production fishing, home, `FISH_CATCH` landed; the wharf ships it like a farm (`shipOutput`). Neptune's wrath: `sinkFishingBoats()`. Guards that keep a city with no fish exactly as before: market buyers want fish only when some storage holds it (and clothing likewise, wanted by Tenements long before a city makes any; the Emperor asks for flax, linen or clothing only while a building that makes it stands, so a city without the cloth industry draws its requests as before), Mercury gives `LAND_FOODS`, the Emperor asks for fish only while a wharf works, the capacity model leaves wharves out. |
| Immigration | `sim/population.js` | Mood >= 30 and free beds on the entrance's road network; groups walk in from the map edge. Past a 70-tile trip they ride a mule, up to 2x faster (big maps). |
| Labor | `sim/labor.js` | 32% of plebeians work; priorities first, then proportional shares. |
| Water | `sim/water.js` | Reservoir next to water fills; aqueducts flood-fill to more reservoirs; piped area feeds fountains/baths. |
| Desirability | `sim/desirability.js` | Every building radiates `[value, step, stepSize, range]`, times `desScale(b)` (a residence's staffing, a garden's or statue's care); terrain adds waterfront/tree bonuses. Worked out only when `dirty.des` is set: a map edit, a residence's staffing changing, a decoration's care step changing. The terrain, plaza and rubble layer is cached per map and rebuilt only when a copy of those layers differs from the live ones (about 25 code paths write them, so a compare is the one signal that sees every write; v0.30.6), the buildings' radiation is added on top each pass. |
| Gardens and statues | `sim/gardens.js` | Colonia's own: the four `tended` decorations keep `tendedDay` (a gardener's last visit) and `careStep`, an index into `CONFIG.CARE_LEVELS` (100, 80, 60, 40, 25%): full for `CARE_GRACE_DAYS` (16), then a step every `CARE_STEP_DAYS` / `difficulty.careFade` days (20 at Normal) to the floor. `updateCare` (daily, on its phase) and `tendDecoration` (the Topiarius's `tend` effect) set the step and mark `dirty.des` only when it changes. Only where the Topiaria is unlocked (`careApplies`); elsewhere the step stays 0. Gardeners overlap their rounds like engineers and are pulled at junctions by `careNeed` (0 to 1 over the month of grace) through `streetNeed`. |
| Home mood | `sim/mood.js` | For crime only. Twice a month each home moves at most `MOOD_STEP` toward city mood + hunger streak + food variety + envy (the poorest levels in a rich city) + desirability + untaxed, and records its worst trouble. |
| Crime | `sim/crime.js`, `data/crime.js` | Daily from 300 people (off in missions with `crime: false`): the lowest-mood home that can still produce something; the chance falls on one line with city mood, x `difficulty.crime`, halved by police cover (a prefect within `POLICE_DAYS`). A protester stands about 4 days; a thief walks to a Forum/Senate (else a market) and steals on arrival (never more than the treasury holds); a riot burns its home and sends a mob overland at the most prized building within 40 tiles (`RIOT_TARGETS`), else the nearest listed one it can reach (`nearestReachableRiotTarget`, a search over open land), burning what it passes, for at most `RIOTER_MAX_DAYS`. Prefects and soldiers beside a criminal catch him; roaming prefects hunt thieves and rioters within 30 tiles, and one they cannot reach is skipped for `HUNT_RETRY_TICKS` (`walker.noChase`) while they keep their patrol. A family moving into an empty home starts at the city mood with a clean record (`newHousehold`); split-off homes keep their families' mood and record, joined homes the worst flag. Counts per year in `city.crime`. |
| Health and disease | `sim/disease.js`, `data/disease.js` | Each occupied home's health score (level up to 10, medicus/hospital 30/40/50, baths 15, barber 10, fountain water 10, 10 per food, at most 40 when hungry) sets how fast it builds `diseaseRisk` (x crowding, x `difficulty.disease`, halved in a staffed hospital's reach), daily on its own tick after fire risk, from 200 people (off in missions with `disease: false`). A physician's visit (the `clinic` effect in `sim/services.js`) resets it and cures. At `DISEASE_THRESHOLD` a 25% daily chance of an outbreak: a share of the residents die, the rest are `sick` for `SICK_DAYS` (no moving up: `updateHouse`; no settlers: `updateImmigration`, `seekHome`, `settlerArrive`; never taken over by a growing home). `updateSickHomes` (daily) heats the homes touching a sick one and rolls once per neighbor; `dispatchPhysician` sends a physician on his rounds, else one from a staffed medicus (`toSick`, then `treat` and `nextSick`), like `dispatchPrefect`. City health (`city.health.value`) moves `HEALTH_STEP` a month toward the residents' average score; shown only. One outbreak message a month, the rest grouped. Counts per year in `city.health`. |
| Fire/collapse | `sim/risk.js` | Daily risk growth at each building's rates (`riskRates`: a home's level, else its `fire`/`damage` data; 0 = never, which the info panel, the risk overlays and raiders also ask); prefects/engineers reset it; burning ruins heat the buildings beside them and may set them alight (once a day per building, `FIRE_HEAT_PER_DAY`, `FIRE_SPREAD_CHANCE`). A building's burning tiles are one fire (`game.fireGroups`: tile -> the burned building's id, `fireOf`); a prefect fights one fire at a time, standing at it `PREFECT_DOUSE_TICKS` (walker state `extinguish`, `afterWait` `douse`), then takes the next within `PREFECT_DOUSE_REACH` that no other prefect is fighting, then the nearest elsewhere; `dispatchPrefect` calls one prefect for each burning building, a prefecture sending no fresh one while `PREFECT_FIRE_CREW` of its own are on fire duty. |
| Food & goods | `sim/production.js`, `sim/market.js`, `sim/storage.js`, `sim/storageOrders.js` | Producer -> cart -> workshop/granary/warehouse -> market buyer -> market vendor -> house pantry. What a cart does with a good follows its `kind` in `data/goods.js`: a `raw` good goes to a workshop whose recipe uses it first, and warehouses forward `RAW_TYPES` to workshops running low. Linen is `raw` for that reason although a workshop makes it, so the cloth chain (Linarium (flax field) -> Textrinum (linen weaver) -> Taberna Vestiaria (clothing maker) -> warehouse) needs no code of its own. Storage orders (Accept, Refuse, Get per good, and Empty) only steer deliveries in; `updateStorage()` sends a granary's or warehouse's one cart a day: Empty, else Get (a `'collect'` cart walks out empty and brings the load home), else a warehouse's routine supply. Get never takes from storage on Get for that good. |
| Money | `sim/economy.js`, `sim/loans.js` | Monthly wages and taxes (only houses a tax collector visited), yearly tribute; loans from Rome and their monthly repayments (right after wages and taxes). `romeWage(game)`: what Rome pays (`city.romeWage`, `CONFIG.BASE_WAGE` until an event moves it), read by the mood's wages factor, prosperity, the Labor advisor and walker talk. |
| Advisors' coverage | `sim/coverage.js`, `ui/coverageInfo.js`, `data/advisors.js` | Not a system: read-only reports for the Health, Education and Entertainment advisors (`healthReport`, `educationReport`, `entertainmentReport`) and the Overview's crime line (`crimeNow`). Per building type: built, staffed, working, reach (residents with the access timer, or in a hospital's area), and need / served (residents of homes whose next level asks for it, and of those, the ones that have it). Venue seats come from `seatCoverage` (`sim/entertainment.js`, the same function the daily base uses). The advice picks are pure functions of those tallies (`pickHealthAdvice`, `pickEducationAdvice`, `pickEntertainmentAdvice`, `venueNeedingShows`); `ui/coverageInfo.js` words them and `data/advisors.js` holds the twelve coverage words and the health verdicts. Reading them changes no state and draws no random numbers (tested). |
| Goods book | `sim/goodsLedger.js` | Bookkeeping only: per good, units made, used, imported and exported this month (and `built`, the part of `used` built into a monument, sim/monuments.js) (`city.goodsFlow`), last month's in `city.goodsFlowLast` for the Production advisor (`ui/production.js`). |
| Bridges | `sim/bridges.js`, `sim/construction.js` `planBridge` | Two tools: `bridge` (the ship bridge, 100 Dn a water tile, 3 to 16 tiles; boats sail under it, as every bridge did before) and `low_bridge` (40 Dn, 1 to 16, `unlockWith: 'bridge'`; sets `map.bridgeLow`). Both are `Road.BRIDGE`, so walkers, soldiers, raiders and the crime and military code never tell them apart. Building, clearing or undoing a low bridge runs `refreshWaterways()` (liburnians it cuts off from their station go to one on their side with room, or are laid up: `navy.js rehomeShips`): `map.computeWaterways()`, then berths and moorings on a new low bridge are found again, the squadrons' spots dropped, and every naval unit's `body` and fishing boat's `body` set to the part of the water it is on. Merchant ships route by `shipPath()` (`sim/berths.js`: navigable and not low); warships and raider ships and fishing boats by their split `navBody`/`fishBody`. A boat on a fixed route that meets a low bridge built since (`walkers.js` for walkers, `navy.js followWaterPath` returning `'blocked'`) plans again: `boatBlocked()` (a merchant ship tries its dock, else `shipLeave`), `fishingBoatBlocked()` (another ground on its side, else home, else lost), a raider ship lands its crew near itself (`landCrew(..., stopped)`) or leaves. `lowBridgeCuts()` lists the docks, stations, navalia, portus and wharves a planned low bridge would cut off (the plan's warnings); `cutOffNote()` is the panel's line. No low bridge on the sea entry tile or over a boat (`boatTiles()`), and the two kinds never share a tile. |
| Monuments | `sim/monuments.js`, `sim/monumentEffects.js`, `data/monuments.js`, `ui/monumentInfo.js` | Built once as machinery for every great work (Nova Roma's palace later is new data: its stage table, its `size`, a `campRule`). A monument is a building of kind `monument` (`def.mon`: its key in `MONUMENT_TYPES`; a Fanum's god is `def.deity`, never `god`, so no system counts a site as a temple) holding `b.mon`: `stage` (0-based; `stages.length` is finished), `work`, `got` and `way` per good (delivered, and reserved by carts on the road: `w.reserve.mon`, released in `releaseReservation`), `paid`, `halted`, `store`, `sacked`, `wasOpen`. **One per city**: `monumentRefused()` (from `checkBuilding`, and the sidebar to grey the others out) finds it by `cityMonument()` (cached against `map.revision`, so the per-home effect questions cost nothing in a city without one); also refused when a stage's good can be neither made nor bought (`goodObtainable`). **Unlocks** are a rule, not a list (`monumentAllowed`, asked by `Game.isUnlocked` for kinds `monument` and `work_camp`): campaign step >= `fromStep` (6; the Pantheum 8), a Fanum's god's temple unlocked, the Pharus a sea partner and `map.seaEntry`, the Mansio Magna two land partners; `ALL_KEYS` (`data/scenarios.js`) leaves them out, so no mission list nor the capacity model counts them. Placing pays `place` + stage 1's `money` (`def.cost`); later stages pay as they start (`updateMonument`, else the site waits while carts haul). **The site, daily** on its phase (`updateMonument`): pay, then work += sum over at most `CAMP.perSite` camps with their crew on it of `min(1, efficiency) x camp.factor`, capped at `stage.work x goodsShare` (the least-delivered good's share); every good in and the work done: `advanceStage` (message, `dirty.des`, `map.touch` for the art) or `finish` (favor +`DONE_FAVOR`, `festivalBoost` +`DONE_MOOD`, `b.hp` to the finished hit points). **A work camp** (kind `work_camp`, `b.camp`), daily (`updateWorkCamp`): eats from its larder, water from `WaterBits.WELL | FOUNTAIN` on its tiles, its factor by `supplyRule` (`halfPace`: 1, 0.5 short of one, 0 short of both; `stopAfterMonth` for later), its buyer (state `campFood`, a `buyer` walker) to a granary under `CAMP.larderLow`, its crew (`updateCrew`: one `builders` walker, state `crewOut` to the site, then `crew.state` `site` for `CAMP.shift` days with no walker, then `return` home and `CAMP.rest`), and its carts (`dispatchCarts`: up to `campCarts()` by staffing; every other day at half pace; `planCartTrip`: the good with the lowest (got + way) / need of those a staffed warehouse on its roads holds `CAMP.minStock` of after the camps' unpicked claims (`campClaims`, read off the walkers' `campClaim`), from the warehouse with the lowest road distance - 4 x loads held, one on Get last; state `campFetch`, then `campHaul` to the site, booked `used` and `built` in the goods book; a site gone sends the load to storage, `cartToStorage`). `removeBuilding` lets a camp's loaded cart drive on. **Finished**: works while `closedReason()` is null (not sacked, `efficiency >= OPEN_STAFF`, a store-using one's `store > 0`, the Thermae's `hasWater`); its own store cart (state `monSupply`) under half; `monumentsMonthly` (after `monthlyEconomy`) charges `upkeep x difficulty.monumentUpkeep` to the ledger's `monuments` row. **Effects** are asked of `sim/monumentEffects.js` (`openOf`, `fanumOf`, `openMonument`, `monumentStands`; data only, no sim imports) by each system: `religion.js` (`templeCounts`, the mood floor, the blessing wait, no jealousy and no neglect with the Pantheum), `tradeDemand.js` (`tradeBoost`, `partnerBuys`, `partnerSells`: a quarter more, to 100), `trade.js` (a caravan's 1,200), `events.js` (`haltDays`, Neptune's 32 days), `fishing.js` (the catch, `boatSpeed`), `water.js` (the reach), `disease.js` (`monumentHealth`, the risk), `housing.js` (goods use, devolve days), `mood.js`, `population.js` (the Thermae's factor), `desirability.js` (a site's `SITE_DES`, Venus's decorations), `ratings.js` (culture, the Basilica's prosperity, Mars's peace), `economy.js` and `services.js` (the Basilica's taxes and registration), `crime.js`, `units.js` (`enemyPower` for Rome under Mars), `military.js` (`raidSize`), `legion.js`, `production.js`, `fame.js`. **Raids**: `damageBuilding` (`sim/damage.js`) at 0 hit points calls `monumentStruck` after the loss is counted: a site `setBack` (work x 0.5, each good less a quarter rounded down, hit points refilled), a finished one `sacked` (closed until `militaryDaily` patches it back to full); with `difficulty.monumentRaze` (Insane) it returns false and the building collapses into rubble like any other. Fire 0 and damage 0 in the data; rioters spare kind `monument` (`RIOT_SPARED_KINDS`); a quake's cracks pass under one (`startQuake`'s `keep`, `crackTry`). |
| Hall of Fame | `sim/fame.js`, `ui/hallOfFame.js`, `app.js` `recordFame` | Not the sim's: nothing in a tick reads it. `winOf(game)` at a campaign victory (null for the sandbox): the ratings, people against the goal, game years against `paceYears`, the difficulty, distant battles won (`military.battles.won`) and raids repelled (`military.stats.repelled`); a console `win` (`city.flags.consoleWin`) or a city ever built with free building (`city.flags.freeBuilt`) is not scored; `winScore()` is the formula (`FAME_MULT`, `FAME_BATTLE`, `FAME_RAID`). `recordWin()` keeps each mission's best, the `FAME_TOP` (10) best wins one a mission, and the career (`careerScore()`: the best win at each step plus `FAME_CAESAR` once the last step is won). Stored by `app.js` as `${STORAGE_PREFIX}fame` beside `progress`, read through `cleanFame()` so junk loads as an empty hall; never in a save. `app.lastWin` feeds the victory screen's lines. |
| Trade | `sim/trade.js` | Open routes; land partners send caravans to a warehouse, sea partners send ships to a Dock, where a ship waits while it trades: its manifest is fixed on mooring, a crane lands imports on the quay (paid as they land), the Dock's 1 to 3 workers (by staffing) cart quay goods to storage and fetch exports from staffed warehouses within `DOCK_REACH` road tiles (claims keep every good at its export level; paid when handed aboard), and the ship casts off when both sides are done, at `SHIP_MAX_STAY_DAYS`, or when the Dock is lost; one trade-log entry a visit; every payment at the partner's own price this year (`tradePrice`, `sim/prices.js`); per-good import/export levels and yearly caps (what a partner buys: the demand in force, `sim/tradeDemand.js`; a far quiet route's traders come less often, a busy route's more often), under the player's per-partner switches (`sim/tradeSwitches.js` `partnerOn`, read by caravans' `sellExports` and `buyImports`, a ship's `shipManifest`, the crane's `landable`, `handOver` and `handOverFromQuay`, `exportQuotaLeft` (so dock workers' fetches), `dockFetchArrive`, `importsComing`, `keptImportRoom` and `importWarnings`); a partner with every switch off (`partnerIdle`) sends nobody, though `updateTrade` still draws its next wait. A route's first trader is due `firstVisitDays` after it opens: its trip from the province's site (`tripDays`), at least `FIRST_VISIT_DAYS` (8). For horses the ranches stand in for the warehouses: a caravan buys from and sells into the ranches on its warehouse's roads, dock workers fetch horses from staffed ranches within `DOCK_REACH`, a ship brings no more than `keptImportRoom` (the ranches' room plus the barracks' need) and none with no ranch at all (`importBlockedText` for the Trade advisor). |
| Native villages | `sim/natives.js`, `world/natives.js`, `data/natives.js` | `planVillages()` (world, pure, on the stream `${seed}:natives`) places 1 to 3 villages at a new game where `nativesFor(scenario)` says (`MISSION_NATIVES` by mission id: Mutina and Luna; the sandbox with `scenario.natives`), so no other draw moves; `foundVillages()` builds them (kind `village`: `native_meeting`, `native_hut`, `native_crops`, each with `village` = its meeting place's id) after every other start-up state, and sets `city.natives` (null otherwise, and in older saves). `nativesDaily()`: an angry hut or meeting place (`anger` 100) with a city building in its land sets `attackDays` 2 on its meeting place (renewed daily) and a `target` (the nearest to the meeting place); calmed ones grow 1 a day; an attacking village sets `city.raidMonth` and sends a `villager` unit (side `native`) per angry hut; a calmed one with a staffed post sends a `native_trader` every 9 days (off-road walker; `nativeTraderArrive` buys up to 3 loads above the export levels at the cheapest partner price and logs the trade). `updateVillager()` walks a field toward the target (`fillField` with a break cost, cached per village) and strikes what is in the way (`collapseBuilding(..., 'natives')`). The missionary (`effect: 'mission'`, sim/services.js) calls `missionaryVisit()`: anger 0 within 4 tiles; then a village he touched stops attacking if no piece still angry has a city building on its land. A villager who walks home frees his hut to send him again at once (one who fell waits 5 days). Prefects fight villagers while they attack (`fightable`); rioters (`RIOT_SPARED_KINDS`), Caesar's men (`legionTargets`) and raider ships' pots leave villages be. `hasLowBridge()` is `navWhole !== navBody` (no scan), and `cutOffNote()` asks only waterside buildings and reads berths without finding or turning them. A village's target must be reachable from one of its huts (`pickTarget`: `fillField(..., wallsBlock)`, walls and gates impassable to villagers); none reachable, no attack. Break-through fields (legions, villagers) never pass a village piece. `hostileToRome(u)` (sim/combat.js) is the one test soldiers, towers and prefects use: side `enemy`, or `native` while `attacking`. Raiders' field and blows skip village pieces, `damageBuilding` ignores them, the clear tool refuses them, and the idle tour and the Problems overlay leave them out. `landLayer()` feeds the Native land overlay; `nativeLandWarning()` the placing warning. |
| The sim's layering | `sim/units.js`, `sim/unitMove.js`, `sim/combat.js`, `sim/damage.js`, `sim/field.js`, `sim/demand.js`, `sim/berths.js`, `sim/forts.js`, `sim/away.js`, `sim/vendorNeed.js` | `src/sim` has no import cycles: a sim module imports only modules below it, and `sim/military.js` is the orchestrator that imports everything. The toolbox the military modules share lives in leaf modules that import nothing above them: `units.js` (the `Unit` class, `spawnUnit`, `removeUnit`, `enemyPower`, the counts), `unitMove.js` (`passable`, `moveToward`, `landRoute`, `marchTo`: how a land unit moves), `combat.js` (`hostileToRome`, `rollDamage`, `unitDefense`, `missileDamage`, `hurt`, `attackUnit`, `warbandType`, `screenDirection`), `damage.js` (`damageBuilding`, `damageWall`, `buildingMaxHp`, `wallHpOf`), `field.js` (`fillField` and the raiders' fields, with `legionTargets`, which a raid of a people that goes for homes shares), `demand.js` (`militaryNeed`, `navalNeed` and the room checks the carts ask), `berths.js` (`dockBerth`, `shoreBerth`, `waterOf` and the two water routes: `shipPath` for merchant ships, `waterPath` for warships), `forts.js` (a fort's post, formation spots, yard and gate, `standsTo`), `away.js` (who is away at a distant battle: `postsAway`, `takesNewMen`, `awayCounts`...) and `vendorNeed.js` (what a home wants of a market, so `movement.js` no longer needs `market.js`). The re-exports in `military.js`, `navy.js`, `battle.js`, `trade.js`, `market.js` and `legion.js` are for the UI, the dev tools and the tests; inside `src/sim` a module imports a moved name from its leaf module, never through a re-export (a re-export is an import edge, and would close a cycle). The one call that went upward, `removeUnit` counting a wolf's death, is now the `unitDied` event: `core/game.js` subscribes in its constructor and calls `sim/wildlife.js` `wolfKilled` for type `wolf`; the bus is synchronous and the emit follows where the call stood, so the count moves at the same point. `tests/imports.test.mjs` holds both rules from the source text. |
| Military | `sim/military.js` | Barracks equip recruits from delivered weapons/arrows/horses and send them to forts (only forts that `takesNewMen()`, `sim/away.js`: not deployed, none of their men away; `updateDemand()` counts only their room); at rest soldiers stand in their fort's yard (`yardSpot()`: `FORT_YARD` in `data/units.js`, spots laid out on the fort's art and turned with the fort), going in and out only between the door tile and the open tile in front of the art's gateway (`fortGate()`, else the post's tile; a man inside steps out before any route is planned, `stepFree()`, and fort footprints stay closed to everyone), and `standsTo()` calls them out to their BFS formation spots around its post while any enemy or raider ship is in the province or another foe is within `STAND_TO_REACH` (12) of the post (a man out goes back in at 4 more, `STAND_DOWN_SLACK`); deployed, the formation is around the rally point; men in a yard are out of reach (`inOwnFort()` in `sim/entities.js`: raiders, Caesar's men, villagers and wolves do not pick them, crime's soldiers skip them); they fight inside `fightZone()`, measured from the formation as always: undeployed, within `HOLD_REACH` of any of the fort's spots (an archer: his range from his own post), let go `HOLD_LEASH` beyond, plus whoever is within his own range or striking at him; deployed, `aggro * 1.5` around the rally point and 4 tiles more (`inZone`, `pickTarget`); raiders follow a Dijkstra flow field from every building (walls cost extra) and siege what they reach; towers shoot; invasions are scheduled, warned, launched, repelled or withdraw with plunder. The warnings (`raidWarning()`, monthly, at most one message a month, `military.warnStage` 0 to 3): `RUMOUR_MONTHS` (6) out, traders' word with only the months (a town of `RAID_MIN_POP` or more); `SCOUT_MONTHS` (3) out, `scoutRaid()`, the only stage that draws (`pickRaidOrigin` on the shared stream, `seaRaidPlan` on its own), fixing `warned` (side, size, land or sea, landing); `DOOR_MONTHS` (1) out, `raidAtTheDoor()`, reading state only (by sea `seaLandingNow()` finds the landing again, no draws, and corrects `warned.landing`, or sets `warned.noShore`); a stage already past when a raid is dated (or a save loaded) is skipped, never bunched. The stage resets wherever `warned` is cleared (launch, drift, raids off). New messages are `warn` (the sim prints the distinct `bad` ones), so `npm run sim` is unchanged but for them. |
| Fort numbers, rally points | `sim/fortNumbers.js`, `sim/rallyPoints.js` | Every fort gets a `number` in `addBuilding` (`freeFortNumber`: the lowest no standing fort holds, so a demolished fort's number is taken again); saved, and a pre-v25 save numbers its forts in id order (`upgradeFortNumbersV24`, then `numberForts` mends a doubled or missing one). Nothing in the sim reads it and it draws no randomness, so `npm run sim` is unchanged. `rallyTarget(game, b, x, y)` is the one rule for where a rally point may go (a fort: any tile on the map; a station: `stationRallyAt`, the nearest tile of its own water within 2), used by the Deploy click, a dropped flag (`deployTo`) and the ghost standard the renderer draws, so the preview never disagrees with the drop. Shift+1..9 (`app.showFort`, by `e.code` so any keyboard layout works; the speed keys 1 to 4 are matched by `e.code` too, so a layout whose top row needs Shift for its digits keeps them) and F (`app.deployKey`) are in `input.js`; both close the Advisors or the Empire map first, and a panel hidden behind one does not count as open. A flag press is dropped on a game switch (`startGame`), on window blur and on any new single press. |
| Sea raids and the fleet | `sim/navy.js` | At the scouts' warning, `seaRaidPlan()`: with the switch on and a `seaEntry`, a roll on its own `RNG` (`${seed}:searaid:${raid number}`, so the shared stream is untouched and a raid by land draws what it always did) below `SEA_RAID_SHARE` sends it by sea if `findLanding()` finds open shore on the sea entry's water whose raider walk to the nearest home (`fillField` from homes) is closest to `LANDING_WALK`. `launchSeaInvasion()`: `RAID_SHIP_CREW` a ship from the sea entry, 30 ticks apart, by water A* to tiles by the landing; on arrival `landCrew()` spawns the crew as ordinary raiders and the raid's clock (`seaRaidDays`) starts. While at sea a ship shoots a liburnian in range, else throws a pot (`RAID_SHIP_POTS`) at a fishing boat (killed) or the nearest building with a tile in range (`damageBuilding(..., { fromSea })`, fire risk). The Navalia (`updateNavalia`) builds a liburnian from `LIBURNIAN_COST` in `NAVALIA_BUILD_DAYS` while a staffed station on its water has a free berth (`navalNeed` puts it before workshops in `findDeliveryTarget` and warehouse supply); stations berth `STATION_CAPACITY`, deploy like forts (`deployStation`, water within 2 tiles of the click), and a lost one hands its ships to another station on the same water or lays them up (`stationLost`). Ships steer straight while every tile the line crosses is their water (`clearWater`, a grid walk; through a corner both tiles beside it), else along a water A* route re-planned every 20 ticks toward a moving goal; a ship somehow off its water (`u.body`) makes for the nearest tile of it. |
| Training | `sim/training.js`, `sim/military.js`, `sim/navy.js` | A Military Academy or a Portus trains only at full staff (`trainsNow`: `efficiency >= 1`, a road, a Portus its water); "nearest" is the larger axis distance between the buildings' middles, the lower id on a tie. Every Roman unit has `trained`. `updateBarracks` asks `recruitDetour()` for the academy nearest the recruit's fort: the recruit walks there in state `toAcademy` (`academy` = its id); `recruitAtAcademy()` stops him there in state `training` with `trainLeft` = `ACADEMY_TRAIN_DAYS` of ticks, which `recruitTraining()` (per tick, from `stepWalker`) counts down only while the academy `trainsNow` (ticks waited otherwise add up in `trainWait`; past `TRAIN_WAIT_MAX_DAYS` he goes on untrained); done, he is `trained` and goes on as `toFort` (`recruitOnward`; the academy gone, untrained). He stays a walker throughout, so his `reserve` keeps his place in the fort (`recruiting`). `recruitArrive` hands the flag to his unit. A liburnian launched with a training Portus on its station's water (`portusFor`) starts with `drill` set (`startDrill`). `updateDrill()` (daily, from `militaryDaily`) calls a man or ship on a trip home on a raid, a deployment or a lost post, gives up a trip after `drillDays` (at least `DRILL_MAX_DAYS`, twice the straight-line way for a far school; the post's `drillWait` then holds its next trip `TRIP_RETRY_DAYS`), then runs `startTrips()`: a fort or station at rest (no rally, nobody away (`postsAway`), no raid on or a month away (`warnStage` 3), no Caesar's army or revolt, nothing that has its men stand to: `watchOf` and `standsTo` from `sim/forts.js`) with fewer than `TRIPS_AT_ONCE` of its units away from the yard or berth, and at least two at home, sends its lowest-slot untrained one resting there (`startDrill`); a soldier only when `landRoute()` (the A* a soldier's march uses, `sim/unitMove.js`) finds a way on foot from the fort's gate to the academy's road, its length setting the trip's time limit (none: `drillWait`, look again in `TRIP_RETRY_DAYS`). A soldier on a trip stays his fort's unit (his place is never empty); `updateRoman` calls him back (`endDrill`) the tick his fort has a rally point or `standsTo`, and otherwise, with no enemy in his fight zone, runs `tripStep()`: out by the gate (`leaveFort`), `marchTo` the academy's road (`drillSpot`, his own offset on the tile), and there `trainAt()` (shared with the Portus: `trainLeft` counted while `trainsNow`, `trainWait` up to `TRAIN_WAIT_MAX_DAYS`, then `drilled()`). Done or called off, he goes home by the rules of a man at rest. `sendTroops` (`sim/battle.js`) ends a trip before a man leaves for a distant battle; `deployFort` ends it at once. A trained recruit is counted at his academy (`trainedHere`, `soldiersTrained`) only when he joins his fort (`recruitTrained`). The row itself is `rowToPortus()` in `updateLiburnian` (to its berth, then moored in state `training`: `trainAt()` with `PORTUS_TRAIN_DAYS`; a moored ship is past the trip's time limit); `drilled()` sets the flag. `inTraining()` lists who is training for a fort or station or at a school (days left, paused) for the panels (`inTrainingText`, `ui/trainingInfo.js`). Effects: `unitDefense()` (type defense + `trainedDefense`, + `holdDefense` while `holdingPosition()`: standing still, idle at his post or with his raider in reach) feeds `rollDamage`; `missileDamage()` scales a missile by `holdMissile` as it lands; `shipSpeed()` and `ramOf()` for a trained crew. `battleStrength()` is what a unit counts for in a distant battle (`strength`/`trainedStrength` in `data/units.js`). |
| Prefects in a fight | `sim/prefectFight.js` | `updatePrefectFights()` per tick after `updateMilitary`: a prefect in state `roam` or `return` with a land enemy (raider or imperial legionary; not ships) within `PREFECT_FIGHT_REACH`, with open land between them (`clearBetween`: no water, wall or building) and still out to fight (`fightable`: not a fleeing warband, nor a legionary waiting at the entrance, marching home or halted), sets `fight` (the unit id), gets `hp` from `PREFECT_COMBAT` at his first fight (no healing), is `held` (stands still, like a prefect holding a criminal), and strikes every `PREFECT_COMBAT.cooldown` ticks with `rollDamage`/`hurt` (so a kill counts in `removeUnit` for the raid or legion). Beyond `PREFECT_FIGHT_LEASH`, or once he is sent to a fire, the fight ends. The enemy gets `foe` (the prefect's walker id) and, after its own soldier check in `updateRaider` / `updateLegionary`, `fightPrefect()` strikes him or steps up to him (one it cannot reach goes in `foeIgnore` for 200 ticks, both ways). A killed prefect: `military.stats.prefectsLost`, his prefecture's `spawnTimer` back to its `spawnDays`, and one message per cluster (`military.prefectLosses`, `lastPrefectMessageDay`; `PREFECT_LOSS_DAYS`, `PREFECT_LOSS_NEAR`). All state is plain walker and unit fields, saved as they are (no save version change). Since v0.18.1 prefects fight whatever `hostileToRome()` names (wolves, rebel gladiators while the revolt lasts, villagers at war). |
| Peoples | `data/peoples.js`, `sim/military.js` | Who raids: `military.people` (an id of `PEOPLES`), set at a new game by `peopleFor()`: a flag (`people=`, the sim's `--people`), else `PEOPLE_BY_MISSION`, else `PEOPLE_BY_SITE`; the sandbox `barbarians` (the generic band) unless `scenario.raiders === 'site'`. The scouts' report keeps it in `warned.people` and each raid in `inv.people` (with `inv.target`, the people's target, or for `random` one drawn on the game's stream at launch). `warbandType(game, people)` (`sim/combat.js`) rolls the people's `mix` (the generic band keeps its population rule); `peopleSize()` scales `raidSize()` by health x attack per man (`peopleStrength()`, the generic band's a raider's), at least 2. `computeField()` (`sim/field.js`) also fills `game.raidField` toward `raidTargets()` (other buildings breakable at `RAID_BREAK_COST`); a raider walks it where it is finite, else the plain field (a rebel gladiator always the plain one). `militaryDaily()` breaks a warband at `ceil(size x people.breaks)` left and `endInvasion()` counts it repelled at `size x (1 - breaks)` slain (0.3 and 0.7 for the generic band, so its runs are unchanged). A people with `missilesAtWalkers` sends its ranged men at walkers in reach while fewer than `WALKER_TARGET_SOLDIERS` soldiers are home (`volleyAtWalkers()`, through `sim/walkerHarm.js`). Messages, `threatSummary()`, the empire map (`people` on its warband and raid travelers) and the panels name the people; the generic band's words are as they were. |
| Wolves | `sim/wildlife.js`, `data/wildlife.js` | `game.wildlife` (`{ packs, nextPackId, lastMessageDay, stats }`, saved; missing in a save: none). A new game's `newWildlife()` places packs when `wolvesWanted()` (flag `wolves=`, the sandbox's `scenario.wolves`, `WOLVES_BY_MISSION`; never desert), on `RNG('${seed}:wildlife')`: dens on tree tiles with `denWoods` trees around, far from the entry, exit, roads and each other; wolves are `Unit`s built directly (not `spawnUnit`, `sim/units.js`, which draws on the game's stream). Per tick `updateWolves()` (from `updateMilitary`, type `wolf` only): bite back a soldier striking at it, turn on a prefect (`fightPrefect`), hunt (`preyFor`: the nearest walker `canHarm()` within `huntReach`, on the pack's ground, one another wolf is on counting double), notice a walker within `notice` (every 5 ticks, not while `fedUntil`), else back to its place round `pack.spot` (`marchTo`). A bite is `difficulty.wolfBite` through `harmWalker()`; a kill ends the hunt and feeds the pack `fedDays`. Daily `wildlifeDaily()`: a pack with no wolf is removed; one short grows a wolf every `refillDays` (`refillDay`); at rest it moves `roamDays` after it has `gathered()` at its spot (`nextMoveDay` null until then, or `gatherDays` after it set out), or at once when `openGround()` fails, to `roamSpot()` (drawn on `RNG('${seed}:wolves:${pack}:${day}')`). |
| Gladiators' revolt | `sim/revolt.js` | `startRevolt(game, months)` (the events table's entry, or the console): no staffed gladiator school with a road, nothing; else `military.revolt = { endMonth, turned, over }` and `turnGladiators()` (performers with `venue: 'amphitheater'`, entertainers of venues with gladiator shows booked) makes `gladiator` units with `revolt: true` where the walkers stood. `revoltDaily()` from `militaryDaily`, `revoltMonthly()` from `militaryMonthly` (the end month sets `over`; the rebels then flee in `updateRaider`, and the record goes once the last is gone). Rebels are side `enemy` with no `invasion`: `damageBuilding(..., { revolt })` and `damageWall(..., revolt)` keep their work out of a raid's count: it goes to `military.revolt.buildingsLost`, and the ruins and messages are the rebels' own (`sim/risk.js` causes `revolt`, `revoltQuiet`; ruins `revolt`, `revoltFire`, `revoltWall`). |
| Walkers hurt | `sim/walkerHarm.js` | `canHarm(w)`: on foot (roamer, carrier, traveler, criminal), not a prefect, not a recruit indoors. `harmWalker(game, w, dmg)`: `hp` from `WALKER_HP` (20) at the first hurt, `killWalker` at 0 (the caller counts it). |
| Caesar's legions | `sim/legion.js` | `caesarDaily()` (after `militaryDaily`): with no attack coming or on the map and favor at `LEGION_FAVOR` or less, `startMarch()` (a message every time, `LEGION_MARCH_DAYS` on `military.caesar.countdown`, the size fixed by `legionSize()`: `LEGION_SIZES[attacks]` x `raidSize`, at most `LEGION_MAX`); on the road `marchNotice()` tells the latest due reminder once (`noticeStage`: halfway at `LEGION_HALFWAY_DAYS`, a month away at `LEGION_DOOR_DAYS`), saying what `siegeOrder()` on day 1 at today's favor would do; at 0, `launchLegion()` spawns `imperial` units on open land by the map entrance (breadth-first from it), a company of 16 every 100 ticks (`waitTicks`), counts the attack and computes `game.legionField`: `fillField()` (`sim/field.js`) seeded from `legionTargets()` (there too, since a raid shares it; the residence; else occupied homes of the best level; else every building) with `breakCost` `LEGION_BREAK_COST`, so other buildings are passable at a price. `updateLegionary()` (per tick, from `updateMilitary`, against the soldiers at home): fight a soldier within aggro, else halt, else step down the field, striking a target beside it or the building or wall that stands on the best step (`damageBuilding(..., { legion })`, `damageWallAt(..., true)`: losses on the army, causes `legion`/`legionQuiet` in `sim/risk.js`); going home, `marchTo()` the entrance (A*, as soldiers march), gone after a month whatever. Each day of the siege `siegeOrder()` (favor against `difficulty.legionHome` / `legionHalt`, halting only in the first `LEGION_HALT_DAYS`) sets `retreating` (for good) or `halted`; `LEGION_CAMP_DAYS` with nothing reachable, or `LEGION_MAX_DAYS` in all, sends it home; a legionary leaves a soldier he cannot get at alone for 400 ticks (`ignore`, as `updateRoman` does), and a gate or wall on the entrance tile is torn down before the army comes in (`breachEntry`). When none is left, `endLegion()`: +`LEGION_RESPECT` only if it never retreated. `enemyPower()` is 1 for them. `checkOverrun()` (daily, a game with goals): `enemyCount() > soldierCount() + OVERRUN_MARGIN` while `population < peakPopulation x OVERRUN_SHARE` emits `defeat`; `checkOutcome()` (`sim/ratings.js`) no longer recalls at favor 0. |
| Distant battles | `sim/battle.js`, `data/battles.js` | `battleMonthly()` (after `updateEmperor`): a scheduled event (`scenario.distantBattles`, its month `requestMonth()` = 2 + a draw on `RNG('${seed}:battle:event{k}')`) or, in the sandbox with raids on and an army at home (`armyAtHome`: soldiers of a staffed fort, or ships for a city by the sea), a monthly `SANDBOX_BATTLE_CHANCE` draw on `RNG('${seed}:battle:{month}')`: the shared stream is never touched, so a city that is never asked plays exactly as before. `requestTroops()` sets `military.battle` (`city`, `enemy`, `due` = now + `BATTLE_MONTHS`, `phase`). `sendTroops()` (once, from the Imperial advisor): `serviceUnits()` (every unit at home of a fort, or, if `fleetCanGo()`, a station, with `service` on), strength by `battleStrength()`, then each unit gets `away`; soldiers `marchOut()` to `map.exit` (`sim/military.js`), liburnians sail to `seaEntry` (`sim/navy.js`; other water: at once), and `leaveForBattle()` moves each into `sent.men`/`sent.ships`. `awayCounts()` / `awayOf()` (`sim/away.js`, with `postsAway()` and `takesNewMen()`) keep their places: the barracks' and the navalia's room, the slots of new recruits and ships, the pay. Monthly while pending `stepMarch()` (one month nearer, two while farther than `enemyToGo()`, never under 1); at `due`, `fightBattle()`: none, late (`toGo > BATTLE_IN_TIME`), weak (`strength < enemy`), else won (`lossShare(advantageOf())` per post, `city.archesEarned`++); favor from `BATTLE_FAVOR`. A lost fort or station releases its men away (`dropAway`: no pay, no place kept, a rider's order dropped; the player cannot bring that about: `sim/construction.js demolishBlocked()` refuses the clear tool, the panel's Demolish and an undo while `postsAway()` holds the post, so only raiders or an earthquake do). `recallFromBattle()` (pending only, per post): units still `away` in the province turn at once; for records already gone a rider goes out (`military.recalls` entry, `rider` = `riderMonths(march - toGo)` = ceil(covered / 2), at least 1). Each month `ridersMonthly()` (after `stepMarch`, before the battle in its month) counts him down; at 0 `turnBack()` moves the post's records out of `sent` into the entry, takes their strength off `sent.strength` and sets `homeIn` = `march - toGo` (at least 1); `recalledMonthly()` (first each month, battle or not: the entries outlive it) brings them in by `bringBack()`. At the battle `ridersTooLate()` drops riders still out (their men fight), and `sent.strength <= 0` (everyone recalled) is fought as none. `awayRecords()` includes the recalled, so places, slots and pay are kept. `postsAway()` / `takesNewMen()`: a post with a rally point or anything away takes no recruit or new ship (`updateDemand`, `updateBarracks`, `updateNavalDemand`, `stationsWithRoom({ newShips })` for the Navalia). Survivors come home after `march - toGo` months (`troopsHome()`: `restoreUnit` at the exit or the sea entry, a free slot, disbanded if the post is gone); a lost city is `foreign` for `BATTLE_FOREIGN_MONTHS`. The cities (`THREATENED_CITIES`): position, land or sea, the army's way from the province's site (`marchLine(site, city)`: from the Etruscan coast the city's own drawn `path`, from any other site the roads or the lanes and the site's river to the network's point nearest the city, `networkWay` in `data/empireRoutes.js`; length / `BATTLE_MONTH_UNITS` = `marchMonths(site, city)`), the enemy's gathering place and months. `projectedToGo()` plays the march forward for the advisor's "in time?". |
| Triumphal arches | `sim/construction.js`, `sim/battle.js` | `checkArch()` (from `checkBuilding()` before the unlock check; `Game.isUnlocked()` answers `archesToBuild() > 0` for kind `arch` whatever the mission): the middle row or column all plain road (no roadblock, not `fixedRoad`), the other six tiles open land without road; returns `axis`. `applyPlan()` builds it over the road, which stays (`map.road` under `map.building`), so road networks and walkers' paths run through it while units, which never enter building tiles, go round. `archesToBuild()` = earned less standing, so a lost arch gives its right back. The sidebar shows it only then. |
| Horse breeding | `sim/production.js`, `sim/storage.js` | A ranch's herd grows 2 -> 8 with staffed days; foaling rate scales with herd size. Horses are `keptAt: 'horse_ranch'` (`data/goods.js`): never in a warehouse (`WAREHOUSE_GOODS` leaves them out, `storageAccepts` refuses them). A ranch keeps up to `STABLE_CAPACITY` (8 horses, `data/units.js`) and foals no more when full (imports on their way count, `b.incoming.horses`); `shipHorses` sends a groom (a cart with led horses) only to a barracks, and only while `militaryNeed` says the forts need cavalry. `findDeliveryTarget` takes horses to a barracks that needs them, else a staffed ranch with room (`stableTakes`), never from one ranch to another. `cityStock`/`takeFromCity` count the ranches, so trade levels, the Emperor and the advisors see their horses. |
| Gods | `sim/religion.js` | Mood from temple coverage (staffed temples, each counting its `templeWeight`: a large temple 2) + festivals + oracles; blessings and wrath. A god that strikes stays `angered` until its mood is above `GOD_CALM_MOOD`; Mercury and Venus (`harderWrath` in `data/gods.js`) strike harder if angered again, unless the scenario says `majorWrath: false`. Venus's part of the city mood is `city.venusBoost` (`computeSentiment`). Neptune's wrath also stops sea trade (`neptuneStorms`, `sim/events.js`). Each god counts `monthsSinceFestival` (+1 in `updateReligion`, 0 at a festival); past `FESTIVAL_FREE_MONTHS` its target loses `neglectPenalty` (not under `SMALL_TOWN` people or where its temple is locked). `holdFestival` checks `festivalBlocked` (cooldown, the god's temples by `festivalTempleBlocked`: a staffed small temple, for a large festival a staffed large temple too, for a grand one any Oracle; money, granary food, warehouse wine) before it takes anything, then `spendFestivalGoods` (food levelled over the largest stocks by `levelTakes`, each good from the store holding most, lowest id on a tie; logged as used). The demo city's `holdDemoFestival` (`src/dev/demoCity.js`, called monthly by the balance sim) honors the god longest without one, of those with a staffed temple, from 800 people. |
| Events | `sim/events.js`, `data/events.js` | The original's events. Random: `eventsMonthly()` (after `updateEmperor`) draws once a month on its own stream (`eventDraw(seed, month, difficulty.events)`: the 128-entry table, shrunk or grown by the lever), and the event drawn happens only if switched on (`missionEvents(scenario).random`: a mission's `EVENTS_BY_MISSION` entry, the sandbox's switches left on in its setup, `scenario.events` as a list read by `sandboxEventSwitches()` (save version 24; `true`, `false` or no field still mean all or none for scenarios built in code, and `upgradeEventSwitchesV23()` turns an older save's one switch into the list), nothing with the `events=off` flag; a switch off keeps its table entries, so the other events keep their odds), its `eventCondition()` holds and it is not cooling down (`city.events.cooldowns`, `difficulty.eventCooldown` months; wages `WAGE_COOLDOWN`). `applyEvent()`: Rome's wage 1 to 4 Dn (clamped to `ROME_WAGE_MIN`..`MAX`), land or sea trade stopped (`city.events.landUntil` / `seaUntil`, a day count; `updateTrade` treats a halted route like an idle one: the wait is drawn as usual and nobody sets out), city health down (`foulWater`, `sim/disease.js`), the oldest iron mine or clay pit to rubble. Scheduled, pure from the scenario and seed (`eventMonth(seed, kind, k, year)` on `${seed}:events:${kind}:${k}`): the change of emperor (favor 50), the gladiators' revolt (`startRevolt()`, `sim/revolt.js`: nothing unless a gladiator school works that month; `EVENT_MONTHS.revolt` Aprilis to Iulius), price news (the change itself is `scheduledFactor` in `sim/prices.js`), and the earthquake: `startQuake()` strikes the land tile nearest the buildings' middle, jittered (`quakePoint`), then `updateQuake()` per tick spends `perDay` tries a day (the tick's strikes share one road and water pass, `holdMapEdits`/`releaseMapEdits`, flushed before a building falls so its people leave by the roads as they stood; v0.30.6), each from `${stream}:${tries left}`: a crack (1 in 4) steps its own way half the time, a side a quarter each, never into rock or water, under the Imperial road and the wolves' dens without striking (`q.keep`: the dens' tiles and the entry-to-exit road path found at the start, `pf.roadPath`, saved; mapgen marks only its two ends `fixedRoad`); a struck tile loses its building (rubble on the rest of its ground, ruin cause `quake`), road, aqueduct, wall and rubble and becomes `Terrain.ROCK`, then `onMapEdited()` (or, with no structure hit, `markDirty('des')`: desirability reads trees and rubble). Saved in `city.events` and `city.romeWage`; nothing reads the game's stream. |
| Ratings / win | `sim/ratings.js` | Culture, prosperity, peace, favor drift toward targets (culture and prosperity by at most `CULTURE_STEP` / `PROSPERITY_STEP` a month, peace `PEACE_PER_MONTH` while the mood is good); goals checked monthly. |
| Campaign pace | `sim/pace.js` | Not a system: the fewest months each goal can take under the rates above and `immigrationPerDay` (`sim/population.js`). Each mission's `paceYears` (`data/scenarios.js`) is held to it by a test; `npm run sim -- --pace` prints it. |
| Campaign capacity | `sim/capacity.js` | Not a system: how many people a mission's buildings can employ. `planCity` lists the buildings a sensible city of P people puts up (services by walker `roam`, farms and granaries by what P eats, temples by `PEOPLE_PER_TEMPLE`, venues by the level's entertainment, industry only for the homes' goods and what partners buy (with each workshop's inputs made at home down the whole chain: clothing's linen and that linen's flax; `goodsAvailable` passes over the unlocks until nothing new is made, so a three-step chain is found in any order), gardeners' yards over the homes that keep gardens and statues (`DECOR_DOWN`: levels whose `down` desirability is 4 or more, from the Stone Cottage), a garrison where there are raids, Emporia by each sea route's ships a year (`docksFor`), the hippodrome once where it is unlocked), the working homes at the best level whose residents work and, where the Villa can be reached, `PATRICIAN_SHARE` (5%, what the demo city's villas held in play) of the people in Villas: walkers are planned over the tiles of every home that needs them, both quarters together; food by each kind the homes eat at its own rate; partners' purchases as in force at the mission's `paceYears` (`demandAt`, `sim/tradeDemand.js`); only plebeians count in the workforce (`employsEnough`); two profiles say how generously (`LEAN`, `SENSIBLE`: a careful player's density and spare farms, checked by play). The employment ceiling is the largest P whose jobs keep unemployment at or below `UNEMPLOYMENT_MOOD_FREE`; `landCeiling` checks the map can house and feed them. A test holds each mission's population goal to the sensible ceiling and the land; `npm run sim -- --capacity` prints the table (with the villa quarter's people and the ceiling of working homes alone); `npm run sim -- --level 3 --uptown --cloth --blocks n --villas n --wine` checks it against a demo city of several blocks. |
| Province sites and routes | `data/sites.js`, `data/empireRoutes.js` | Pure data and arithmetic, never saved. `SITES`: 17 places (`pos`, `frontier`, Corduba's `river`); each scenario names its `site` (a sandbox's from `SANDBOX_SITES`, missing = `HOME_SITE`, the Etruscan coast); `homeSiteId(game)`. The network: two graphs (roads, lanes) whose spine is the Etruscan coast's twelve `ROUTES_LL` chains, plus `ROADS` and `LANES` joining the other sites; partners and sites are nodes (on lanes only ends, never stages). `routeWaypoints(site, partner)` is the shortest path (Dijkstra by straight length, ties to the node listed first; a site with a river meets the lanes at its mouth), memoized per site; `routePath(site, partner)` the centripetal Catmull-Rom curve through partner, waypoints and site, with its length and `river` stretch; `tripDays` = length x `TRIP_DAYS_PER_UNIT` (0.5), rounded, at least 1. A test holds the Etruscan coast's routes to their old points and lengths, so an edge that shortens one fails it. `networkWay(site, kind, target)` for battle marches, `legionWay(site)` the road from Rome. |
| Trade demand | `sim/tradeDemand.js` | Pure, never saved: what a partner buys in force (`buysInForce(scenario, seed, partner, month)`, `partnerBuys(game, id)`): its `TRADE_PARTNERS` table, the scenario's `demand`, then each `demandChanges` entry from its month (`(year - 1) * 12 + demandChangeMonth`, Martius to October, drawn from the map's seed on a stream of its own, as distant battles draw their months). `routeInterval` (which counts only the goods switched on with the partner, `sim/tradeSwitches.js` `onlyOn`) first stretches the usual range for distance (`usualInterval(kind, trip)`: `[max(a, 2 x trip), that + (b - a)]`, `trip` = `tripDays(site, partner)`, Colonia's own rule), then scales it by `carryPerYear(kind, trip) / routeVolume` (the larger of buys and sells) when that is under 1, else returns it, so where the round trip fits (every route from the Etruscan coast) the game's draw is unchanged. `visitsPerYear` (the capacity model's dock count) leaves distance out; `tradeMonthly` (`sim/trade.js`) tells the player of a change in its month. |
| Trade switches | `sim/tradeSwitches.js` | Saved with each route (Colonia's own rule; the original had one setting per good for every route): `route.off` holds `{ good: true }` for each good the player switched off with that partner on its route card, nothing for the rest, so a new game and an upgraded save have every switch on. `partnerOn(game, partner, good)`, `setPartnerGood`, `onlyOn` (a `{ good: units }` table cut to the goods on: `routeInterval`'s volume, so switched-off goods do not make a route busy), `partnerIdle` (every good a partner deals in off: `updateTrade` sends nobody, the empire map shows nobody coming, the card warns) and `partnersFor` (the Trade advisor's "to 3 of 5 buyers"). One switch per partner and good serves both ways: no partner both buys and sells a good. The good's own mode and level stay the master; `updateWineSources` counts only sellers switched on. |
| Trade prices | `sim/prices.js` | Pure, never saved (Colonia's own rules; the original had one price table): `priceWith(scenario, seed, year, partner, good, side, month)` = the base (`GOODS[good].buy` for an import, `.sell` for an export) x the province market (scenario `market`, `marketFactor`) x the year drift (`yearDrift(seed, good, year)`: 1 in the mission's first year, then each New Year last year's pulled `PRICE_DRIFT_PULL` back toward 1 plus a step of up to `PRICE_DRIFT_STEP` drawn from `${seed}:price:${good}:${year}` on a stream of its own, held within `PRICE_DRIFT_MAX`) x the distance factor (`distanceFactors(scenario)`: the scenario's partners by `routePath(site, id).len`, the nearest 1, the farthest 1 + `TRADE_DISTANCE_PREMIUM`, the others in proportion; one partner 1), x a mission's scheduled changes in force by `month` (`scheduledFactor`: `data/events.js` `priceChanges`, each from its drawn month, for good; 1 in the sandbox), rounded to whole Dn per 100 units. `tradePrice(game, ...)` reads the mission year and month from `time.totalMonths`, so a load has the same prices and the game's random stream is never touched. The words for the panels: `priceRange` and `rangeText` (the Trade advisor's Import and Export choices), `dealPricesText` (Dock, ship and caravan panels), `distanceNote` (route cards), `marketLine` (briefing and Trade advisor), `priceNewsText` (the New Year message, `pricesNewYear`). Emperor requests and the capacity model never read prices. |
| Campaign branches | `data/scenarios.js`, `ui/campaignInfo.js`, `ui/menus.js` | Not a system: every mission has a `step` (1 to `LAST_STEP`, 10); steps 3 to 10 hold two siblings at one rank, `track` peaceful or military. `missionOpen(s, completed)` opens step 1, a mission won, and every mission of a step after any of the step before is won (`completed` holds ids, so old records work as they are); `nextMissions(id)`, `missionsAtStep(n)`, `siblingOf(id)`, `stepOf(id)` replace "the next mission in the list". The victory screen (`victoryMenu`) offers "Next: name" for one next mission and `choiceMenu` (two cards from `postCard`, Start opening the briefing with a Back to the choice) for two; the defeat screen offers the lost step's choice again. `rankAfterWin(id)` is the next step's rank, or `TOP_RANK` (Caesar) after the last step, which `endsCareer(id)`: its victory screen is "Hail, Caesar!" (`victoryTitle`) with no next post, and the campaign list says so once a province of it is won. Saves store a campaign mission as `{ id }`, so the new ids changed nothing in the format. |
| Emperor | `sim/emperor.js` | Periodic requests with deadlines; gifts from the governor's savings (`GIFT_SIZES`: a share of the savings plus a base, favor by how many gifts in the last 12 months, `city.gifts`). |
| Governor | `sim/governor.js`, `data/ranks.js`, `ui/governorInfo.js` | `city.governor`: the rank (`scenario.rank`: one per campaign step, both siblings alike, picked in the sandbox setup), the rate drawn (`salaryRank`: the rank's own or lower, `setSalary` refuses a higher one), personal `savings` and `paidThisYear`. `paySalary()` monthly, only when the treasury covers it; `salaryNewYear()` judges the year's pay (`rankForYearPay`, `salaryFavor`: +1 for a lower rate chosen). `salaryWithinRank()` runs on every load: a save from when a higher rate was allowed drops to the rank, and what was drawn above it since New Year goes back to the treasury. `donate()` moves savings to the treasury (ledger `donations`, out of `ledgerNet`). Savings cross missions through the app's progress record (`storeCampaignSavings` writes them for every mission of the next step; `campaignSavings` reads a mission's own entry, else its sibling's, so a record from before the branches needs no rewrite; `new Game({ savings })`). Residences are `kind: 'residence'` (one at a time, `checkBuilding()`; first in `RIOT_TARGETS`). `scripts/simulate.mjs` draws no salary unless `--salary`. |

## Rendering (`render/`)

* **Projection**: tile (x, y) top corner at world pixel `((x - y) * 32, (x + y) * 16)`. Camera scale = zoom x devicePixelRatio; everything is drawn in device pixels for crisp art.
* **The view turn** (`view.js`; rendering and input only, the sim never sees it): the city seen from any of four sides, `camera.turn` 0..3 quarter turns clockwise on the screen, the same turn `turn.js`
  gives building art (turn 1 takes +x to +y).
  The renderer works in **view tiles**: a W x H map at turn t is a W' x H' map (W and H swap on an odd turn), map point (x, y) going to (x, y), (H - y, x), (W - x, H - y), (y, W - x) at turns 0 to 3
  (`toView`, `fromView`, `viewTileOf`), and the projection above applies to view tiles, so world px are the turned view's.
  The camera maps through it (`mapToWorld`, `worldToMap`, `screenToTile`, `centerOnTile`, `glideToTile`; its bounds are the view map's), and `setTurn()` keeps the map point in the middle of the screen
  where it is (an instant swap, as the original).
  The ground pass walks the view's rows and finds each map tile with `tileAxes()` (two multiply-adds, no allocation), so its cost is that of turn 0; `viewTiles` stays a map-space rectangle for the
  passes that loop over map tiles (`mapRectOfView`; with the camera looking past the edge it stays empty).
  Depth is the view's x + y (`stripsFor` cuts a building from its footprint's view corner, `viewFoot`; walkers' `walkerWorld(w, alpha, t, W, H).d`; a bridge deck's `bridgeSpan(..., t)`; ghosts by
  `ghostOrder(items, t, W, H)`).
  Neighbour masks are worked out on the map and rotated (`rotMask`: N becomes E at turn 1; `rotNibbles` for an aqueduct's links and reservoirs and a blend's edges and corners; `rotBlend`; `viewAxis` for
  roadblocks, `bridgeLook` for bridges), so a turned tile uses the sprite and key a turn-0 tile of that shape uses: no new ground keys.
  A building is drawn at its footprint's view corner (`Renderer.footAt`) with its art at `artTurn(b, t)` = `(b.turn + t) & 3`, and so are its flags, altar flame, crowd, stock, kiln smoke, forge sparks
  and night lights; a hippodrome's races face `raceSpot(..., t)`'s direction.
  Walkers face their map step turned (`viewDir`; standing, their `lastDir` turned).
  Soldiers, raiders and ships: the sim's `u.facing` is the unturned screen's, so the renderer keeps each unit's last heading (`Renderer.headings`, render state only) and `unitFace()` turns it: the way
  it moved, or toward the foe it stands and fights (`u.target`), giving way to the sim's facing when they disagree (a raider turned to strike a building); `drawUnit` and `drawWarship` take that facing,
  `drawProjectile` the turned velocity.
  Map gates turn their pillars (`mapGateOffset(..., t)`); tile sides for outlines go through the camera, so overlays, coverage, hints, ranges, the ghost and its footprint, the no-road edges, selection
  outlines and rally lines all follow.
  The **minimap** turns with the view (as the original's): it is drawn row by row of the view, so a turned minimap is the unturned minimap of the turned map, the camera frame stays a rectangle and a
  click maps straight to world px; an N marks north.
  North is the game's compass (`sim/combat.js screenDirection`: straight up at turn 0, the map's (0, 0) corner), which the top bar's needle (`Hud.showViewTurn`) also shows.
  Input: `Q` / `]` and `Shift+Q` / `[`, the top bar's buttons and the console's `view` call `App.turnView()` (a held key turns once), which turns the renderer and calls `Input.rehover()` (the tile under
  a still cursor changed); scrolling stays screen-relative.
  The turn is saved with the camera state (`Camera.serialize()`'s `turn`; a save without it opens at 0) and `Renderer.attach()` starts every game unturned; nothing in the sim depends on it
  (`tests/view.test.mjs` checks a game is unchanged by turning).
* **Zoom levels per renderer** (`config.js`, `Camera.setLevels`): Classic has five, `ZOOM_LEVELS` 0.5 / 0.75 / 1 / 1.5 / 2; the WebGL back end has `ZOOM_LEVELS_3D`, the same five then 3 / 4 / 6, to see
  the models up close (it hands them to the camera through `zoomLevels`, `Renderer.setBackend`).
  A level's index means the same zoom under both, so a save keeps only `zoomIndex` and stays readable by either: a level the renderer lacks becomes its closest, at once, the middle of the screen kept
  (`setLevels` when the player goes back to Classic from 4x; `restore` when a save made at 4x opens in Classic, working out the saved view's middle from the zoom its index stood for).
  6x was kept after screenshots on the GPU: the models hold up there (the well's puteal, the fountains' basins, the market's pavilion, the forum's columns, the granary's and the warehouse's walls), the
  frame costs what 2x does, and sprites stretched twice still read as the flat art they are.
  Keyboard (`+` / `-`), wheel and pinch all go through `zoomStep`, so they reach every level; panning by keys, the screen's edge and dragging is in CSS px, so it keeps its feel on screen at any zoom
  (slower over the map up close, as it should be).
* **Camera** (`camera.js`): `zoomIndex` is the zoom level the player picked; `zoomF` is the zoom shown, which eases to the level in about 0.2 s with the point under the cursor pinned.
  Also a fling (drag velocity that decays) and `glideToTile` (eased travel, used by messages, advisors, the minimap and Home).
  `centerOnTile` and setting `zoomIndex` stay instant (loads, tests).
  `smooth = false` (reduced motion) makes everything instant.
  `update(dt)` runs once per frame from the renderer.
* **Sprites**: every piece of art is a `spec` (size, anchor, draw function) rendered once per zoom level into an offscreen canvas (`sprites.js`).
  Art is procedural (`terrainArt.js`, `buildingArt.js`) using the tiny iso kit in `draw.js` (boxes with wall texture and contact shadows, tiled roofs with eave shadows, columns, windows with optional
  shutters and flower boxes, trees).
  Sprites are made for the zoom LEVEL and remember their scale `s`; while a zoom eases, `blit()` stretches them by `scale / s` (building strips snap to whole pixels so they do not show seams).
  New sprites get about 8 ms per frame (`spriteBudgetMs`); past that the cache borrows the other kept zoom level's copy, so a zoom never stalls while hundreds of sprites are drawn, and they sharpen over
  the next few frames.
  With nothing to borrow (the 2D view after a fall back from WebGL: the cache holds no building at that zoom) a building's get passes a `standIn`, a flat footprint from `render/coverArt.js`, so a spent
  budget never makes every visible sprite in one frame.
  **Scale cap**: a sprite is drawn at `min(zoom x pixel ratio, SPRITE_SCALE_MAX)` (6 device px a world px: `Camera.spriteScale`), never capped under Classic (its closest, 2x at a pixel ratio of 2, is
  4); past it, at WebGL's 4x and 6x, the sprite is stretched by `scale / s` as while a zoom eases, smoothly (linear filtering).
  A sprite's memory grows with the square of its scale (`SpriteCache.bytes` counts it; the performance readout shows it with the zoom): on the Large demo city (demo 3, 120 days, the farms) after looking
  over the whole town, 38 MB at 2x, 85 MB at 3x to 6x (at a pixel ratio of 2 one scale for all three, so going between them redraws nothing; at 1 they are drawn at 3, 4 and 6); a cap of 8 measured 151
  MB for edges a little crisper at 4x and 6x.
  At a new zoom the sprites in view are made in one frame of 2 to 5 ms (the 8 ms budget is not reached: few sprites are in view up close).
  **Cover sprites**: a building drawn as a 3D model still needs its sprite, only to read what hides a figure behind it and where its sign stands, both in world px; it is made in its own small cache at
  one world px a pixel (`Renderer.coverSprites`, on the same time budget and look change as the main one), never at the zoom's scale (a farm's was 3.5 MB at 6x); once the model's kit is built the cover
  is a box over the footprint as high as the model (`mcov:{size}:{px}`, `coverArt.js`, the height measured from the kit by `ModelPass.coverPx`), not the art's silhouette, which stands a different height
  (a fort's rampart: 17 px as a model, 36 as art), and until then the art's cover: 145 MB of the city's sprites at 6x before, 85 after; 64 MB at 2x before, 38 after.
* **Draw calls**: keep them down in the per-tile passes.
  Chromium flushes a canvas mid-frame past a few thousand draw calls, which roughly doubled the frame time when zoomed out, so edge blends are painted into the ground tile's sprite (`groundBlendSpec`)
  instead of drawn as a second sprite.
  Test zoomed-out views (`zoom=0`) after adding anything per tile.
  Turning the view adds no draw calls: with the whole Large map on screen at the widest zoom (4200 x 2200, the demo city, so every turn draws the same things) a frame took 94.8 ms unturned (94.5 before
  the view could turn) and 95.0 to 95.8 ms at turns 1 to 3 when it came in.
  On a 1600 x 900 screen the odd turns frame a differently shaped piece of the map (a quarter turn of the tiles is not one of the screen), so they can hold more objects and cost more for that alone
  (22.8 ms unturned, 23.3 to 24.1 ms turned, on Large).
* **Collection and back ends** (`items.js`, `canvasBackend.js`, `render3d/`): `Renderer.render()` works out what to draw and a back end draws it, told in this order each frame: `begin()`; the ground in
  the view's rows (`ground(spr, wx, wy)`, an overlay's tint `groundFill`, a sun glint `groundLive(draw, box)`); building shadows (`fill(pts, color)`); the sorted items (`items(list)`: `K_STRIP` sprites
  with their depth `d`, strip `j` of `n` and alpha, and the kinds painted live each frame, which `Renderer.drawLive(ctx, it)` paints onto whatever 2D context it is given); buildings with a 3D model
  (`model(b, place)`, only where `hasModel(type)` says so); then, for a back end that composes (WebGL), `post(layers)` with what lies over the scene and under the night (particles, gulls, cloud puffs,
  flocks, the night's tint and lights, the lightning's flash); then `present()`.
  With Classic, the renderer paints those itself on #view after the scene, as it always did.
  The rest (the weather's drops and flakes, signs, tool previews, coverage and outlines) the renderer paints on its 2D context: #view's with Classic, the transparent overlay canvas's with WebGL (see
  "Composition, render scale and the performance readout").
  Both back ends place a sprite through `spriteRect()` (device px: whole pixels 1:1, or stretched with strips snapped to whole pixels), so a sprite lands on the same pixels either way.
  A back end whose `drawsGround` is true this frame (the WebGL one with its 3D ground, see "The 3D ground") draws the ground itself: the renderer then leaves out the ground's sprites (terrain, shores,
  roads, plazas, rubble, sun glints) but still tells it the overlay tints and building shadows, and leaves out the 2D shadow of a building whose model casts a real one (`modelShadows`).
  The Classic back end (`canvasBackend.js`, the default) is the old drawing call for call: its picture is pixel-identical to v0.19.13's (12 views: four view turns by day and night, the widest and
  closest zoom, an overlay, a selected fort).
  `Renderer.setBackend()` swaps them (`App.applyRenderer()`: Settings > Renderer, or `?renderer=3d`); `Renderer.be` is the one drawing this frame, the Classic one while WebGL cannot (`ready` false);
  `stats.backend` says which.
* **The WebGL back end** (`render3d/webglBackend.js`, three.js, beta): every sprite is a textured quad on the device px `spriteRect()` gives.
  A sprite's canvas is uploaded once as a texture and freed when the sprite cache lets the sprite go (`SpriteCache.onDrop`: a zoom level dropped, last month's look, a snow level, `clear()` on a pixel
  ratio change).
  What is painted live each frame is painted by the same functions into a cell of one live-art texture (`liveBox.js` sizes each cell from the art's measured reach; only the rows used are uploaded),
  drawn as a quad in its place in the order; fills are triangles.
  Quads are batched in the painter's order, up to 16 textures a draw call (a slot per vertex, the fragment shader picks the texture; an atlas of all sprites would make it one call, not needed yet: 113
  to 325 draw calls a frame on a 1600 x 900 screen, 1,697 for the whole Uber map).
  The camera (`projection.js aimCamera`) is a real orthographic three.js camera framing exactly the 2D camera's world px rectangle at its scale: turned 45 degrees about the vertical and looking down at
  the angle whose sine is HALF_H / HALF_W (30 degrees), in a 3D world of the VIEW's tiles (x = u, z = v, y up), so a view turn needs no camera move and `screenToTile`, `toScreen` and picking are
  untouched.
  Colors pass as bytes (three.js's color management off, no output conversion; textures premultiplied and blended ONE, ONE_MINUS_SRC_ALPHA, as the 2D canvas blends).
  Its canvas is on the page under the renderer's 2D overlay and #view (`Renderer.mountLayers`); until v0.20.8 `present()` copied its picture onto the 2D canvas every frame instead.
  A lost context (`webglcontextlost`) hands the drawing to Classic until `webglcontextrestored`.
  Against Classic the picture differs by 1 level of rounding on blended shadows and tints and on antialiased edges (0.6 to 8% of pixels, nearly all by 1) and in the models.
  Frame times, headless (`stats.drawCalls`, `textures`, `live`, `liveTexture` count its work): on a GPU (RTX 5060 Ti, D3D11), Large map at 1600 x 900, Classic 16.7 / 38.8 / 16.7 ms a frame at 1x / 0.5x
  / 2x and WebGL 16.6 in all three; the whole Large map at 0.5x on 4200 x 2200 113.5 ms against 16.6, Uber 230.7 against 28.8.
  Under SwiftShader (software WebGL, as in CI) every WebGL frame pays a software GPU's fixed costs: 50 to 150 ms at 1600 x 900 against Classic's 17 to 100, though the whole Large map is still faster
  (77.7 against 306.7 ms).
* **Depth with 3D models**: models are drawn first (see "The look lab's models in the game"), with the depth buffer on; then the quads in the painter's order, each tested against the depth the models
  wrote but writing none.
  Among themselves quads keep the 2D order exactly; a model hides what is behind it pixel by pixel, and what is in front of it is blended over it.
  Sprites and models share one depth measure (`projection.js`): D = u + v + z / 48 tiles for a point of the view z px up (the 2D renderer's x + y on the ground, nearer the higher).
  Ground quads lie on the ground (`groundDepth`, a little further back, so a tile never paints over a model's foot); the other quads stand up like cardboard cutouts on the ground line of their sort
  depth `d` (`standDepth`), so a walker in front of a tall model is in front of it at every height of his figure and one behind it is hidden.
* **3D models**: see "The look lab's models in the game" below: the well and the fountain are the lab's models, instanced, at a level of detail by the zoom, in the 3D ground's light.
  A modelled building's sprite is still made and its strips kept in `coverStrips` (not drawn): a figure behind it is hidden where the sprite would be, and the building is picked by its footprint
  (`app.js clickTile`) as always.
  The night and the weather's tint and its signs apply as to a sprite; its 2D shadow too, except at Ground High, where it casts its real one.
* **Depth sorting**: flat things (terrain, roads, rubble) draw first.
  Everything tall is sorted by the x + y of its front point (in view tiles: the painter's order turns with the view).
  Multi-tile buildings are cut into half-tile-wide vertical **strips**, each sorted by the front-most footprint tile it covers.
  That is what lets a walker pass correctly in front of and behind a colosseum with a simple sort.
  A strip is a whole screen column of the sprite (back walls, yard and front walls in one), so a soldier in his fort's yard is drawn just after the fort's last strip (`Renderer.yardDepth()`, before its
  flag cloth); his yard spot keeps him clear of the walls in front of him.
* **Picking figures** (`pickWalker`, `pickUnit`): each frame keeps where every walker and land unit was drawn and at what depth (`walkerSpots`, `unitSpots`, with `d`) and the building strip items it
  drew (`coverStrips`: sprite, anchor, strip j of n and depth).
  A click finds the figures whose box holds the point, and one is hidden there only if a building strip drawn after him (a greater depth) is opaque at that pixel (`coverDepthAt()`: the strip's own
  column, the sprite pixel that `blit`/`blitStrip` put there at any zoom or view turn, alpha 128 or more, read with `getImageData` on the sprite's canvas).
  Pixels are read only on a click, for the first figure that asks, never per frame.
  Before, a building was a box as tall as its sprite over its whole footprint, flag poles and all, and hid figures standing in plain view beside it.
  Ships of war are picked by `pickShip` (no cover test: a hull click wins over the building on that tile).
* **Overlays** (`overlays.js`): tile tints and info columns; non-relevant buildings drawn as flat footprints.
  The crime overlay's columns and words come from `ui/crimeInfo.js`, the health overlay's (disease risk, sick homes in `SICK_COLOR`) from `ui/healthInfo.js`; the Problems overlay (`ui/problems.js`) puts
  sick homes and homes in unrest ahead of what a home lacks.
* **Turned art** (`turn.js`): any building can be drawn turned 0 to 3 quarter turns clockwise (turn 1 takes the art's +u edge to +v), a pure function of its art and the turn, so the view rotation can
  draw a building at `(b.turn + view turn) & 3` with no art of its own.
  Art is still written for turn 0, back to front.
  `buildingSpec(..., turn)` draws through `drawTurned()`: at turn 0 it draws straight onto the canvas as it always did; turned, `P()` and the primitives turn (u, v) inside the footprint (`turnUV`),
  `box()` and the roofs turn their rectangle and draw the faces seen after the turn (an odd turn swaps a gable's ridge axis), `windows()` show on the seen face of their axis (a wall's windows run all
  round it), and `door()` stays where it is: turned away it is drawn on the hidden face, under the walls, and records no night light.
  Meanwhile the canvas is a recorder (`TurnRecorder`): every paint call is kept with its state and path in **units** (one primitive each, or the direct canvas calls that follow the `P()` points that
  placed them, as tall as 12 px unless they lie flat on one wall), each with its box in turned (u, v, z); `sortUnits()` orders them back to front (A first when it lies wholly on the far side of B along
  u or v, or below it along z; units apart on the screen are left alone; two that overlap keep their drawing order, unless one is a face (`decal()`, or a flat vertical polygon), which goes in front of
  what is on its inner side and behind what is on its outer side once it looks away), then the recording is replayed onto the canvas.
  Hand fixes for art that assumed its facing: a gable's pediment and its emblem, the arch's face and the big statue's inscription are `decal()` faces; the theater's bowl is drawn through footprint
  points; the iron mine's hill has its far sides; the ranch fence goes rail by rail; a 2x2 block of homes draws each home in its own square (`withOrigin()`); round or square-symmetric buildings
  (`SAME_EVERY_WAY`: the well, fountain, reservoir, arenas, oracle and small statue) draw as written at any turn.
  Live details turn too: flags (`flagsFor(type, size, turn)`), the altar flame (`templeAltar(S, turn)`), kiln smoke and forge sparks, the theater's crowd, night windows and torches
  (`lightsOf(..., turn)`), and the warehouse's and granary's stock (`drawTurnedOver()`: the stock and the building's own walls, recorded once per type, turn and snow, sorted together; only the stock is
  painted, each piece followed by the walls in front of it that overlap it, so a wall in front covers it again and nothing translucent is painted twice).
  Round buildings' night torches stay put (`lightsOf` uses turn 0 for `SAME_EVERY_WAY`), and a hippodrome's ghost is drawn back to front (`ghostOrder()`).
  The races are laid on the turned track by `raceSpot()`.
  `tests/e2e/artsheet.html?turns=1` shows every building and home level at the four turns (`turns=temple,farm` for some kinds, `snow=1` under snow) and the whole hippodrome each way.
* **Building sprite keys** are `b:{type}:{size}:{variant}:{state}` (`buildingKey()` in `renderer.js`; `state` from `artState()`: a home's level, a farm's growth, a garden's or statue's 1 once its care
  is down to 60% or less (`NEGLECT_STEP`; drawn dry and dull, `neglectTint()`)...), then `:t{turn}` for a building drawn turned (`turnKey()` of `artTurn(b, view turn)`, its own turn plus the view's;
  nothing at 0, so unturned keys are as they always were, and a building turned 3 seen at view turn 1 shares the unturned sprite), then `:sick` for a sick home (drawn a little pale with a pale cloth on
  a pole, `sickSign()` in `buildingArt.js`), then the snow suffix `~n{level}`, which stays last so a look change can drop sprites by suffix.
* **Fishing and races** (looks only): a fishing boat (`drawFishingBoat()`) shows its state (sail up under way, the net cast with a ring of floats while fishing, a basket of fish on the way home); gulls
  over each fishing ground (`drawGulls()` in `waterArt.js`, `Renderer.drawFishingGrounds()`, drawn still with reduced motion).
  The hippodrome's three sprites share one design (`hippodromeArt.js`, state = section).
  While races run, three chariots lap the spina (`Renderer.raceItems()`): each is queued just after the strip of its section's sprite that holds it (strips are screen columns drawn at their front tile's
  depth), or the track would paint over it.
  The charioteer and a chariot maker's team are drawn as a chariot and pair (`drawChariot()`).
  The shipyard's art state is its water side plus the hull on the slip (none, ribs, planked); the wharf's its water side plus baskets of fish while it holds a catch.
* **The raw producers and the workshops** (Classic) are drawn as their 3D models are designed, in the models' metres (`indU`, `indV`, `IND_H` in `buildingArt.js`; the plan of `render3d/models/clayPit.js` and its siblings).
  Their art state (`industryArtState()`) is bit 0 set when the building has no staff (shut: the lantern cold, a producer's tools leaning, a workshop boarded up and its fire out), then the stores as steps of 0 to 3 (none, a third, two thirds, full, as the models read them: `stockStep`).
  A producer has one store (x2); a workshop has its raw material, a second raw material (the Fletcher's iron) and its product, two bits each, so a sprite key carries at most 128 looks and only the ones a city shows are ever drawn.
  State 0 is staffed and empty, which is also the placement ghost's look.
  The kiln's vent, the forge's flue and the bloomery's stack are where the renderer starts their smoke (`SMOKE_AT` in `renderer.js`).
  A turned sprite sorts its units pairwise, and one tie that cycles can put a whole wall in front of everything inside it: so each fitting is one unit (`indUnit`), the shed's interior is one unit, the roof is boxed above the walls' tops, and long fences and lines are cut in pieces.
  `tests/e2e/artsheet.html?industry=1` shows all twelve staffed and empty, staffed and full, idle, and turned.
* **Walkers** are drawn live each frame (`walkerArt.js`), not cached, so they have no sprite keys.
  A walker type's `item` picks what it carries; the criminals have their own: a protester shakes a `placard`, a hooded thief carries a `sack`, a rioter waves a flickering `torch` (the raised arms bob
  with the clock, visual only).
* **Carts** show their cargo (`render/cargoArt.js`): each good has its own item (sacks of wheat, crates of vegetables and fruit, baskets of olives and grapes, joints of meat, clay lumps, logs, iron
  ingots, marble blocks, pots, pale oil and dark wine amphorae, tables and chairs, shields with spears, sheaves of arrows, bundles of flax with blue flowers at their heads, bolts of linen, stacks of
  folded clothes in two dyes) in a `layout` (`pile`, `row` or `layers`); a good missing from `CARGO_ART` gets a block in its `GOODS` color.
  The load shows as 1 to 4 items against what the cart holds (`cargoLevel`), and what it holds depends on who sent it (`cartCapacity`: a farm's wagon `FARM_CART_LOAD`, a warehouse's single lot
  `CART_CAPACITY`, everyone else `CART_LOAD`), so the renderer passes the sending building's def to `drawWalker`.
  A farm's cart is a longer four-wheeled wagon drawn by an ox; horses (`LED_GOODS`) are led on a rope behind the drover, one per 100 units, and a ranch's drover walks home with only the rope.
  A caravan's mule carries plain bales on its way in and, on its way out, the goods it bought (`walker.packs`, set by `caravanArrive()`; art only, the sim never reads it; saved with the walker, and a
  save without it just shows bales).
  All of it is a few shapes per item, drawn live; `tests/e2e/artsheet.html?carts=1` shows every good at two loads, both facings.
* **Life in the picture** (visual only, never touches the sim): buildings cast soft shadows to the lower right (drawn after the ground, before objects; `shadowLength()` in `buildingArt.js`); new
  buildings rise out of the ground with a dust puff; forests sway using 5 cached wind frames whose phase rolls across the map; water glints; working fountains spray; fires glow and throw embers; homes
  smoke; smithies throw sparks.
  `ambient.js` draws drifting cloud shadows and passing birds.
  Settings can turn the ambient layer off, and the OS reduced-motion preference disables all decorative motion.
* **Live details** (`liveArt.js`): drawn every frame on top of their building as `K_EXTRA` items right after its strips: flag cloth (the sprite only has the poles when drawn with `live = true`;
  `FLAG_SPECS` in `buildingArt.js` lists every flag), shoppers along the front of a stocked market, spectators in theaters and arenas while a show is booked (seats hidden by the stage or the arena floor
  are skipped), the temple altar fire.
* **Terrain**: 8 ground variants per land type.
  Where two kinds of ground meet, a wavy fringe of the stronger one (forest floor > grass > meadow > sand > rock, `BLEND_RANK`) is painted onto the weaker tile.
  The packed blend code per tile is cached (`Renderer.blendAt`) until `map.revision` changes.
* **Order of a frame** (the same with either back end; with WebGL everything up to the flash is drawn on the GPU, the rest on the 2D overlay): ground, building shadows, sorted objects, particles, cloud
  shade and birds, then the **night** (`lighting.js`: the scene is multiplied by a half-resolution light map filled with the sky tint plus warm pools of light, then window/torch/fire glows are added),
  then **rain/snow/lightning** (`weather.js`), then the red **no-road signs** (`drawNoRoadSign()` in `liveArt.js`, over every building in view for which `lacksRoad()` holds; never smaller than its
  zoom-1 size, about 20 CSS px across, shown under overlays too; `stats.noRoad` counts them), then tool previews, radius hints and selection outlines, so those are never darkened.
  A building ghost on a spot with no road it could use is drawn in the warning color (its own sprite key, `...:noroad`, before the snow suffix; `tintedSpec()`), with the edge tiles where a road would
  serve it picked out (`accessEdgeTiles()`; `stats.ghostNoRoad`, `stats.roadEdges`), and `ui.js` puts the warning by the cursor in the tooltip's `warn` style.
* **Day, season, weather** are derived per frame in `Renderer.updateEnvironment()`: time of day from `game.time.totalTicks` (`dayTime`, `DAY_TICKS`), the season palette from `game.time.month` and the
  snow cover level (`seasonPalette(month, snow)`; `MONTH_LOOK` places each month among the four looks, and ground/tree/blend sprite keys end in `~p{look}[n{snow level}]`, building and rock keys in
  `~n{level}` while snow lies), and the weather state machine advanced by the game ticks that passed (so it pauses with the game).
  Seasons are calendar data (`sim/time.js` `seasonOf`, `SEASON_NAMES`, `GameTime.season()`; Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov fall); `weather.js` re-exports them.
  The weather draws a new spell when the season changes and `seasonalKind()` keeps rain and storms out of winter and snow out of the other seasons; `Renderer.attach()` calls `weather.reset()` so a new
  or loaded game opens clear and without snow.
  Snow **cover** (`weather.cover`, 0..1) builds while it snows and melts after (slowly in winter, fast in spring); it is quantized to `coverLevel` 0..3 with a little hysteresis, and the art bakes it
  into the sprites (white ground, snow-capped trees and rocks, snow on roofs via `setRoofSnow()` in `draw.js`, white fields), so there are no extra draws per frame.
  A **look change** (new month or snow level) is prepared, then swapped: `SpriteCache.get(key, spec, fallback)` keeps returning the old look's sprite while the new one is drawn within a 4 ms budget per
  frame (`pending` counts what is missing); the first frame that ends with nothing pending drops the old sprites (`finishLookChange`), so the next frame shows the new look whole.
  When changes overlap (snow deepening again before the last level is ready), `lookStep()` keeps the complete old look as the stand-in and drops the half-made one.
  A new or loaded game switches at once (`lookHard`).
  Window positions for night lights come from the art itself: `draw.js` records where `windows()` and `door()` put openings when the art is drawn into `recordingContext()`.
* **Coverage hints**: clicking a well/fountain/reservoir, or placing one, paints its supply area (dark blue) over the area already covered by that kind (pale blue, read from the sim's water layer).
  **Water hints** (`waterHintLayers`): while a tool is in hand, the water already there is tinted faintly under everything else: with the Housing tool, well water (palest) and fountain water (a stronger
  blue); with a building that needs piped water (fountain, baths), the reservoirs' piped area.
  Each tile is filled once with its strongest layer, each layer gets a thin outline, and tiles the coverage preview paints are left to it (`drawWaterHints`, counts in `stats.waterHint`).
* **Bridges** (`bridgeProfile.js`, `terrainArt.js` `bridgeSpec`, `bridgeFootSpec`, `lowBridgeSpec`): the deck's height along a run of bridge tiles comes from the map alone (`bridgeProfile()`: the run
  scanned each way along `bridgeAxis()`, which a bridge neighbour decides before any road does).
  The ship bridge stands `BRIDGE_DECK_Z` (33 px) over the water, over a merchantman's mast (the deck's width and far parapet hide 13 px more than its height; a test measures the ships' art against it),
  and climbs from each bank on a ramp 1.5 tiles long: from the middle of the bank's road tile (its foot, `bridgeFeet()`, drawn on that road tile, so a road joining there from the side meets it at road
  level) to the far edge of the first water tile.
  A bank tile with a gate, an aqueduct, a roadblock or a building keeps its look and the ramp starts at the water's edge instead; a run that ends at more water stays up.
  A junction is a level landing the ramps climb from at their usual slope (`runOf()` holds, `crossings()`): a road on land beside a run's first or last tile (a shore road at a lake's corner, the
  Imperial road leaving its last water tile sideways) holds that tile at road level, and a tile where two bridges cross (a neighbour across it running the other way; one alongside running the same way
  is no crossing) is held at the lower of the two decks over it, so both runs meet it level; such a level tile leaves out its parapet on the joining side and runs its deck to the tile's edge
  (`bridgeLook().open`, `bridgeSpec` `open`).
  The low bridge (`LOW_BRIDGE_DECK_Z`, 5 px) climbs over the first and last half tile of water.
  Each tile is drawn with its deck's heights at its near edge, middle and far edge, ordered as the view turn sees them (`bridgeLook()`), and `bridgeSpan()` lifts anyone on it by those same heights read
  between the three points (`deckLift()`), so feet stay on the deck on a ramp at every turn.
  A ship bridge tile draws the pier at its far end (+t in the view): the near pier is the previous tile's, drawn earlier, so a ship under the tile (drawn just before its deck) shows in front of the near
  pier and behind the far one, its hull through the arch and its mast behind the deck.
  Over a ramp a mast would stick up through the bridge, so a ship under a deck is drawn clipped (`mastClip()`, `Renderer.clipTo()`): cut where the deck over it is, as if its mast were struck, and never
  above the bridge's far parapet.
  The strike takes the first fifth of a tile past the far edge (the cut comes down from over the masthead, so the mast sinks behind the far parapet), and once the ship's middle is past the near face it
  is drawn in two pieces: the hull behind the face's plane before the deck, the rest after it (`SHIP_IN_FRONT`), cut first at the arch's crown and rising clear of the mast before it leaves the tile.
  A fort's rally standard on a bridge stands on the deck with its men (a station's flag stays on the water).
  The run's first tile in the view draws its own near support.
  Sprite keys: `br{axis}{h0}.{hm}.{h1}[a][o{open}]` (ship bridge, `a` for that support, `o` with the open sides: 1 far, 2 near), `brf{axis}{+|-}{h}` (a foot, climbing toward the front or the back of the
  view), both with the snow suffix `~n{level}` (snow caps the parapets and cutwaters; the deck stays clear like the roads), and `brl{axis}{h0}.{hm}.{h1}` (low bridge, no snow).
* **Aqueducts** (`terrainArt.js` `aqueductSpec`): cached sprites keyed by their connection mask (`aqueductMaskAt`: the low four bits are the connections, the next four mark which of them are reservoirs,
  where the channel steps down to the rim) and by whether the tile is a road (a straight aqueduct over a road is drawn as a bridge with one wide arch).
* **Temples** (`buildingArt.js` `TEMPLE_LOOKS`): one look per god (roof, walls, pediment and emblem, a piece in front).
  The pediment is the god's color (`GODS[g].color`, which its priests wear), and no two roofs or pediments are near the same color (a test holds them apart), so the five read apart in the build menu's
  small icons.
* **Military layer** (`militaryArt.js`): walls/gates are cached sprites keyed by their neighbor mask (like aqueducts; the WebGL back end draws them as 3D models instead: see "The town walls in the
  game"); soldiers, raiders, arrows, sling stones, fire pots and rally flags are drawn live each frame and depth-sorted with everything else.
  Ships of war (`shipArt.js`: the liburnian's two banks of oars stroke with the distance rowed, its sail furled in battle and at rest; the raider ship shows the warriors still aboard) are drawn the same
  way; the renderer keeps where each was drawn (`shipSpots`) so a click picks one (`pickShip`) for its panel.
  A selected naval station shows the water its squadron guards (`drawSeaGuard`).
  The Navalia and the Naval Station are cached sprites (`navyArt.js`), turned to the water like the dock (`state` = `waterSide`, plus the hull on the navalia's slip).
  A waterside building out over the water adds `OVER_WATER_ART` (16) to its art state and is drawn by its own pier art (`dockQuayArt`, `wharfPierArt`, `shipyardPierArt`, `navaliaPierArt`,
  `stationPierArt`, `portusPierArt`): its rows on the water as a deck on timber piles or stone piers (`waterArt.js pierDeck`, boxes, so every view turn orders them) with the renderer's water tiles
  showing under and between them; one wholly on land from an older save keeps its old drawing.
  Caesar's legionaries are drawn as Roman soldiers (armor, helmet, the legionary's shield and sword) in purple with a white plume, never with the raiders' hair, over the enemy's red shadow.
  A triumphal arch (`triumphalArchArt`, `state` = `axis`) leaves its middle strip unpainted so the road drawn on the ground shows through, with the piers either side, the attic and its gilded team on
  top, the vault's curve on the face the road comes out of.
* **Rally flags** (a deployed fort's standard, a deployed station's flag): the renderer keeps where each was drawn (`flagSpots`), and `pickFlag` finds the one under a screen point by the standard's own
  shape, never smaller than about 12 x 30 CSS px.
  `input.js` asks it first on a left press with no tool and no deploy pick (only a ship's hull, `pickShip(.., true)`, wins over it), so a flag beats the soldiers, walkers and buildings under it; the
  press is then a flag press (`input.flag`), never a pan: released within the click slop it opens the fort (`app.clickFlag`), moved further it sets `renderer.flagDrag` ({ id, x, y }: the map tile under
  the pointer, recomputed each frame so keys and zoom keep it true), and the renderer fades the flag where it stands and draws the ghost standard (`drawGhostStandard`, red where `rallyTarget` says no)
  where it would go.
  Let go over the canvas (`overCanvas`: not over a panel) it calls `app.dropFlag`; Esc, a second finger or a cancelled pointer drops nothing.
  A fort's number is drawn over its standard (`drawStandardNumber`, left out zoomed far out).
* **Empire map** (`ui/empireMap.js` draws it, `ui/empire.js` is the full screen): one renderer for the Trade advisor's small map (a snapshot) and the Empire screen (redrawn every frame), in a 100 x 60
  map-unit space.
  The geography is `data/empireGeo.js`: coasts, islands, gulfs, rivers, mountain rows and region names written as longitude and latitude and projected equirectangularly (10 W to 37 E, 48 N to 26.5 N, so
  a degree of longitude is about 0.76 of one of latitude, true near 40 N); `at(lon, lat)` places a city (`pos` in `TRADE_PARTNERS`, `SITES`, `ROME_POS` all use it) and `isLand(p)` answers land or water
  by point in polygon (the sea ring less the islands, plus the Red Sea gulfs and lakes).
  Each partner's route comes from `routePath(site, id)` (`data/empireRoutes.js`: the shortest way over the roads or lanes from the province's site, drawn as a curve), which keeps caravans on land and
  ships on water; a test walks every curve of every mission's site and every sandbox site, and the star is drawn at the site (`homeSiteId`).
  Names are placed last (`placeLabels`): each on the first side of its marker where it hits no other name or marker.
  Travelers are read from timers the sim already keeps, never simulated: `empireTravelers(game)` puts a caravan or ship on its route for the last `shownTripDays` before the route's `nextVisit` (its
  `tripDays`, at least 2, never more than the shortest gap between visits, so a route has at most one traveler out), positioned by the share of the trip done along the curve, with the day's fraction
  from `time.tick` so it glides.
  Until a route's first trader has called (`visits` 0) it is shown over `firstVisitDays` (`sim/trade.js`): that trader set out the day the route opened, so it starts at its city rather than partway
  along.
  A warband closes in over the `RUMOUR_MONTHS` (6) before `nextRaidMonth`: while only rumoured (`warnStage` 1, no `warned`) from the site's `frontier` (`frontierDir`) with no number, once scouted
  (`military.warned`) from its compass side, half way in at the scouts' report (one coming by sea, `warned.sea`, sails in a longship on the nearest side round from it whose whole way in is sea; one by
  land walks on the nearest side whose way in is all land; from a little nearer where no side is: `warbandPoint(site, dir, frac, sea)`); raiders in the province show beside the city, as do Caesar's
  legions camped there, each on the first spot over land (`markerSpots(site)`).
  Armies (`empireArmies(game)`): Caesar's legions on the road from Rome to just short of the province (`legionRoad(site)`, along the roads) by the share of their countdown gone (`legionSummary`), then
  beside it while on the map; a distant battle's threatened city (`drawBattleCity`), the enemy on its straight line (`enemyLine`) by `enemyToGo`, and the province's troops on their way (`marchLine`
  smoothed, gliding toward next month's place) or home (`homeIn` of `homeTotal`), from `battleSummary` (`sim/battle.js`).
  It is pure (tested in node: `tests/empire.test.mjs`, including that reading it changes no state).
  A message with `empire` (a traveler kind) opens the screen with that traveler picked out (`EmpireView.focus`: hovered, so ringed and read out) instead of gliding to a tile
  (`ui/messages.js openMessage`).
  Figures and labels grow on small canvases (`figureScale`) and clicks are tested against the middle of a figure as drawn (`figureCenter`).
  The screen is modal kind `empire`: like the Advisors the game runs behind it and the keyboard shortcuts work (`App.blockingModal`); its side panel sections are rebuilt only when their text changes,
  and not while a press inside the panel is held (the days tick by every second or two, and a button rebuilt between press and release would never get its click).
* **Map gates** (`liveArt.js` `drawMapGate`, `K_GATE` items): a stone gateway over the Imperial road at `map.entry` (green pennants) and `map.exit` (red), with torches at night.
  Mapgen lays the road straight in from the edge for `ROAD_STUB` tiles at each end, so `map.entryDir` / `map.exitDir` (saved with the map) always point straight in and the gates face the edge;
  `mapGateOffset()` stands the pillars across the road (older saves work the direction out from the roads around the tile); each gate is two items (back pillar, then lintel and front pillar) so walkers
  pass between them.

## The look lab and the 3D look

The bar for the 3D art is set on one building before any of it goes into the game: the public well in a Pompeian street, drawn as the WebGL back end should one day draw the city.
`node scripts/build.mjs --lab --out <file>` builds `src/dev/lab.js` into `src/dev/lab.html`: one self-contained page (three.js and its addons bundled, about 770 KB, nothing fetched), which works on a
phone and can be shared as a claude.ai artifact.
The game's build does not include the lab; the game's WebGL back end uses the look for its ground (see "The 3D ground") and draws the lab's well and fountain in its materials (see "The look lab's
models in the game").

* **The picture** (`render3d/look.js`): linear light, sRGB output and ACES filmic tone mapping (AgX was tried: it turned the warm stone grey-green).
  A sun (or the moon) with a 4096 shadow map over a tight box round the scene (soft PCF, Vogel disk); the sky as image-based light: three's `Sky` (Preetham's daylight model, with its clouds) or a
  gradient night sky, plus a warm ground disc for the light bounced from below (without it, a blue dome alone lights the shade and every warm stone goes green), rendered into a PMREM environment.
  The post chain: GTAO rendered first (its result is a texture the materials read), the scene into a 4x MSAA target, bloom (only what is far brighter than daylight: the flames, the lantern), tone
  mapping, a colour grade (contrast, saturation, lift and gain, vignette, half a step of dither against banding), SMAA.
  `MOODS` holds day, golden hour, night and winter in one table: sun, sky, bounce, environment strength, exposure, backdrop, bloom, grade, lamps, snow and wet, the grass tint.
  `gameCamera()` is the game's own view in metres (a tile is 4 m): orthographic, 30 degrees down and turned 45 as `projection.js`, a tile `TILE_LEN * zoom` px along the screen as a sprite (tested at
  zoom 2 and 4), turned by quarter turns.
  The sun turns with the view, as the 2D art keeps its light at the upper left at every turn.
* **Materials** (`render3d/materials.js`): physically based materials shared by key, each on a procedural surface (`surfaces.js`: limestone, travertine, basalt paving, tufa, cocciopesto, plaster, oak,
  bronze, iron, earth, rope, wool, terracotta, water ripples, the grey lava of a plain fountain's slabs, white marble), painted from noise on the GPU (`paint/`: periodic gradient noise, Voronoi cells
  with the true distance to their borders, height fields, normal maps by Sobel, cavity) as tiling albedo, normal and occlusion/roughness/metalness textures.
  UVs are in metres and each surface says how many metres one repeat covers.
  Every material carries one shader patch (`patchLook`, one program key for all: what differs between materials, the snow that sticks, the wetness, the grass's sway, a town wall's textures read at the
  world's metres (`worldUV`), is in uniforms, never defines; a material without a surface takes 1 x 1 maps, water and ice the same features, so the well's street is three programs and the flame's): the
  screen-space AO darkens the sky's and the environment's light and only a third of the sun's (AO on direct light is what makes SSAO look dirty); snow settles by the facing of the shaded surface, broken
  by world noise, thicker in nooks (dark AO), never on overhangs, filling joints (it cancels the texture's occlusion under it), in patches where little sticks (`snow` per material: a trodden street
  0.6); stone darkens where wet; grass sways, turns to straw and sinks in winter; the world fades into the backdrop on a square past the patch (a diamond on screen, like a piece of the game's map).
  The textures are painted on the GPU before the first frame (see "How textures are made").
* **The warm-up** (`look.warm`, `warmLook`): on a cold GPU cache compiling programs is most of a start (ANGLE's D3D11 takes a few hundred milliseconds for a lit material's), and a program compiled at
  its first draw stalls the page.
  So every program a frame needs is compiled at once, in the background (`compileAsync`, KHR_parallel_shader_compile, ANGLE's threads side by side), before the first frame: a dry run of the composer
  whose `renderer.render` compiles instead of drawing, so each pass's materials compile under the very target it draws into (a program depends on it: linear or the screen, tone mapped or not; compiled
  for the screen, the scene's materials were made twice) and GTAO's override material for each kind of mesh; the sky's light made in the same dry run (lit for real by `setMood` once its programs are
  made); the shadow maps' depth and distance materials on copies of the casters.
  Lights never come and go (the torch hangs from the scene, not the street the Ground scene hides): a light's count and shadows are compiled into every program.
  What the first frame does not need is compiled after it (`later`: the Ground scene's program, the slowest; `variants`: the lamps casting their shadows at night).
  The bloom's five blurs share one program (kernels padded with taps of no weight).
  A tour of the scenes and moods makes one more program (a lamp's shadow, at the first night).
* **Models** (`render3d/models/`, in metres, the tile's middle at the origin on the street's surface; the game's models are in tiles, so 1/4): `well.js` (the puteal turned from a profile with a moulded
  foot and lip, 36 S-shaped flutes and three rope grooves; two steps of seeded, bevelled, never-alike travertine blocks; the timber frame, iron shoes and straps, the pulley in its fork, the rope as
  tubes over the pulley, round the post and coiled on the step; the bronze bucket with its dent; the trough of clamped slabs; the lantern; `WELL` holds the measures, `wellLife()` swings the bucket and
  rope), `fountain.js` (the street fountain in four looks, below), `street.js` (displaced basalt paving ending in a row of edge stones, kerb, pavement, earth and 9,000 instanced grass blades, the house
  with its door, window, tiled roof and a torch) and `figure.js` (a 1.7 m mannequin).
  `shapes.js` has the helpers: `revolve()` (a profile turned, a hook to carve it, the seam's normals joined, vertex colour for grime and baked occlusion), `block()` (a rounded box pushed out of square
  by a seeded wobble, UVs projected in metres), `tube()`, `frameSweep()` (a profile run round a rectangle, mitred at the corners: a moulded basin, a pillar's cap), `merge()` (one mesh per material: the
  well is 13 meshes).
  Every model takes a level of detail (`lod` 0 to 2, below).
* **The street fountain** (`render3d/models/fountain.js`, F in the lab: `src/dev/labFountain.js`): a Roman street fountain (lacus) in four looks, poorest first, each fitting one 4 m tile with its spout
  at the back (-z): **1, a lava lacus** as most of Pompeii's forty-odd are (four thick slabs of the grey Vesuvian lava on a bottom slab, iron cramps leaded across the corner joints, a squat pillar with
  a spout block and a lead nozzle, the lead pipe up its back, a notch cut in the front slab for the overflow, a few lava flags); **2, a limestone lacus** on a step of limestone blocks, its pillar
  moulded at foot and cap with a carved head of a water god (beard and hair in locks) and a bronze nozzle in its mouth; **3, a marble basin** cut from one block, moulded at rim and foot, on a plinth, a
  fluted column with a bronze lion's head spout, in marble paving inside a travertine kerb; **4, a small nymphaeum**: a marble platform of two steps, a back wall stuccoed Pompeian red with an apsed
  niche lined in blue glass mosaic under a shell, two fluted columns carrying an entablature and a pediment, a nymph pouring from a hydria into a moulded basin, clipped box in terracotta pots.
  Each mesh is tagged with the state that shows it (`userData.when`: always; full, the water standing; flow, the stream, the rings and foam where it falls, the sheet over the notch and the wet stain in
  the street; dry, a puddle of green water on the floor and a pale lime stain; ice, icicles on the lip of a running fountain in a hard frost); `setFountainState` shows a state, `fountainLife(t)` runs
  the water (the stream's ripples scroll along it, the rings' outward: their own copies of the ripple texture, `streamMaterial`, `ringMaterial`; the rings, foam and stains fade at their edges by vertex
  alpha).
  Triangles at detail 0 / 1 / 2: 9.2k / 3.8k / 1.4k, 11.5k / 4.2k / 1.1k, 28.6k / 8.3k / 1.5k, 44.5k / 16.4k / 3.5k; the well 54.9k / 15.7k / 4.5k.
  The lab's Fountain scene puts the four on the well's street, running in front and dry behind, with labels and two figures, through the moods, seasons, snow and rain; Detail 0 / 1 / 2 (L) swaps in the
  simpler versions.
  `window.__lab` adds `fountains`, `setFountainLod(n)`, `fountainTriangles(lod)`.
* **The market, the forum and the warehouse** (`render3d/models/market.js`, `forum.js`, `warehouse.js`; their goods `wares.js`, shared building parts `masonry.js`; K, J, X in the lab:
  `src/dev/labCommerce.js`), each at its true size on its footprint (8, 8 and 12 m), designed from the excavated buildings, not the sprites.
  **The market** is a macellum after Pompeii's (a tholos over a water basin in its court), Puteoli's and Leptis Magna's (marble counters between the tholos's columns, a table of standard measures):
  eight Tuscan columns on a stepped octagon under a cone of tegulae and imbrices with antefixes and a bronze pine cone, a marble labrum of water, four marble fish counters between the columns; round the
  court eight stalls (a way in on each side), masonry counters painted with a dark socle and a red dado and topped with marble, under striped awnings on a timber frame that shade only the vendor (the
  counter top is open to the sky, so the game's camera sees it from the court and over the low wall behind); stuccoed corner piers; a mensa ponderaria with its cavities, spare jars, crates, a bench.
  **The forum** is the town's tax office: a travertine podium with two steps, the office (a statio, a tabularium) stuccoed with a dark socle and a red dado, three doorways framed in travertine with
  panelled studded doors, a tiled gable roof; a portico of four Tuscan columns under an architrave whose marble panel carries an inscription in Roman capitals cut and painted red (TABVLARIVM PVBLICVM,
  strokes of a small font of its own: `GLYPHS`); the counting table (a marble top on trapezophora) with piles of bronze and silver coin, an open purse, a wax tablet and a balance, after the Neumagen
  rent-payment relief; an iron-bound strongbox; a tribunal with a curule chair; a togate statue on an inscribed base.
  **The warehouse** is a horreum after Ostia's (the Horrea Epagathiana's gate: engaged brick columns, entablature, pediment, a marble plaque): brick walls (the `brick` surface: opus testaceum, courses
  of thin bricks of every length in thick grey beds) on a travertine plinth, pilasters, a moulded cornice, slit windows, studded gate doors, a steelyard in the passage, four ranges of rooms opening on
  the court by arched doorways (dark inside), their tiled roofs sloping into the court; one storey and a wide court (7.5 m of the 12) because from the game's camera a wall hides 1.7 times its height of
  ground behind it, and the court is where the stock shows.
  Its court holds eight bays of timber dunnage, four loads (100 units each) to a bay: 32 loads, the game's 3,200.
* **What they hold** (`wares.js`): a warehouse's **load** (`buildLoad`, one square metre, one cart of 100 units) is the good as it was stored: wine in slender Dressel 2-4 amphorae standing and lying,
  oil in globular Dressel 20s, grain in sacks, vegetables, fruit, olives, grapes and fish in heaped baskets, salt meat in barrels, clay in a heap, logs on bearers, iron bars in crossed layers on skids,
  a marble block, flax in bundles, linen in bolts, folded clothes in dyes, red-gloss pottery in a straw-packed crate, furniture (a couch frame, a stool, a chest, a table), shields and pila, arrows in
  crates.
  A market's **display** (`buildDisplay`, a stall's counter, the ground before it, the beam over it) is the good laid out for sale, in three steps tagged `fill1` to `fill3` (a third of the market's cap,
  two thirds, more: `displayStep`), after the painting of the forum's market from the Praedia of Julia Felix: open sacks of grain and the modius, baskets of produce on the counter and bigger ones on the
  ground, joints hanging from the beam, jars and jugs, stacks of red-gloss ware, furniture, folded and hung cloth, marble slabs and a mortar; the fish lies on the tholos's counters (`buildTholosFish`).
  Triangles at detail 0 / 1 / 2: the market 19.6k / 9.0k / 3.7k, the forum 27.0k / 9.1k / 1.7k (its clerk and citizen only close up), the warehouse 13.6k / 7.5k / 3.5k; a load 0.1k to 4.1k / 0.1k to
  2.4k / under 0.2k (wine 3.3k / 1.6k / 0.2k: a warehouse full of wine 120k / 58k / 9k), a market's full stalls and fish 21.1k / 11.1k / 3.3k; produce and fish close up are the things themselves
  (twenty-faced fruit and cabbages heaped in rings, fish laid across a heap), a heap from the middle zooms out.
* **The farms** (`render3d/models/farm.js`, H in the lab: `src/dev/labRural.js`, `labFarms.js`): built from the agricultural writers (Cato, Varro, Columella) and the small farmsteads excavated round
  Pompeii (the Villa Regina at Boscoreale), not from the sprites.
  All eight kinds (3 x 3, 12 m) share a farmhouse (`farmstead.js`) on the strip the 3D ground keeps as a yard (the art's u 0 to 1: x -6 to -2 m): a long house of rubble in lime mortar (`rubble`, a new
  surface) on a footing of bigger stones, limestone quoins, a gable roof of tegulae and imbrices (`rural.js tiledSlope`: courses that step, imbrices over the joints, the rafters' ends under the eaves),
  a smoke vent over the hearth, a loft door with its ladder (the farm's granary, as the writers advise), board shutters and a door, a lararium by the door, firewood and amphorae.
  Each kind's yard and field things (`farmKinds.js`): wheat a threshing floor of beaten clay edged with stones and a straw stack round a pole (biggest after the harvest), sheaves stooked when ripe, the
  grain heaped and the tribulum after; vegetables a wattle fence, a well with a sweep (tolleno) and a stone channel, baskets of the crop; an orchard drying hurdles, ladders and baskets at the harvest;
  an olive grove Cato's trapetum in the open and a shed over the oil jars, cloths under the trees at the harvest; a vineyard a treading vat and dolia sunk to their rims (as at the Villa Regina); flax a
  retting pond, drying racks, stooks of pulled flax; a pig farm a sty of rubble under a lean-to roof, a trough, the pen's fence; a horse ranch a stable block of three stalls, a hay stack, a trough, the
  paddock's fence.
  Trees and vines (`orchard.js`) grow from a seeded skeleton (tapered limbs; a gnarled, split stock for the olive), their leaves small two-sided cards in clusters shaded as one crown (each card's normal
  out of the crown's middle) round a darker core of the same colour, so a crown reads as a mass; apple, pear and fig in the orchard's three rows, the olive silver under its leaves; vines on stakes and a
  pole (vinea jugata) with a lumpy hedge along it; looks by the month (`treeLookOf`: bare in winter, blossom in spring, autumn colours; the olive evergreen), fruit by the step.
  The animals (`livestock.js`): pigs in three coats, rooting or standing; horses in six coats, grazing or head up; each one geometry in one material (`hide`, its coat in vertex colours).
  New surfaces (`surfacesRural.js`): thatch, rubble, bark, wicker.
  Triangles a farm at detail 0 / 1 / 2 (the farmhouse and the kind's things at their ripe step, trees and animals included): wheat 24.0k / 5.4k / 1.3k, vegetables 25.5k / 5.8k / 1.7k, orchard 58.3k /
  15.0k / 3.1k, olive grove 61.2k / 15.7k / 3.5k, vineyard 47.0k / 13.0k / 2.6k, flax 24.3k / 5.1k / 1.5k, pig farm 31.7k / 8.2k / 2.2k, horse ranch 26.5k / 7.1k / 1.7k.
* **The granary** (`render3d/models/granary.js`, U in the lab: `labGranary.js`): after Ostia's horrea (the Grandi Horrea, the Horrea Epagathiana), the Horrea Galbana and the frontier forts' granaries: a
  raised platform at a cart's height with vents in its face (the raised floors that kept grain dry), a square store of rubble with brick bonding courses every metre (opus mixtum), buttresses against the
  grain's thrust, louvred slits under the eaves, limestone door frames under tiled hoods on brackets, a gable roof, steps up in the middle of each side, lanterns by the front and back doors (the night's
  light map draws the one on the side in view: a glow has no depth, and the far one's would show through the store).
  How full it is shows on the open platform round the store (a portico's lean-to roofs, tried first, hid the goods from the game's camera): `STOCK_SLOTS`, 20 places of a cart's load each (capacity /
  20), placed so no pile reaches into another's or past the platform's edge and the doors stay clear (tested), filled in turn round all four sides (`granaryStock`: each food in proportion by the largest
  remainders, any food held showing at least one place), so whichever side the view shows holds its share; each food its own goods (`buildStockSlot`): sacks of wheat, baskets of vegetables and of fruit,
  hams on a rack with salting tubs, baskets of fish with amphorae.
  Idle (no workers), its doors are shut.
  Triangles at detail 0 / 1 / 2: the building 44.5k / 9.3k / 1.1k; a place's goods 1.0k to 5.1k / 0.6k to 1.6k / 12 to 700.
* **The prefecture and the engineer's post** (`render3d/models/prefecture.js`, `engineer.js`; S in the lab, the Services scene of `labCommerce.js`: the prefecture working, with its crew out at a fire
  and idle, the engineer's post working and idle), each on its 4 m tile, designed from the record, not the sprites.
  **The prefecture** is a watch house after the pattern of the vigiles, dressed as the colony's night watch (an excubitorium, after the seventh cohort's in Trastevere, a house taken over by the watch,
  its lararium and the men's graffiti about the sebaciaria, the lamp duty): a house of rubble plastered white (the `plaster` surface, as the homes use it; fired brick is Imperial) over a tufa socle with
  a red dado (stucco-red), under a tiled gable along its front (`rural.js gableRoof`), a plastered cornice, a studded double door in a tufa frame under a cut tufa tablet with VIGILES and COH VII painted
  red (`masonry.js inscription`, its letters now shared with the forum: `GLYPHS`), a barred window, the lararium (a red niche, a little aedicula, an altar and two bronze Lares), a lantern on a bracket,
  a bench with folded centones in patchwork (vertex colours over the wool); the kit the jurists name: pitched rope buckets (hamae) on a rack, the ladder, the hook on a long pole and two dolabrae along
  the side wall the game's camera sees, a rope coil; in the flagged forecourt a two-cylinder force pump (Vitruvius's Ctesibian pump, the Silchester block) in a planked tank of water.
  **The engineer's post** is a builders' yard of the fabri: a workshop in opus craticium (`craticium()`: rubble footing, plastered infill, the timber frame on both faces with braces in the end bays, as
  Herculaneum's Casa a Graticcio) open at the front under a tiled lean-to, a bench, scaffold poles and rope inside, a painted sign COLLEGIVM FABRVM hung under its beam, a rack of tools on its side wall
  (set square, A-frame level with its plumb line, plumb bob, compass, adze; the saw and mallet when idle); Vitruvius's shear legs (two poles crossed and lashed, a pulley block, one stay to the
  workshop's corner and one to a stake, a windlass through the legs) lifting a travertine block in iron forceps; squared timbers on bearers, a mortar trough of slaked lime with its hoe, a heap of
  pozzolana, sun-dried mudbricks (the `mudbrick` key, the earth surface in a duller brown) in crossed courses on a pallet, tufa and travertine ashlar with a set square on it and chips round it; and by
  the street the groma (staff, bracket, the cross and its four plumb lines, after the Pompeii find and the Ivrea tombstone).
  States by tags (`TaggedParts`, `masonry.js`: geometries gathered by part, material and tag, one mesh each): the prefecture `open` (staffed, the crew home: doors open, a man at the door and one at the
  pump, two filled buckets by the tank), `out` (staffed, men on fire duty: the racks empty) and `shut` (doors shut, nobody), its parts tagged `staffed` (open or out: the open doors, the lit pane, the
  door's man), `home` (open or shut: the racked kit), `open` or `shut`; the engineer's post `open` (the block hoisted, a man at the windlass's end, the surveyor at the groma, the saw and mallet on the
  bench) or `shut` (the block let down onto rollers, the tools racked, nobody).
  Triangles at detail 0 / 1 / 2: the prefecture 19.8k / 4.5k / 1.3k in 36 / 25 / 14 parts (a draw call each for all the prefectures in view), the engineer's post 18.1k / 3.9k / 0.7k in 33 / 27 / 13
  (people only at detail 0; far out the fittings under a pixel, ropes, iron, bronze, the sign, are left out, each a draw call saved).
* **The four raw producers and the eight workshops** (`render3d/models/industry.js` registers them; `clayPit.js`, `timberYard.js`, `ironMine.js`, `marbleQuarry.js` build them on one kit,
  `industryKit.js`: its `Yard` gathers geometry by material and state, with poles, trunks, rock lumps, a thatched gable on posts and a stack of blocks): each 2 x 2 tiles (8 m), from the Roman record
  (sources in each file's header): a stepped clay pit with a pool, a plank ramp, a pug bed, drying racks and a thatched store; a felling yard with a saw pit (the upper sawyer on the log, the lower on
  the ground, one saw: the `pump` clip), a limbed trunk, a log stack and a plank stack on stickers; an adit in a rock bank with timber sets, a windlass over a shaft, a clay bloomery with skin bellows
  and a block for the bloom; a quarry face in benches with a half-freed block, wedges, shear legs and a windlass, blocks on rollers and a store of squared blocks.
  State as the engineer's post (`open` staffed: the lantern lit, the people at work, the iron mine's furnace glowing and smoking with the temples' smoke kit; `shut`: tools laid by, the lantern cold,
  nobody).
  The store is the producer's own good (`b.stock`, cap `PRODUCER_MAX_STOCK`) as a step of 0 to 3 (industryKit.js `stockStep`: none, a third, two thirds, full), a kit of its own for each step
  (`<type>:stock:<n>`, in models.js `more` with one matrix, the market's way), so a filling store rebuilds nothing; a hard frost swaps the standing water of the clay pit and the quarry's trough for ice
  (`<type>:ice`).
  The eight workshops (`workshops.js` builds their entries, `workshopKit.js` is their one kit, one file a trade: `wsPotter.js`, `wsCarpenter.js`, `wsOilPress.js`, `wsWinery.js`, `wsWeaponsmith.js`,
  `wsFletcher.js`, `wsLinen.js`, `wsClothing.js`; sources in each header) are 2 x 2 tiles too and share a Republican workshop: a shed along the back of the plot (z -3.7 to -1.6), rubble walls plastered
  over a tufa footing with a red dado, timber posts on stone bases carrying the plate, one pitch of tegulae and imbrices with antefixes (rural.js `leanTo`, masonry.js `antefixAt`), a lantern on the
  front-right post, a door in the right (camera) wall, a wattle fence round the yard with a gate in the street side; the camera looks in under the eaves, so the work stands in the front half of the shed
  and the yard holds what needs air.
  `WsYard` is the yard kit with the plaster, tufa and dyed cloth added and the timber lifted a shade (`WOOD_LIFT`: the wood texture is dark under the roof's shade).
  State as the raw producers: `open` staffed (the shop front clear, people at their trade, the lantern lit, a kiln mouth or hearth glowing), `shut` (boards across the front in plaster's light ground,
  tools laid by, the fire out, nobody).
  Each trade: the Potter a kick wheel with the potter seated (`sit`) behind it, shelves of ware, a wedging table (`stir`), a clay trough, a beehive kiln with its stoke hole that smokes; the Carpenter a
  bench with a vice and pegs, tools on the wall, trestles and an adze man (`hoe`), a boy sweeping the shavings; the Oil Press Cato's trapetum in the yard, a lever press under the shed (`leverPress`:
  bed, mats, block, beam between two uprights, a windlass whose winder stands at the clip's crank, `pressWindlass`/`winderAt`), the settling vat (`stir`) and rows of amphorae; the Winery a treading vat
  with a man treading (`tread`), the same lever press, dolia sunk to their shoulders and a cradle of amphorae on their sides; the Weaponsmith a forge with a hood and a stack through the roof (thick
  smoke), bellows worked by a boy (`pump`), an anvil on a stump with the smith (`hammer`), a quench trough, shields and swords racked, a charcoal bin and a grindstone; the Fletcher a low bench with a
  seated fletcher, bundles of shafts, hanks of feathers, hung bows, sheaves of arrows, a straw target butt and an archer shooting at it (`shoot`); the Linen Weaver a warp-weighted loom with clay weights
  and the weaver at it (`prune`, the hands along the weft), a spinner (`spin`), stooks of flax, a retting trough, a dye vat and bolts of linen; the Clothing Maker a cutting table with the cutter
  (`prune` with shears), a tailor sewing, garments hung on a rail, a fuller's tub with a man treading it, a sulphur cage and a stretching frame.
  The stores: the raw material (`<type>:in:<n>`, against `WORKSHOP_RAW_CAP`), the Fletcher's iron (`in2`) and the product (`out`, against two lots, `CART_CAPACITY * 2`, where `updateWorkshop` stops),
  each its own kit and step; the potter's kiln (thin) and the smith's stack (thick, a thin plume is lost against the meadow behind the building) smoke with the temples' kit while staffed; a hard frost
  freezes the quench trough, the retting trough and the fuller's tub (`<type>:ice`).
  Tests: `tests/industry3d.test.mjs`.
* **The town walls and the watchtower** (`render3d/models/townWall.js`, `turris.js`, their masonry `surfacesWalls.js`; A in the lab, `src/dev/labWalls.js`), designed from the walls Rome built round its
  towns in the Republic and the early Empire, not from the sprites.
  **The curtain**: 1.9 m thick, 3.6 m to its wall-walk, 5.3 m to the merlons' caps (`WALL`, `WALL_TOP`; lower than a real circuit's 6 to 10 m, because from the game's camera a wall hides 1.7 times its
  height of the town behind it, and the 2D art drew it lower still), on a footing of bigger stones, a string course of dressed stone under the walk, a breastwork and merlons with dressed caps on each
  face (no inside or outside is known: both faces are crenellated), a merlon on each outer corner; built from the plan of its arms (`parapetRuns`: a centre square and an arm to each edge with a
  neighbour, the parapets along the outline, convex corners trimmed and concave ones filled so no two tops lie in one plane).
  Its stone by province (`WALL_LOOKS`): polygonal limestone (Cosa, Alatri, Norba: `polygonal`, big Voronoi blocks with smaller ones packed between, joints a hairline) under a coursed limestone parapet;
  squared tufa in courses of stretchers over headers (the Servian Wall: `ashlar`, soft, pitted, scoria specks); squared limestone (Paestum: `ashlarLime`); brick (Turin: the `brick` surface) on a
  limestone footing; dressed parts in travertine.
  **Towers**: square, 3.5 m, a storey over the walk with two arched windows a face in dressed surrounds, quoins, a hipped roof of tiles (`masonry.js tiledRoof`) with ridge tiles; round, sixteen-sided,
  battered at the foot, under a cone of tiles with imbrex ridges (the Porta Palatina's towers).
  **The gate**: a gatehouse 3.1 m deep across the road, an arched passage 2.3 m wide (springing 2.4 m, crown 3.55 m) with voussoirs and a keystone, impost blocks, a gallery storey of three arched
  windows each face (the Porta Palatina's), crenels round its top; two studded leaves in the passage, swung back against its sides (`open`) or across it (`shut`), a board tympanum over them; torches in
  iron brackets either side of the arch.
  **Damage**: cracked (about half the merlons gone, dark crack ribbons down both faces, stones fallen at the foot, a gate's leaf hanging), breaching (the body broken down in a stepped notch to 1.75 m,
  its string course and parapet gone over it, a lumpy heap of broken core and stones each side; a gate's top broken, a leaf down in the road, the keystone gone).
  **The Turris**: 6 m of stone on its 8 m footprint (as wide as a wall's two faces on a tile's line, so a stub always meets stone), a studded door, slits, a timber gallery on beams at 4.6 m with a
  railing and a ladder, an upper storey with arched windows, a hipped roof with a bronze finial, torches in brackets out of the front and back windows, a crib of logs for the beacon and a hay rick at
  two corners (as beside the watchtowers on Trajan's Column), two archers in green with conical helmets and bows on the gallery while manned (`open`).
  The lab's Walls scene lays a small walled town out on a map of its own and reads it by the game's rules (`wallPiece`): the north wall with its corner tower, a gate between flanking towers, a square
  tower on the run, a Turris at its end; an inner wall with a sound gate, a cracked and a breaching tile and a battered gate, shut; labelled; C cycles the stone, L the level of detail.
  `window.__lab.walls` has `setLook`, `pieces`, `triangles(lod)`.
* **The fleet's harbour: the Navalia, the Statio and the Portus** (`render3d/models/navalia.js`, `statio.js`, `portus.js`, their shared parts `harbour.js`; D in the lab, the Harbour scene:
  `src/dev/labHarbour.js`), each 12 m, designed from the record, not the sprites, and built as the game places a 3 x 3 waterside building: facing +z, the land row behind the shore line (z < -2,
  `HARBOUR.shore`), the two front rows standing out over the water, whose surface is the ground's y = 0 (what is under it the look clips, so a pile simply goes down into the water).
  **Shared** (`harbour.js`): `sweep()` (a squared timber along a path, its grain along it, each face its own vertices), `board()` (a box with its grain along its long side), `pile()` (a driven pile,
  dark and wet below the tide line, green with weed at the waterline), `pileFoam`/`pierFoam` (foam lapping round a pile or a pier's foot, faded by vertex alpha, see-through, kept on the footprint),
  `deck()`, `ashlar()` (courses of cut stone filling a box), `quayMole()` (a mole or quay of tufa ashlar in courses on a rubble footing, the face stepped at the waterline, mooring stones let in, as at
  Piraeus and Syracuse; harbour concrete is of the first century BC and later) and `jetty()` (bents of driven piles, cap beams, bearers, a plank deck across them, fender logs), `bollard`, `mooringRing`,
  `waterSteps`, `oar`, `ropeCoil`, and **the liburnian** (`liburnianHull(step)`, `hullPoint(t, f)`: a hull lofted from stations, round-bilged amidships and sharp at the ends, the sheer rising at both
  ends, built shell first as Graeco-Roman hulls were, in four steps: the keel, stem and sternpost with the garboards; the strakes rising with the first frames inside; planked to the sheer with frames,
  beams, benches and keelson; finished with two wales, the oar box (parexeiresia) and its two rows of ports, a gilded rail, decks at the ends, the bronze ram after the Athlit ram (a sheath and three
  fins) with a boar's head over it, the painted eye, the steering oars, pitched below and red above; each strake its own tone with dark seams at full detail) and a seated **rower** pulling an oar.
  **The Navalia** (after the ship sheds of Zea and Mounichia at Piraeus, Oiniadai's rock-cut slipways and Rome's navalia): an open building slip (`slipway()`: a bed of ashlar over the land, pile bents
  with cap beams and stringers over the water, sleepers falling 1 in 14 into the sea, two greased ways), its windlass at the head (standards, drum, hawser, bars in while staffed, laid down when not); a
  ship shed on stone pillars on tufa footings in the water, open at the sea's end, trusses, a spare mast and yard on trestles, oars racked between the pillars, the gear store at its head; a staging on
  piles; the stock yard's flags; lanterns on the shed's front pillar and on a post at the slip's head.
  The shed is lower than Zea's (eaves 2.25 m): from the game's camera a roof hides nearly twice its height behind it, and the hull on the slip beside it must show from the far side too.
  The hull is its own kit (`buildNavaliaHull(step)`: the hull on its keel blocks, tilted with the slip, its shores, the braces of the posts while the shell is low, the windlass's hawser to the
  sternpost, two shipwrights tagged `open`).
  **The Statio** (after Misenum, Ravenna and the provincial stations, the Puteoli mole, the Pharos, Ostia's and Dover's lighthouses): a terrace of ashlar over the land row with steps up from the street;
  the principia (stucco over a red dado on a travertine socle, a tiled gable, a portico of Tuscan columns whose architrave carries CLASSIS cut and painted red, a studded door, barred windows, the
  squadron's vexillum by it); a store shed of oars, a mast and sails; a quay with mooring rings and steps down; two moles of ashlar to the front (the west one ends in a timber jetty on piles) with
  bollards; the station's boat (a liburnian's shell at 0.44) in the basin; a beacon tower in three tiers of tufa with brick bonding courses, a lantern room of four arches under a tiled pyramid, its fire
  (embers and flames tagged `open`, cold ash `shut`).
  **The Portus** (after Polybius on the crews trained on benches on dry land in 261 BC and on the corvus, and Agrippa's Portus Julius): a rowing frame of six benches with thole pins on its rails and the
  hortator's dais with his block; a lean-to with the oars' racks and water jars; a quay, a timber pier with mooring posts, a solid stone mole with the corvus's pole, stays and pulley; the practice hulk
  (a finished liburnian at 0.85) moored in the basin.
  Its drill shows in kits of its own (`buildPortusPart`: the racked oars, hidden while a crew trains, the oars then in the rowers' hands; the corvus raised against its pole or dropped onto the hulk's
  deck) and in its actors (`portusActors`: the frame built to the row clips' `ROW`, its rails, thole pins, benches and stretchers where a rower's hands, oar and feet go, the hortator's block on its post
  at `BEAT`).
  Triangles at detail 0 / 1 / 2: the Navalia's building 46.9k / 14.6k / 2.8k in 21 / 15 / 9 parts, its hull 11.7k to 22.4k / 0.8k to 3.7k / 0.4k to 1.5k (the step 1 to 4, shipwrights included); the
  Statio 41.6k / 14.5k / 2.7k in 29 / 23 / 14; the Portus 36.3k / 12.4k / 2.5k in 20 / 14 / 6, its crews at drill 34.0k / 0.5k / 0.5k (people only at detail 0, the oars out over the frame from detail
  1).
  Built at full detail in 26, 33 and 27 ms.
* **The waterside works: the Emporium, the Fabrica Navalis and the Piscatoria** (`render3d/models/tradeDock.js`, `fishYard.js`, `fishWharf.js`, registered in `waterside.js`; what they share is
  `watersideKit.js` (materials, a net hung on a frame, a shed's gable wall, lanterns on posts) with the fleet's `harbour.js` and the side, matrices, casts and lamps of `fleet.js`), the dock (Trade Dock,
  3 x 3) and the two fishing buildings (2 x 2, one front row over the water: `waterRowsFor`, so their shore line is z = 0 and they stand 8 m), built as the fleet's are: facing +z, turned to
  `b.waterSide` by the matrices of `more` (the building's own kit, `dock:none`, `shipyard:none` and `wharf:none`, is empty), so one kit serves all four sides; `fits` keeps the sprite of an older save
  wholly on land.
  **The Emporium** (the stoai and quays of the Greek and Etruscan trading ports, the earliest Greek cranes, Vitruvius X): a terrace of tufa ashlar at 0.5 m with steps up from the back, a mole of tufa
  over the west water rows (`quayMole`, travertine kerb, mooring rings) and a timber jetty on piles over the east ones (`jetty`), a plastered shed with a tiled gable open to the quay and the east, bays
  between low partitions, shear legs with a back stay, a tackle and a windlass of the Navalia's pattern (the winder turns his own crank while staffed; the kit's hangs while idle; a crate swings on the
  hook only while staffed), a customs table with its standard, a gangplank stowed on the jetty, bollards along the front edge.
  The goods it holds are the warehouse's load kits (`warehouse:load:<good>`), a load per 100 units in twelve places (the quay first, then the shed's bays), a good's loads together; over twelve they are
  shared out in proportion (`dockLoads`, every good held keeps one).
  **The Fabrica Navalis** (Kyrenia and the Galilee boat, shell-first building; Vitruvius X): a slip a third of the Navalia's with its bents and ashlar bed (`fishSlipY`), a frame of four posts and beams
  over it with a block and tackle, the windlass at its head, the fishing boat of `ships/designs.js` building on it in `buildFishHull(step)` (the keel and posts; frames and the lower strakes; planked;
  finished with the blue band and the gunwale cap, the same hull the sim's boat shows afloat, lofted from `hullAt`), its timber as two loads, a pitch kettle on a hearth (embers when staffed, ash when
  not, with the temples' smoke kit over it), a deck on piles with a mast and oars on trestles.
  **The Piscatoria** (the landings of Ostia and Cosa, the netting needles and mosaics of Sousse and Althiburos, the fish-sauce workshops of Pompeii): a deck on piles with two steps up from the shore, a
  basket of the catch (the ships' `vessel:catch`) for every 25 fish, a gutting table and a tub, a smoke house (plastered, tiled, a louvred vent on the ridge with the smoke kit over it while staffed,
  split fish seen in its door), two frames of nets drying (`hangingNet`: twine and cork floats), a man seated on a cask mending a net.
  **The ship and the boats are not drawn here:** `ships/moorings.js` `alongside()` lays a merchant ship, a wharf's boat and a yard's spare boat parallel to the building's front with their side
  `MOOR_GAP` (0.3 m) off it, so the whole front is a quay edge and nothing stands past the footprint (the tests check every berth of every side).
  The foam helpers of `harbour.js` take the footprint's half width, which they clamp to (12 m for the dock, 8 m for the others).
  Triangles at detail 0 / 1 / 2: the Emporium 41.7k / 19.4k / 3.4k, the yard 16.6k / 6.6k / 2.4k, the wharf 21.9k / 7.7k / 3.2k, each with everything it can show at once (a full quay, a finished boat on
  the slip with its timber, every basket).
* **The forts, the barracks and the military academy** (`render3d/models/castra.js` the forts' shared parts, `castraPalisade.js` their rampart, `castraLegion.js`, `castraArcher.js`, `castraEquitum.js`,
  `tirocinium.js`, `campus.js`; C in the lab, the Military scene of `src/dev/labMilitary.js`: each fort manned (figures in its colours at the game's yard spots, troopers on horses), deployed and empty,
  the barracks training a recruit with full racks, part stocked and idle, the academy with men drilling, staffed and idle), each on its 3 x 3 footprint (12 m), designed from the record, not the sprites.
  **The forts** are camps of the Republic, earth and timber, as the siege camps round Numantia (Renieblas, 2nd century BC) and Polybius's description of the camp (book 6, 27 to 32) give them, laid out
  on the plan of the frontier forts in miniature (Housesteads, the Saalburg, Vindolanda: the headquarters against the back bank facing the gate across the yard, the men's blocks along the sides): not a
  smaller copy of the town wall's stone curtain.
  Their rampart is one module, `castraPalisade.js` (`campRampart`, measures in `CAMP`): a ditch outside (a dark channel behind a low counterscarp, broken by a causeway at the gate: the model cannot sink
  the ground), a turf-faced bank (`prism`, `turfCourses`, its four corners filled by a hip) 1.2 m high with a trodden crest, the palisade on the crest's outer edge (sharpened stakes of uneven length at
  detail 0, a toothed strip beyond; two rails along the inside; their tops about 2.5 m over the ground for the legion fort), a watch platform on four posts at each corner (deck 2.0 m, the palisade its
  outer rail, a ladder), the gate in the front (a timber tower on four posts over the passage, deck 2.75 m, a roof of boards, 4.8 m to its top; plank doors, the bank's ends faced with planks; a painted
  board with the unit's name) and a trodden strip inside the bank (the intervallum).
  The town wall's walk is at 3.6 m and its towers 7.4 m (`townWall.js`), so a fort beside it is plainly a different thing.
  They are built low where the game's soldiers stand at rest (`FORT_YARD`, drawn by the game over the model): from the game's camera a thing hides ground 1.7 times its height behind it, so each fort's
  palisade (`stake`, a number or one for each side) is as high as its men's places allow, the legion's men stand well inside (2.5 m), the archers' nearer the right side (1.9 m), the cavalry's near the
  right side and the back (1.5 m and 1.85 m, the front and left 2.5 m), the gate tower's outer lintel is high and its inner one low so the camera at a front corner looks through between them, the
  blocks' eaves at 1.4 m; every yard spot is ray-cast toward the camera from all four corners (`tests/military3d.test.mjs`): at most 0.41 m of a foot soldier and 0.5 m of a mounted one is behind any
  part but the standards' poles, and the gateway stays open.
  **The legion fort**: the headquarters on a podium with two steps, a portico of four Tuscan columns, the shrine of the standards stuccoed red and white, PRINCIPIA on its architrave; before its steps on
  a stone base the eagle (`aquila`: gilt, wings raised, on a thunderbolt), two signa with silvered discs, a crescent and a hand or a spear point (`signum`), the red vexillum with its gold border and
  fringe (`vexillum`), a portrait shield (`imago`); two barrack blocks of four rooms, a door and a shuttered window each, a veranda on posts under a tiled gable (`barrackBlock`); a bread oven, a water
  tank, the paved street from the gate; the board over the gate LEGIO I (`inscribe`: the forum's letters and an N and a D).
  **The archer fort** (the Hamian archers' post): leather tents (`tent`: Vindolanda's calf-hide panels) in rows with a hearth and its cauldron, a thatched timber shrine with the cohort's signum and
  green vexillum, straw butts with painted rings and arrows in them on trestles, a rack of composite bows and quivers; SAGITTARII on the gate's board.
  **The cavalry fort** (an ala): a stable-barrack along the left (Wallsend, South Shields), eight stalls open to the yard under a lean-to of tiles, a manger and a hay rack in each, straw on the floor,
  the horses (`more`: the farms' horse kits, one a trooper of the fort, `stallMatrix`) head to the manger where the roof is highest; the decurion's house at its end, a stone trough, a hay rick, the
  four-horned saddles on a rack, the standards: the dragon (`draco`, a bronze head and a tail of cloth), a gold vexillum, the portrait; EQVITES I on the gate's board.
  A sentry paces the gate tower's deck while the fort is manned, the others the bank's crest behind the stakes (`CAMP.walkY`, `walkZ`).
  **The barracks** (Vegetius on the recruit; the armouries of Corbridge and Carlisle): a plastered armoury with a red dado along the left, its doors to the yard, a rack of eight places before it; the
  office along the back under a veranda, the clerk's table and the measuring rod set at five feet ten; a low wall and a gate; a sanded drill yard with four posts (pali); a horse line along the right, a
  rail and a trough.
  Its stock shows as `more` kits (`militaryModels.js barracksMore`): a set of arms a place (`buildArmsSet`: a scutum painted red with gilt bands and boss, two pila, a galea with neck guard and cheek
  pieces, a sword on its belt) for each 50 weapons (a legionary's), a sheaf of arrows in its case (`buildArrowSheaf`) for each 50 arrows, a horse for each 100 units of horses, so the racks fill as the
  carts bring them.
  **The academy** (Pompeii's palaestra and the hall of the iuventus): the hall behind six Tuscan columns, painted inside with red panels and trophies of arms, SCHOLA IVVENTVTIS on the architrave; the
  drill master's tribunal of stone with its folding chair, the standard and a rack of practice javelins; five posts; butts against a turf bank; a riding ring of rails; the sand raked into the ranks'
  lines.
  States by tags (`TaggedParts`): a fort `open` (manned or staffed: the gate's leaves swung back, the sentry, the lanterns lit), `out` (deployed or men away at a distant battle: the standards gone with
  them, the base's sockets empty), `shut` (nobody: the gate shut); tags `home` (open or shut: the standards) and `staffed`; the barracks `out` (training), `open`, `shut` (the doors and gate shut); the
  academy `out` (men drilling), `open`, `shut`.
  Their people are actors by state (see "The people").
  In a hard frost the forts' water is ice (`TANK_WATER`, `:ice`).
  Triangles at detail 0 / 1 / 2: the legion fort 29.1k / 11.9k / 4.1k, the archer fort 12.2k / 5.7k / 2.7k, the cavalry fort 16.8k / 6.9k / 2.9k (its horses 0.7k / 0.4k / 0.1k each), the barracks 30.3k
  / 7.1k / 1.2k (a set of arms 1.1k / 0.3k / 0.2k, a sheaf 0.3k / 0.1k / under 0.1k), the academy 44.1k / 6.1k / 1.8k (before its people became actors, most of that at detail 0); 24 / 23 / 18 parts for
  the legion fort, the others alike, a third of them or fewer casting a shadow past detail 0 (`castra.js assemble`: the clay is the roofs' terracotta, the plaques stone,  the standards' metal gilt and
  silver, their cords cloth; the lab's stand-in soldiers in the one dyed cloth, its colour in their vertices).
* **The aqueducts and the castellum aquae** (`render3d/models/aqueduct.js`, `castellum.js`; 9 in the lab, the Water scene: `src/dev/labWater.js`), designed from the arcades and distribution tanks Rome
  built, not from the sprites.
  **The arcade**: squared tufa and peperino (the Aqua Marcia, the Aqua Claudia over the Campagna), squared limestone (the Pont du Gard, Segovia's coursing) or brick-faced concrete (the Aqua
  Alexandrina), an arch a tile on a plinth, an impost and a ring of voussoirs, a string course; on top the specus as Frontinus and Vitruvius describe it, a channel between masonry walls lined with opus
  signinum, its cover slabs only over the piers so the water shows (the open channel along Segovia's arcade).
  Over a road one wider arch of dressed travertine, rusticated piers and a blank tablet in its attic (where the Aqua Claudia crossed the Via Labicana and the Via Praenestina, the Porta Maggiore); into a
  reservoir a stair of drops, the water falling down each.
  **The castellum**: an open tank lined with signinum on a paved podium (a quarter-round fillet at the floor, as Pompeii's cisterns and the basin at Nimes), the castellum divisorium of Pompeii's Porta
  Vesuvio over its back wall (three outlets behind bronze grilles, Vitruvius's three shares; three lead pipes with bronze stopcocks out of its back; a tiled gable roof, a blank tablet, the aquarius's
  door), two water towers at its back corners (the castella secundaria of Pompeii's streets: brick piers carrying lead tanks, pipes up one face and down another), an overflow on each side into a trough.
  The scene lays a town's water out on a small map read by the game's own rules (a castellum on a lake filled through its intake, an aqueduct over a road, a corner, a tee into a second castellum, a spur
  out through its house, an end; a dry aqueduct to a dry castellum), labelled; C cycles the stone, L the detail, and the moods, snow and rain apply.
* **The school, the library and the academy** (`render3d/models/ludus.js`, `bibliotheca.js`, `academia.js`, their shared parts and people `learning.js`; 7 in the lab, the Learning scene of
  `src/dev/labLearning.js`: each open in the front row and shut behind, labelled), each on its footprint (8, 8 and 12 m), designed from the record, not the sprites.
  **The school** (ludus litterarius) is a master's portico open to the street, as Roman schools were held in a pergula or under the forum's colonnade (the painting of the forum from the Praedia of Julia
  Felix, the Neumagen school relief): a tiled lean-to on four columns stuccoed red below and white above, LVDVS painted on a whitened board under its beam, the house wall behind with a door (its curtain
  drawn back while open), a red dado, a cupboard and a bench in the shade; in the court the master on a dais in a wicker cathedra with its high round back (`arcSweep`), a cushion, a footstool and his
  cane, under a striped awning on two poles (out while open, rolled under the beam when shut: the market's way of showing a stall at work); the album on an easel with ARMA VIRVMQVE CANO in three lines
  (the Aeneid's opening, copied by schoolboys on Pompeii's walls; an alphabet alone read as an English ABC; castra.js adds the Q to the glyphs), a counting table with an abacus and its pebbles; benches
  round the court, seven boys on them with tablets on their knees or rolls held open and their capsae by them, one reciting before the master, a slave waiting at the gate; a low wall open to the street,
  its lantern on the gate pier.
  **The library** (bibliotheca, after Pollio's, Trajan's and the Library of Celsus, Vitruvius on its light): a book hall raised on a travertine podium with three steps, open to the court through four
  marble columns under an architrave cut BIBLIOTHECA, walls of squared limestone (`ashlarLime`), a gable roof with pediments at its ends; inside, a dark red dado and ochre above, and seven armaria
  (`learning.js armarium`: shelves of rolls, ends out with their dyed tags, two doors open or shut); in the travertine court Minerva on a pedestal cut MINERVAE (the town's people's figure in marble,
  helmeted, spear and shield), herms of HOMERVS, ENNIVS, PLATO and CICERO along the low walls (`herm`), a marble bench with a reader, a scribe at his desk, a slave bringing rolls, laurels in pots
  (`bush`: a welded, lumpy ball), bronze grilles at the gate between piers with lanterns.
  The hall is shallow (1.7 m) and tall (its architrave at 3.3 m): from the game's camera the cupboards on its back wall show under the eave.
  **The academy** (academia: the Academy and the Lyceum as Rome took them over, Cicero's gymnasia at Tusculum, Quintilian's declaiming school): a garden court; at its back an exedra on a step, its
  half-round bench with lion's-paw ends (the schola benches of Pompeii's Herculaneum Gate), its wall painted red, a dark band and ochre in bands of the profile (`arcSweep`), a cypress at each end
  (`cypress`: a lumpy flame); two lecture rooms with doors and tiled gables in the back corners; a covered walk along the left on red-and-white columns, benches in its shade; gravel walks and three beds
  of grass edged in clipped box (`hedge`), the bowl of a scaphe sundial on its column with gnomon and hour lines, a herm of PLATO, a speaker's platform; a long bench along the right wall; a propylon of
  two columns and a pediment, ACADEMIA on its architrave, lanterns hung in the gateway.
  Its tall parts stand on the back and the left: from the game's camera a wall hides ground 1.7 times its height behind it, and a covered walk on the near sides hid most of the court (tried first in the
  library's plan).
  **People**: actors (see "The people": `schoolActors`, `libraryActors`, `academyActors`).
  `learning.js person` (figure.js's mannequin made posable and lighter: standing or seated, a tablet on the lap, a roll held open, a hand raised) is left for statues carved in one material.
  States by tags (`TaggedParts`): `open` (people, doors and cupboards open, the awning out, the lit panes) and `shut`.
  What a roof shelters (the portico's and the walk's floors, the school's cupboard and bench, the walk's benches, the hall's floor and cupboards, the rolls) has materials of its own that take no snow
  (folded back into the others far out, where it is under a pixel): the look lays snow by a surface's facing, not by what is over it.
  Triangles at detail 0 / 1 / 2: the school 24.3k / 3.2k / 1.4k, the library 40.3k / 10.2k / 3.4k, the academy 34.7k / 7.4k / 2.8k (most of detail 0 is people and, in the library, its rolls), in 29 / 21
  / 16, 28 / 22 / 17 and 26 / 20 / 14 parts.
* **Gardens, statues, the gardeners' yard and the triumphal arch** (`render3d/models/hortus.js`, `signa.js`, `topiaria.js`, `fornix.js`, their sculpture `statuary.js`; 0 in the lab, the Gardens scene of
  `src/dev/labGardens.js`: a block of eight gardens, a row of four untended, an L of three (its inside corner closed), one alone, each statue tended in front and neglected behind, the yard at work and
  shut, an arch on a road along x and one along y, drawn through the game's own entries, `models/decor.js`, so the `more` kits are the game's; C steps through the months).
  **The garden** (viridarium, 4 m) after the peristyle gardens of Pompeii as Jashemski excavated them: a loam plot with a cross of gravel walks to the middle of each side, the beds' edges set with tiles
  on edge, a box hedge round it (`hedgeRun`: a loft along the run pushed square, its section the same at both ends so runs meet; `decor.js hedgeLayout`: no run where another garden adjoins, a run
  carried on to the tile's edge (a stub) where the next tile along it is a garden, a post where it turns, and at an inside corner of an L of gardens both neighbours' lines carried in under a post; the
  `boxleaf` texture, `surfacesGarden.js`, two layers of small leaves with dark gaps; ragged, browning and shooting untended), corner posts with a clipped ball.
  Four designs (`DESIGNS`, its centre and its beds): a marble labrum on its foot (water, ice in a frost, dry leaves untended), a vine pergola on stuccoed pillars with oscilla hung from its beams, a flat
  sundial with its gnomon and a woods' bay laurel (`flora/treeModel.js buildTree`, narrowed), a pool painted blue with a winged boy on a column.
  The plants are the woods' sprays (`cardGeometry`, `foliageMaterial` of an existing species' program: myrtle's ovate for roses and myrtle, the olive's lance for oleander and lily leaves, the oak's
  lobed for acanthus, the plane's palmate for the vine, the blossom's for flowers tinted per plant), solid lumpy clumps far out (level 2) and in the build ghost, whose tint would draw a spray as a
  square.
  Seasons (`gardenSeason`: winter, spring, bloom in May and June, summer, autumn): bare canes and vines, young leaves and violets, roses (Rosa gallica's reds and pinks), Madonna lilies, acanthus spikes
  and the myrtle's flowers, oleanders and green grapes, purple grapes, the vine's reds and golds and rose hips.
  **The statues** (`signa.js`, a design by the tile): the bodies are sculpted, not the town's mannequins (`statuary.js`: `loft` rings of ellipses pushed about by a function, limbs swelling over their
  muscles, a head with its nose, brows, sockets, locks, beard and laurel), in the poses of the Roman types: the Prima Porta Augustus (muscle cuirass, its strips, the cloak wound round the hips and over
  the arm in faded red paint, the arm raised, a spear, a palm stump by the standing leg), a togate patron (skirt of folds, sinus, balteus, a roll), a bronze general, the Capitoline horseman on his
  stepping horse (`horse`), an emperor enthroned as the king of the gods (a sceptre, a Victory on a globe, a throne); small ones a herm of Liber, a bust on a pillar, a gilt Victory on a column drum
  (`victory`).
  Bases moulded (`frameSweep` feet and cornices) with a framed panel cut in Roman capitals painted red, or in gilt bronze letters (`carve`: masonry.js GLYPHS with N, D, Q): IMP CAESARI AVGVSTO S P Q R,
  PATRONO COLONIAE D D, GERMANICO CAESARI D D P P, IMP CAES M AVRELIO ANTONINO AVG, DIVO AVGVSTO PATRI PATRIAE, GENIO COLONIAE, VICTORIAE AVG, LIBERO.
  Tended: a laurel wreath with red ribbons on the base's side, gilding bright (a plain gold metal: the forts' gilt read as bronze).
  Neglected: marble and travertine in the `crag` stone's lichens and streaks, bronze in a green patina, gilding dull, stain sheets down the base under the bronze, droppings, the wreath fallen brown,
  weeds (`groundWeeds`), the lampstands cold.
  **The yard** (`topiaria.js`): a rubble wall with a coping, a gate of boards between piers (its lantern), a shed under a tiled lean-to with its door, a potting bench with pierced pots (ollae
  perforatae) of seedlings, rows of seedlings, a compost heap in a wattle bin, a basket and a watering jar, the tools by the shed, box clipped to a cone and a ball in pots, and while staffed a gardener
  (`learning.js person`) clipping the cone with his shears.
  **The arch** (`fornix.js`, after the Arch of Titus): its body one extruded face whose outline walks round the bay (a hole touching the outline is not cut by the triangulation), engaged fluted
  Composite columns on plinths, an archivolt, a keystone console with a Victory, Victories flying in the spandrels (the statuette flattened into relief), framed panels, the triumph's procession in
  relief inside the passage, an entablature on dentils (`frameSweep`), the attic with SENATVS POPVLVSQVE ROMANVS IMP CAESARI AVGVSTO OB VICTORIAM in gilt letters on both faces, and the quadriga on top
  (four horses drawing, the chariot on spoked wheels, the victor, a Victory behind him), paved either side of its road with a kerb.
* **The barber, the physician, the baths and the hospital** (`render3d/models/tonstrina.js`, `medicus.js`, `balneum.js`, `valetudinarium.js`, their shared parts and people `healing.js`; 8 in the lab,
  the Health scene of `src/dev/labHealth.js`: each at work in the front row and idle behind, the baths both full and still and dry, labelled; the lab's winter, or snow 2 and up, is the game's hard
  frost), each on its footprint (4, 4, 8 and 12 m), designed from the record, not the sprites.
  **The barber** (tonstrina) is a taberna as Pompeii's and Ostia's shops were: open across its width between piers with travertine quoins, a sill grooved for the boards that shut it (across the front
  when shut, stacked inside when open), a wooden lintel, TONSOR on a whitened board, a lean-to of tiles down to the street with the mezzanine's joists out under it, masonry benches either side (the
  barber's was the town's news: Plautus, Horace, Martial 7.61 on the barber shaving in the street); outside the client on a stool under a linen cloth (a turned cape drawn forward over his knees), the
  barber behind him with his hand on the client's brow and the razor at his cheek (`person()`'s wrists given outright), a bronze basin on its stand with a towel, a jug, a man waiting with his chin in
  his hand, another talking; inside a bronze mirror on the back wall, a shelf of pots and the razors' box, towels on a rail, a bench and a chair.
  **The physician** (medicus) is a consulting room open to the street, ochre under a pediment with a round bronze window, MEDICVS over the lintel (the doctors' tabernae, the House of the Surgeon's
  instruments, Celsus): the patient on the couch's edge holding out his bandaged arm, the doctor in a Greek mantle at his pulse, the two facing each other across the camera's diagonal so both show in
  profile; the assistant grinding at a table of instruments on a cloth with a cupping vessel, a brazier of coals (`coals`: lumps, some glowing in the naval beacon's embers, ash when cold), a cabinet of
  pots open or shut, a shelf of jars and herbs hung to dry; outside a mother and her son on the bench, herbs in big pots and the bronze staff of Asclepius (`asclepius`: a knotted staff, the serpent a
  tapering helix) on its pillar.
  **The baths** (balneum) as a town of about 300 BC had it, the Greek bathhouse (the tholos baths of Gela, Olympia and Eretria, the oldest phase of the Stabian baths), no hypocaust, vault or glass: the
  warm room, rectangular, stuccoed red below and cream above, under a timber-trussed roof of tiles (`gable`, its end wall's triangle with the high window; `shutters`, the timber shutter shut or open;
  `brazier`, a bronze tripod with coals), the round room (`tholos`: a stuccoed ring wall with the door's gap, a steep cone of tiles open at its apex, a ring of terracotta hip-baths), a portico of Tuscan
  columns, red below, under a lean-to with benches and pegs, the front wall behind it with both doors (`frontWall`); the furnace yard at the warm room's end: the praefurnium on its tufa base with its
  arched mouth and coals, two bronze boilers over it with lead pipes into the wall under a lean-to, a plain terracotta flue through its roof, firewood, a chopping block; the palaestra of sand with ball
  players, stone bowling balls, a labrum and a man with his strigil; the pool raised on the ground (nothing may go under y = 0: the look clips it), painted blue inside, its water the trough's
  see-through shallow water, a bronze spout running into it; a low wall to the street, the gate's lintel cut BALNEVM, lanterns hung in it.
  **The hospital** (valetudinarium) after Inchtuthil, Novaesium and Vetera: three ranges of wards (the left built, the right mirrored), a door to each off a corridor on columns round the court, a bed
  under each ward's high window opposite its door, a sleeper in most; the corner rooms shut off; the operating hall at the back, taller, its gable a pediment with a barred round window, the patient on
  the stone table, the surgeon across it facing the door, an orderly at the head, a side table of dressings; the court a garden of four raised herb beds (`herbBed`) on gravel round a well-head, a
  convalescent on a couch in the sun, a soldier on a crutch with an orderly, a patient with his arm in a sling, the doctor at his herbs, an orderly with a basin, the altar of Asclepius and Hygieia; a
  low wall to the street, the gate's long lintel cut VALETVDINARIVM, lanterns hung under it in the gateway.
* **The senate house and the governor's residences** (`render3d/models/curia.js`, `praetorium.js`, `praetoriumMaius.js`, `regia.js`, what they share in `domus.js`; 6 in the lab, the Government scene of
  `src/dev/labGovernment.js`: each at work in the front row, the senate on its guard, the house and the villa shut up and the palace on its guard behind, labelled; the lab's winter, or snow 2 and up, is
  the game's hard frost), each on its footprint (16, 12, 16 and 20 m), designed from the record, not the sprites.
  **The senate house** (curia) as the Republic had it, after the Curia Hostilia before Sulla's rebuilding and the council halls of the Latin colonies (Cosa's, Alba Fucens), dressed as an Etrusco-Italic
  temple (Vitruvius IV.7; the terracottas of Satricum, Veii and Pyrgi): a plain hall of tufa ashlar (opus quadratum) stuccoed cream over a red dado and scored as blocks, its corners left as bare tufa
  quoins, no windows, a low tufa podium with five steps between two honorary statues in the toga, bronze gone green; a porch of four unfluted Tuscan columns of plastered tufa (`masonry.js tuscanColumn`,
  instanced) under the hall's one low-pitched (17 degrees) tiled gable, a timber architrave faced with painted terracotta plaques (red, black, cream: `plaqueRow`), the eaves and the gables' raking edges
  hung with the same, antefixes along the eave, a painted terracotta disc acroterion at each end of the ridge; timber doors studded with bronze under a tablet cut S·P·Q·R, bronze lampstands and tufa
  benches in the porch (the eave is at 6.2 m, the ridge at about 8.1); in session senators in the toga with the senator's purple stripe and the toga's fold across the chest (`togate`), two seated on the
  bench, a magistrate in the purple-bordered toga at the door, his lictors with the fasces (`lictor`: rods bound in red thongs round an axe) at the foot of the steps.
  **The governor's house** (Praetorium) is the Pompeian atrium house (the Faun's, the Vettii's): a white front on a travertine socle with a dull red dado, a porch over the door on two columns, HAVE in
  the threshold, clients' benches, a lantern each side, the governor's standard; inside the atrium on four red-and-white columns round the impluvium, the strongbox and the marble table, side rooms
  painted red with their doors dark, the tablinum open through to the peristyle: fourteen stuccoed columns, red below and fluted white above, round a garden of box-edged beds and flowers, two laurels
  and a cistern's mouth where the walks cross, the walls painted in panels (`frescoFace`: a dark dado, red, black or ochre panels framed in ochre or red, a white frieze, thin boxes 6 mm proud on a clean
  stucco), a lararium in the back wall.
  **The villa** (Praetorium Maius) is the great peristyle house (the Vettii's statues and fountains, the legionary commanders' houses): a porch on two marble Ionic columns, SALVE in the threshold, a
  garden round a long pool with a marble basin playing in it (`labrum`, `jet`: streams thrown up and falling back, rings where they land), four marble statues, box parterres, lemons in pots; the
  triclinium under its own taller gable and pediment, open on the garden between two Ionic columns, its three couches round the table (`couch`), a mosaic floor, diners and a servant; rooms either side
  under gables along the back.
  **The palace** (Regia) after the governors' palaces (Caesarea, Cologne, Fishbourne) and the Domus Flavia's aula regia: the whole on a moulded platform; up a flight between gilt statues and the
  governor's standards a propylon of four Corinthian columns, its pediment and REGIA; a court open to the street over a marble parapet (so the game's camera sees into it), Ionic porticoes down its sides
  on painted walls with doors to the wings, two fountains in round pools, box parterres, marble statues along the marble walk, cypresses; across it the hall up three steps behind six Corinthian columns
  with gilt capitals, LEGATVS·AVG·PR·PR (the governor's title) on its frieze, a gilt shield in its pediment, a gilt ridge and the legions' eagle (`castra.js aquila`, scaled, on a plinth) on its gable;
  the private wings of two storeys either side, their outer walls and the long side walls dressed with pilasters and high windows (`dressWall`), as the house's and the villa's are.
  **Roofs** (`ringRoof`, `slope`): a Roman house's roofs fell inward to its courts (Vitruvius VI.3), so each court is a ring of four tiled slopes from the outer walls' tops down to the court's edge,
  meeting in valleys at the corners, two rings meeting in a ridge over the wall between the courts; `slope` is masonry.js's tiled roof with its imbrices run square to the eave and clipped to the quad's
  sides as they run (along the line between the edges' middles, as tiledRoof runs them, a corner slope's or a slope cut short against a wall's would lean off past its end), boards under, antefixes;
  `gable` builds a hall's roof from two of them (the farms' tile-by-tile slope made the curia's roof 22k triangles).
  **Columns** (`column`): Pompeian (stucco over brick, the lower third smooth and painted red, fluted above, a Doric capital), Ionic (an Attic base, a fluted or smooth shaft, the bolsters with their
  spirals) and Corinthian (a bell wrapped in two rows of acanthus, volutes, a hollowed abacus; gilt on the palace's hall), heights by Vitruvius's diameters (7, 9, 10).
  **Gilding** has a material of its own (`gov-gilt`, smooth and bright): the forts' gilt is the standards' worn bronze, which read brown on a gable.
  **Stucco** is a surface of its own (`surfacesGov.js stucco`: fine lime and marble dust, a soft cloud of tone, the trowel's sweeps, faint rain streaks): the street's plaster is a poor house's, painted
  and flaking; under the frescoes' vertex colours it is the painted wall's ground.
  Guards, households and diners are actors (`domus.js guardActor`, `togateActor`, `servantActor`, `matronActor` make their specs).
* **The training buildings of the shows** (`render3d/models/grex.js`, `ludusGladiatorius.js`, `vivarium.js`, `factio.js`, their shared parts `trainingParts.js`; Shift+T in the lab, the Training scene of
  `src/dev/labTraining.js`: each in a row of its states, training in front, a performer out in the middle, idle behind, labelled), each on its footprint (8, 12, 12 and 12 m), designed from the record,
  not the sprites.
  **The actor troupe** (grex) after the rehearsal mosaic from the House of the Tragic Poet at Pompeii (masks set out, a piper with the double pipes, the master among the players) and the Roman stage:
  the company's house along the back, its stuccoed front the stage's wall (a red dado, red and ochre panels, three doors framed in travertine, the middle one the king's, curtained), tragic and comic
  masks hung on pegs on its piers, a lean-to of tiles over it; a stage of boards before it with a step at its end and the prompter's desk; a rail of costumes airing at the left (the tragic syrma in
  saffron, murex, white, rose and woad), chests, a wig on its stand; the touring cart (the farms' cart, `rural.js cart`, loaded with chests and the rolled backdrop under a canvas tilt on hoops: Horace's
  Thespis carried his plays on wagons); the manager's folding stool and a table of masks for the scene.
  **The gladiator school** (ludus gladiatorius) after the gladiators' barracks behind Pompeii's theatre (cells round a sanded court behind a Doric portico, where helmets and greaves were found) and
  Rome's Ludus Magnus (its little practice arena): ranges of cells along the back and the left (`range`, built along x and turned for the left), dark doors under small barred windows, a red dado, a
  portico of Tuscan columns red below, the roof falling into the court, the back walls standing over their roofs' tops under a coping of tiles; the lanista's room at the back right with his table; racks
  under the left portico of the murmillo's brimmed helmet with its fin and the thraex's with its griffin crest (`gladiatorHelmet`), curved scuta (`tirocinium.js scutum`) and parmulae, a retiarius's net
  (`hungNet`, cords in a grid, lead weights at the hem) and tridents, greaves, wooden swords in a tub; an oval practice ring of posts and rails round finer sand, two posts (pali), a trough; LVDVS over
  the gate.
  **The menagerie** (vivarium) after Procopius's vivarium by the Praenestine gate and the Great Hunt mosaic at Piazza Armerina (beasts crated and carted to the ships): three cages along the back, stone
  walls and a lean-to over their rear halves, fronts of iron bars 20 cm apart between a timber sill and lintel (closer, the beasts did not show through them from the game's camera), straw, a stone basin
  each, a gate in each; the bear's yard at the front left, a den of rough stone, a log, a basin, bars over a half wall toward the cages; the keepers' block with a haunch and a cleaver, a basket of meat,
  hay and a barrow of straw, a trough; the cage cart (four solid wheels, a box of posts and bars under boards, its door open, its pole on a trestle).
  **The chariot stable** (factio) after the circus factions' stables and the African stable mosaics (horses named at their mangers under palms of victory): four stalls along the back under a lean-to on
  posts, low partitions, a manger and hay at each stall's front, straw; the tack room at the back left hung with harness (coiled reins and bridles, collars, a chariot's yoke on pegs) under the faction's
  board (RVSSATA, ALBATA, VENETA or PRASINA in its colour, `FACTIO_COLOURS`) between two palms (`palm`) and wreaths of laurel and gold (`wreath`); a ring of sand worn round a turning post of three cones
  (the circus's meta) on a base; a trough, hay, sacks of barley.
  People and beasts are actors (see "The people").
  States by tags: `staffed` (doors open, lanterns lit), `home` (what tours or goes to the arena: the troupe's cart, the masks and robes the players take, the gladiators' net and trident, the menagerie's
  cage cart and the leopard's gate), `out` (the leopard's gate swung open), `shut`.
  In a hard frost the troughs are ice (`:ice` looks).
  Triangles at detail 0 / 1 / 2 (the building's kit): the troupe 10.6k / 3.2k / 1.6k, the gladiator school 24.5k / 8.6k / 3.0k, the menagerie 10.2k / 5.9k / 1.6k, the stable 6.4k / 3.1k / 1.0k; their
  people and beasts at work at the full level 44k, 51k, 41k and 82k (the stable's sixteen figures, eight of them horses).
  Built at full detail in 33 to 55 ms in node.
* **The theatre, the amphitheatre, the Great Arena and the hippodrome** (`render3d/models/theatrum.js`, `amphitheatrum.js`, `arena.js`, `circus.js`, what they share in `venue.js`; Shift+E in the lab,
  the Venues scene of `src/dev/labVenues.js`: each with a show on and idle, on a made-up map of tiles so the shows' figures are placed by the game's own rules, labelled; V the camera close on each, L
  the detail), each on its footprint (8, 12, 20 m; the hippodrome three 20 m sections), designed from the record, not the sprites.
  **The seating** (`caveaProfile`, `sweep`): a cavea is one profile (the podium wall, a walkway, the tiers of risers and treads with the walls, baltei, between them, a parapet, the outer face) swept
  along a family of curves (`ellipseCurves`: concentric ellipses, circles; `lineCurves`: the circus's straight sides), each step of the profile a strip of its own so a riser meets its tread at a hard
  edge; the strips face the way the profile is walked (its seen side on its left), checked on a built quad.
  The rows are 0.55 to 0.6 m deep and fewer than Rome built (0.7 to 0.8 m), so people of a real size fit them and a row reads.
  **The theatre** after Pompeii's two theatres and Vitruvius V.6-7: the cavea a half circle open to the stage behind it, a broad step for the decurions' bisellia round a marble orchestra in opus
  sectile, four rows, a parapet and walkway, the outer wall with pilasters and the arched mouths of the vomitoria; the passages either side under the tribunals (the editor's curule chair on one); the
  stage on its front of rectangular and curved niches, its boards and lampstands; the scaenae frons after Orange, Sabratha and Merida in two orders of smooth coloured shafts (giallo antico, cipollino,
  pavonazzetto, porphyry) paired before marble panels, the royal door in a curved pediment, the guests' doors under triangular ones, statues in the upper bays; the stage house of brick behind under a
  lean-to of tiles; masts round the top and the velarium (`velarium`: a band of linen striped with madder, spread on show days, furled on its yards otherwise).
  The audience is seen from behind as the camera looks at the actors; turned, the view looks over the stage house at their faces.
  **The amphitheatre** after Pompeii's (70 BC): the oval 11.4 by 9.4 m, the sand inside a podium wall painted in red and ochre panels and capped in marble, the gates at the ends of the long axis, two
  tiers of two rows, the outer wall of tufa in blind arches between buttresses with its own arches at the gates, the double stair up the front to the walkway, the editor's box on the far side under a
  purple canopy; a stage of boards at one end when a play is booked too (`amphitheater:stage`, a kit of its own).
  **The Great Arena** is the earliest kind of stone amphitheatre, Pompeii's again (70 BC; the Colosseum is AD 80, and the game is 300 BC): the seats on an earth bank held by a 3 m retaining wall (tufa
  ashlar footing, buttresses and copings, opus incertum between them as the `polygonal` surface, a row of blind arches at the foot), two double stairs up the outside of the long sides to a landing and a
  doorway through the timber stand, the top tier's boards of timber over the bank's crest behind a timber rail (4.2 m), the stone ledge on the wall's top holding the masts' sockets and the sailcloth
  awning on show days, the entrance tunnels at the ends of the long axis (an arched portal with wing walls stepping down outside, the gates in the podium inside, a barred cage hatch either side of each
  gate), the podium plastered and painted in panels with gladiators and lions, the magistrates' box and the editor's seat as railed platforms of boards, three tiers divided by baltei with radial
  gangways.
  No orders, statues, attic or lifts.
  It is one model (no kits: the façade's `ARENA_BAYS` of bays went); its materials are `arena-ashlar`, `arena-incertum` and `arena-timber`.
  The sand stays at the ground's level (the pit is not dug), so the seating rises from it: 3 m at the wall, 5.2 m to the masts' tops, low because from the game's camera a wall hides ground 1.7 times its
  height behind it.
  **The hippodrome** after the Circus Maximus (Dionysius III.68, the circus mosaics of Lyon, Piazza Armerina and Barcelona): built in track metres (X along the 60 m from the curved end) and cut into its
  three sections (`buildCircus(k)`): the curved end (the sphendone) with the arch of the triumphs through its stands in section 0, the stands down both sides (five rows on two tiers over a podium wall
  that kept the cars off the crowd, an arcade of shops outside, bays every 2 m so they meet at the seams, a pilaster on a seam cut in two), the spina with its basins of water, the obelisk in red granite
  with its gilt pyramidion in section 1's middle, the frames of the seven eggs and the seven dolphins either side (`hippodrome:egg`, `hippodrome:dolphin`: kits placed by `circusLaps`, one egg taken down
  and one dolphin turned a lap), shrines and statues on columns, the metae (three gilt cones on a curved base) at each end, the governor's pulvinar on the far stands by the chalked finish line; the
  starting gates in section 2, eight arched stalls and the procession's gate between two crenellated towers, the magistrate's box with its awning over the middle gate, the stalls' painted gates open on
  race days.
  **The crowd** (`buildCrowdGroup`): three spectators side by side on a 1.38 m stretch of seat (two far out, a few boxes each), seated (feet down to the row in front) or on their feet with their arms
  up, waving or clapping; their dress by band after the lex Iulia theatralis (Suetonius, Aug.
  44): `toga` citizens in white in the front rows, `plebs` in dyed tunics and cloaks, `pullati` the poor in dark wool and the women in coloured pallae over their heads at the top; two variants a band.
  Triangles at detail 0 / 1 / 2: the theatre 44.9k / 9.8k / 3.4k, the amphitheatre 20.1k / 6.8k / 3.4k, the Great Arena 35.5k / 15.2k / 6.6k, each hippodrome section 8 to 14k / 3.4 to 5k / 1.6 to 3k; a
  crowd group 1.1k / 0.8k / 0.1k (a full Arena 134 groups, the hippodrome 141 a section).
  `window.__lab.venues` has `closeUp(i)`, `items`, `where(i)`, `triangles(lod)`, `stats()`.
* **Budget, measured** (RTX 5060 Ti, Chromium with ANGLE on D3D11, 1600 x 900, waiting for the GPU every frame): the well is 54.9k triangles in 13 draws (the puteal alone 30k).
  A whole frame of the lab (shadows, AO, scene, post) is about 0.9M triangles in 142 draws and takes 3 ms at a pixel ratio of 1, 6 to 8 ms at 2; at night the two lamps' shadow cubes make it 441 draws
  and 4 to 9 ms.
  100 more wells, instanced (one draw per mesh of the well for all of them), add 42 draws and 3.3 ms at a pixel ratio of 1 (5.7 ms at 2): the triangles (22.6M a frame across the passes), not the draws,
  are the cost, so a city needs a lighter well for the far zooms.
* **The Ground scene** (`src/dev/labGround.js`, R in the lab; W back to the well): a 24 x 24 tile patch of a made-up map holding every kind of the 3D ground side by side, drawn by the game's own ground
  material (see "The 3D ground") under the lab's light: the open sea and its beach, a road paved in basalt (as a town's street; the lab's map has no buildings, so its fixed road stands for one), a
  gravelled road with a branch, bands of forest floor, pasture, meadow, rocky ground, scrub, a wheat field, dune sand, a plaza, rubble, a river with a bend, the river's meadows and an outcrop beyond it,
  with the well standing on grass in the middle.
  Controls for the season, the snow lying (none to deep) and rain; the moods as for the well (winter brings deep snow); M, G, Z: the game's middle zoom, its closest, twice that.
  `window.__lab` adds `setScene`, `setSeason`, `setSnow`, `setWet`, `aimAt(x, z)`.
* **The Ground types view** (`src/dev/labGallery.js`, Y in the lab): every kind of ground the game can show (the inventory under "The 3D ground"), each on its own labelled card of a 72-tile-wide made-up
  map, close up at the game's zoom, with its edges against what it meets in the game: pasture, meadow, scrub, forest floor, rocky ground, dune sand, beach and open sea, river and banks, pond, a country
  road (a bend, a junction, an end), a town street between building yards, a plaza off a street, a road across every kind of ground, a bridge's river, building yards, a wall's and an aqueduct's footing,
  wheat, vegetable and flax fields at each step (ploughed, sprouting, growing, ripening, ripe, resting), orchard, olive grove and vineyard, pig pen and horse paddock, idle and quarter-turned fields,
  rubble, a burned ruin and one still burning, a native village's plots.
  The cards are laid out by `CARDS` (each says what it lays: terrain, roads, sites, rubble, burns) and labelled by HTML over their top corner; [ and ] step through them, the list picks one, V shows them
  all.
  The season, snow, rain and moods as in the Ground scene.
  The sprites are not drawn (trees, rocks, buildings): the cards show the ground under them.
  `window.__lab` adds `cards`, `setCard(id or index)`, `overview()`, `gallery` (its Ground), `layerImage(name, map)` (a layer's painted map as a PNG, 2 x 2 repeats, to judge a texture's tiling) and
  `uniforms` (the look's: AO off to judge a texture alone).
* **The Woods scene** (`src/dev/labWoods.js`, P in the lab): the countryside's trees and rocks, drawn by the game's own engine; see "Trees and rocks".
* **The Villages scene** (`src/dev/labVillages.js`, Shift+N in the lab; N alone is the snow): a Ligurian village and a generic one in each of the four states (calm, trading, angry, at war), each a
  meeting place, five huts and two plots laid out as the sim lays a village, drawn through the game's own entries (`models/villages.js` variants, kits, casts and flocks) on the game's 3D ground (yards
  under the huts, tilled soil under the plots), labelled; V steps the month (June, September, January, April), L the level of detail.
  `__lab.villages`: `where(i)`, `piece(i, 'meeting' | 'hut' | 'plot', n)`, `setMonth(m)`, `triangles(lod)`.
  The designs and their record are under "The look lab's models in the game".
* **Into the game**: the ground is in (see "The 3D ground"), the well and the fountain (below), the trees and rocks ("Trees and rocks").
  The rest of the 3D look cannot yet sit among the sprites as they are: the other buildings would need models in the same materials, or sprites rendered from these models offline under the same light;
  walkers, as now painted live in 2D, would need at least the same light, shadows and AO (3D figures, or impostors baked from them, lit by the sun's direction); the night and weather overlays now
  painted on the 2D canvas would move into the 3D light.

## The look lab's models in the game (`render3d/modelPass.js`)

The WebGL back end draws the well (Puteus), the fountain (Lacus), the eight farms, the granary, the market, the forum, the warehouse, the prefecture, the engineer's post, the clay pit, the timber
yard, the iron mine and the marble quarry, the town walls with their gates and towers, the watchtower (Turris), the Navalia, the Statio and the Portus, the Emporium, the Fabrica Navalis and the
Piscatoria as the lab's models, in the look's materials, among the sprites.
Classic does not change.

* **One scene, one light** (`render3d/sunRig.js`): the 3D ground's sun, sky (a PMREM of three's Sky), hemisphere fill and shadow map live in one scene with two slots, the ground's and the models';
  three's sorting is off.
  With the 3D ground on, the models' opaque parts draw first (depth written; at High with the sun's shadow map, which they cast into, `renderModels(camera, 'opaque')`), then the ground's picture is
  copied in behind them (drawn into its own texture: see "The 3D ground"), then their water and other see-through parts (`'see-through'`); with the ground Off (or still loading) the models alone, in one
  draw.
  The light keeps its daylight key at every hour (the night's darkness is the 2D tint's, as for the ground), ACES and sRGB are set for that draw only.
  What rises out of the ground is clipped by the models' own shader (`uLookClipY` in the look's patch: nothing under y = 0), not by renderer clipping planes, which would have recompiled the ground's big
  shader.
* **Kits and instancing** (`kit.js`, `modelPass.js`): `models.js` says, per type, which look a building shows (`variant(b, place, ctx)`: a key, a state, a frost) and how to build it (`build(key, lod)`,
  metres).
  A look at a level of detail is built once (with three's colour management on for the while: the look's colours are sRGB to convert, the game's sprites plain bytes) into a kit, one part per material
  and state tag with each mesh's place baked in, and each part is one `InstancedMesh`: a frame refills the matrices of the buildings in view (`modelMatrix`: the footprint's middle, the building's turn
  plus the view's, a tile is 4 m whatever the footprint's size, so a 3 x 3 model spans 12 m, sunk while it rises), and a part shows only for the buildings whose state shows it (`partShows`: a dry
  fountain has no stream).
  A draw call a part whatever the number of buildings; a look unused for 600 frames is freed.
* **Looks of several kits** (`more`): a variant may return, besides its own kit, a list `more` of other kits each with the matrices (in the building's own metres) of its copies: a farm's farmhouse, its
  kind's things, its nine trees or six vine rows, its animals (their matrices refilled each frame: `farm.js moveAnimals`, `livestock.js herdPlaces`, each animal wandering a loop in its own cell of the
  pen and stopping to root or graze); a granary's goods by food.
  Each kit is instanced on its own across every building that shows it, so the farms in view cost a draw a part of each kit, not a draw a farm.
  Kits that are parts, not buildings, are built by their key's first word (`models.js MODEL_PARTS`, `modelFor`).
  A farm's list is kept per building (`farmModel` memo) and made again only when its look changes (a step is a fifth of a harvest; the season, its condition, its herd), never with the day's growth; a
  granary's when a place fills or empties.
* **Building kits** (`BUILD_MS`, `prefetch`): a frame builds kits at a new level of detail for 8 ms at most and draws what else it needs at another level already built (a look with no level built yet is
  built at once: there is nothing else to draw); with time left it builds the levels either side of the one in view, one kit a frame and only one it guesses will fit (from the level built: a finer level
  costs about four times a coarser one), and keeps them alive while their look is in view, so a zoom step mostly finds them ready.
  A kit is cheap to build: `shapes.js` keeps its rounded boxes as plain geometry (a RoundedBoxGeometry's `clone()` built the box again from its parameters, 0.2 ms a block) and `rural.js blk` keeps
  finished blocks by size (sizes to 4 cm, seven wobbles): the granary's building at full detail in 12 ms (62 before), a farmhouse in 7 (36).
  Measured (RTX 5060 Ti, the demo city with a farm of each kind and a granary, the worst frame in the 1.5 s after each zoom change, 2, 1.5, 1, 0.5, 2): 300 and 233 ms with every kit built at once; now
  67 / 67 / 17 / 50 / 17 ms, the sprites' own work at a new zoom (the same city without the farms' models, v0.20.9: 83 / 33 / 17 / 83 / 67).
* **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, Large map, the demo city and 40 farms and granaries placed with the game's tools round it, Ground High, render scale
  100%, ms a frame with the picture read back, zoom 0.5 / 1 / 2): 18.5 / 17.6 / 17.9 with their sprites (v0.20.9), 20.5 / 19.8 / 19.7 as models (51 / 39 / 15 models in view, 0.12M / 0.39M / 0.67M model
  triangles, 173 / 302 / 199 draw calls with the shadow map's); the GPU timer 13.6 / 13.8 / 14.3 and 18.6 / 17.7 / 15.4 ms.
* **Cost at the closer zooms** (the same GPU, browser and screen, Large map, demo 3 after 120 days and the farms, centred on the market, the camera panning, ms a frame with a 1 px read back, Ground
  High, render scale 100%, zoom 1 / 2 / 3 / 4 / 6): 21.8 / 20.8 / 20.3 / 20.4 / 20.4; the GPU timer 9.0 / 9.0 / 9.2 / 9.0 / 9.3 ms; 339 / 211 / 125 / 79 / 77 draw calls; 28 / 19 / 13 / 11 / 9 models in
  view, 0.26M / 0.59M / 0.42M / 0.35M / 0.24M model triangles.
  Closer costs nothing more: fewer things are in view, and the ground's shader runs once a pixel whatever the zoom.
  Render scale's Auto, which judges by the frame time, needs nothing new.
* **A farm needs the 3D ground** (`needsGround`): its field is the ground's; with the ground's sprites (Off, or still loading) a farm keeps its sprite, which draws its field.
  The granary has no such need.
* **A model's lamps** (`lamps`, `models.js modelLamps`): the granary's lantern, lit while it is staffed, adds a pool and a glow to the night's light map (`Renderer.modelLampLights`) only when the
  building is drawn as a model, so the Classic renderer's night is as it was.
* **Goods where the camera sees them**: a warehouse's loads fill bay by bay, the bays farthest from the camera at the view's turn first (`slotOrder`: the art turn T, the camera looking from +x +z), one
  load after another (a quarter full is the two far bays packed; when rounding every good up to whole loads asks for more than 32, the biggest give loads up and every good keeps one: `fitLoads`), so how
  full it is reads from the back of the court forward, which the front walls hide least.
  A market's goods take its stalls likewise (`stallOrder`), the far stalls' counters facing the camera over the court, in a fixed order of goods (grain, vegetables, fruit, meat, oil, wine, pottery,
  furniture, clothing, marble: eight stalls, so a market with all ten shows eight), the fish always on the tholos.
  Turning the view moves them to the stalls and bays the new view sees best.
* **The market, the forum and the warehouse in the game** (`models/commerce.js`): states by the parts' tags `open` and `shut` (`partShows`: staffed or not), their goods as `more` (`marketWares` and
  `warehouseLoads` hand out a list cached by the building's stock record, made again only when a load or a step of fullness changes or the view turns; `moreOf` turns a list into kits and matrices once):
  one kit a good and step, shared by every market or warehouse that shows it, so a city's stores cost one draw a part of each good in view and nothing is rebuilt as stock changes.
  A market's wares are a kit a good and step merged by material (no part for each step's share); a good from detail 1 out is one mesh in one plain material with its colours baked into its vertices
  (`Bin.group`), and casts no shadow (`goods`): its shadow is a few pixels long there, and each part casting is one more draw in the sun's pass.
  Their lamps (`lamps`, lit while staffed): the forum's two lanterns by its middle door, the tholos's lantern (given facing both ways: `modelLamps` keeps the one on the side in view), the warehouse's at
  its gate (a warehouse's sprite stays dark at night; its model's watchman's lamp burns).
  A building drawn as a model is lit at night by its lamps only, not its sprite's windows, which would hang in the air beside it.
  The 2D flags of a type drawn as a model are left out (its sprite's poles are not there), and so are the warehouse's 2D stock stacks (`drawWarehouseStock`): the model shows its stock itself.
* **The prefecture and the engineer's post in the game** (`models/services.js`): their state from the sim's fields, read only: the engineer's post `open` while staffed, else `shut`; the prefecture `out`
  while any of its walkers is on fire duty (`toFire` or `extinguish`, counted as `sim/risk.js fireCrewOut` counts them: `crewOut`, from the pass's game; first, since men at a fire fight on when the post
  loses its staff, and the kit is with them), else `open` staffed or `shut`; a ghost (no walkers) shows it staffed with its crew home.
  `partShows` knows the tags `staffed`, `home` and `out`.
  One kit a look and level whatever the state (the states are parts shown or not), so a fire changes no kit; in a hard frost (snow 2 or 3) the pump's water is ice (`prefecture:ice`, as the well's).
  Their lanterns (`lamps`, lit while staffed) face the front: the prefecture's by its door, the engineer's post's at its workshop's corner; the prefecture's 2D torch and flag are left out with its
  sprite.
* **The town walls in the game** (`render3d/walls/wallGame.js`; the pieces `models/townWall.js`, chosen by `walls/wallLayout.js`, the entries `models/wallModels.js`): a wall or gate tile is no building,
  so the renderer hands each one in view to the model pass as a stand-in building of type `wall` (`wallModelPlace`: `{ id: -1 - i, type: 'wall', key, state, more }`) and the pass instances it like any
  model: a draw call a part of each piece in view, however long the wall (`MODELS.wall.variant` returns the key the stand-in carries).
  Its `T` is the piece's own turn in the view, its `rise` from `wallRise` (`noteWalls`, called by the renderer every frame with either back end, compares the wall layer with its copy at each map
  revision: a tile that was not there rises over half a second, the first wall of a game too; a map seen first, a load, raises nothing).
  The pieces (`wallPiece`, pure, tested in node): the tile's neighbour mask (walls, gates, Turris buildings, as `Renderer.wallMask`) turned into the view (`rotMask`) is one of six shapes, lone, end,
  straight, corner, tee, cross, built along its canonical mask (`CANON`) and turned T (`shapeOf`: `rotMask(CANON[shape], T)` is the view mask); a tower on it (`towerOf`): `round` beside a gate on that
  gate's line, `square` at a corner both of whose runs go on two tiles (a wall dragged on a slant is a staircase of corners: no towers), at a tee or cross, and every `INTERVAL` (8) tiles along a
  straight run unless a gate, a Turris or a corner is within two; a gate a gatehouse whose wall runs along the canonical x, turned 0 or 1 by its road (`gateAxis`); damage 0, 1 (under half its hit
  points, where the 2D art draws it battered) or 2 (under a quarter: `damageLevel` of `sim/damage.js wallHpOf`); `stubs`, the view directions of a Turris beside it, each a stub kit (1.25 m of wall past
  the tile's edge into the tower's face) in `more`, turned from the piece's turn to its own (a gate's too, along its wall's line).
  Kit keys `wall:{look}:{shape}[+{tower}]:{damage}`, `wall:{look}:gate:{damage}`, `wall:{look}:stub:0`; the look is the province's stone (`wallLookOf`: polygonal for the limestone hills, tufa for the
  volcanic country, ashlar for Lucania and the provinces, brick for the Po plain), kept per game.
  A gate's state is `open`, or `shut` while any unit `hostileToRome` is within `GATE_WATCH` (14) tiles (`gateShut`: the enemies' tiles read once a game tick); its doors are parts tagged `open` and
  `shut`.
  **Seams**: every piece runs its footing, body, string course, walk, parapets and merlons to the tile's edge at the same heights and thicknesses on the wall's line, the merlons at fixed places from the
  tile's middle (`merlonP`, a crenel across the edge), so any two meet at any turn (a test compares every arm's section at the edge with the straight wall's); the stone's textures are read at the
  world's metres on each face's own plane (`materials.js` `worldUV`, a uniform of the look's one program: `uLookWorldUV` sets `vMapUv` and the other maps' UVs from `vLookWPos`), so the masonry runs on
  from tile to tile and its repeat (4.8 m, 6 m) never lines up with the tiles; under a view turn the pattern shifts with the world, as the snow's noise does.
  **Clicks**: the wall's sprite is not made; a cover sprite as tall as the model is (`wallCoverSpec`, boxes at the model's heights, a gate's passage left open so a walker in it is clicked, `wcov:` keys
  in `coverSprites`), kept in `coverStrips` so a figure the model hides is hidden to a click; the tile is picked by its footprint as before.
  **Night**: a gate's torches (`gateTorchPoints`: the two on the face the view sees) take the place of the 2D gate's glows in the light map; the Turris's torches are its `lamps` (front and back, the one
  in view).
  **Ghost**: a dragged wall's plan (`Renderer.placeGhostModels`, `wallGhosts`) shows each tile to be built as the piece it would be with the plan's other tiles standing (its towers too, a planned gate's
  round ones: `extra.gateAt`), through `ghostModel` with its `variant` worked out (`modelPass.js placeGhost` takes it as given).
  The 2D `wallSpec` sprites still draw with Classic and until the models are ready.
  **Triangles** a piece at detail 0 / 1 / 2 (polygonal): straight 360 / 288 / 168, corner 456 / 384 / 204, tee 540 / 444 / 240, cross 720 / 600 / 312, a square tower on a run 5.3k / 1.5k / 344, a round
  one 1.5k / 904 / 288, the gatehouse 2.9k / 1.5k / 668 (cracked and breaching pieces a few hundred more, their rubble), the Turris 23.8k / 3.7k / 0.7k (its archers only close up).
  **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, Large map, demo 3 with two rings of wall round it, 246 tiles, Ground High, a slow pan, 240 frames with a 1 px read back,
  other work on the machine making the frame times noisy; the GPU timer the steadier figure): GPU 8.6 / 9.9 / 8.4 / 8.9 ms at 0.5x / 1x / 2x / 6x against 8.1 / 9.0 / 8.0 / 8.5 without the walls; the
  renderer's collect 1.6 / 1.2 / 0.4 / 0.3 ms against 1.0 / 1.5 / 0.3 / 0.2 (246 / 139 / 26 / 9 wall tiles in view, 50k / 74k / 24k / 3k more model triangles, 30 / 67 / 36 / 18 more draw calls).
  Their shadows (they cast into the sun's map with the other models) cost nothing measurable.
* **The aqueducts and the reservoir in the game** (`render3d/aqueducts/aqueductGame.js`; the pieces `models/aqueduct.js`, chosen by `aqueducts/aqueductLayout.js`, the castellum `models/castellum.js`,
  the entries `models/waterModels.js`): as the town walls, an aqueduct tile is no building, so the renderer hands each one in view to the model pass as a stand-in building of type `aqueduct`
  (`aqueductModelPlace`: `{ id: -1 - map.size - i, type: 'aqueduct', key, state, ice }`), instanced like any model, a draw call a part of each piece in view; it rises over half a second when built
  (`noteAqueducts`, called every frame with either back end, `aqueductRise`).
  **The piece** (`aqueductPiece`, pure, tested in node): the tile's mask (the low four bits its aqueduct and reservoir neighbours, the next four which are reservoirs, as `Renderer.aqueductMaskAt`)
  turned into the view is one of the walls' six shapes (`CANON`, `shapeOf` from `walls/wallLayout.js`), and its arms, written E, S, W, N along the shape's canonical turn, say what leaves each side: `a`
  an arcade arm, `r` a stair of drops down into a reservoir, `-` nothing; on a road tile (`road`, never beside a reservoir: `besideReservoir`) it is the road's arch, the straight piece turned so its
  line runs across the road (`crossingAxis`).
  Kit keys `aqueduct:{look}:{arms}[:road]`; the look is the province's stone through the walls' `wallLookOf` (`aqueductLookOf`: tufa, lime for the limestone hills and the provinces, brick), the walls'
  own materials, so no program or texture is new.
  Its state is `flowing` while the layer says 2, else `dry`; parts tagged `full` (the channel's water, the damp of its leaks), `flow` (the stair's falls), `dry` (silt), `ice` (the margins frozen in a
  hard frost, `b.ice` from the snow level).
  **The pieces**: piers straddle the tile's edges, so a straight run is an arch a tile (2.8 m, the road's 3.1 m in dressed travertine with rusticated piers and a blank tablet, the Porta Maggiore's), a
  junction, an end or a lone tile a solid pier at the middle with a narrow arch through each arm; on top the specus, an open channel 0.68 m wide lined with signinum (a band of sinter at the water line),
  its water 0.12 m under the walls' tops (deeper, the near wall hid it from the game's camera), cover slabs over the piers.
  **Seams**: every arm runs its plinth, half pier, impost, string course, channel, coping and half slab to the edge at the same heights (a test compares every arm's section at the edge with the
  straight's), and the stair's last step is the castellum inlet's section at its footprint's edge (`AQ.inlet`).
  The channel's water (`aqueductWater`) and the tank's (`poolWater`) read their ripples at the world's metres (`worldUV`), so they run on across tiles; their own copies of the ripples move in
  `aqueductLife` (from the pass's `life` and the lab's).
  **The reservoir** (`MODELS.reservoir`): `flowing` while `hasWater`, else `dry`; `reservoir:{look}[:ice]` (the frost's dry puddle is ice); its inlets and intakes are `more` kits (`reservoirMore`, kept
  per building by a signature of its joins and their water): `reservoirJoins` reads the ring round its footprint in the model's own frame (the model turns with the building's turn and the view's
  together, `artTurn`, so its joins do not move with the view), an inlet (`reservoir:{look}:inlet`, its pour and rings while that aqueduct runs) at each aqueduct, into the house (`:house`) at the middle
  of its back, an intake (`:intake`) on a side on open water; `inletMatrix` turns the canonical +x inlet to its face and tile.
  **Clicks**: no cover sprite, as the 2D aqueduct kept none, so a walker under or behind an arch is clicked as before; the tile is picked by its footprint, the reservoir by its own.
  **Ghost**: a dragged aqueduct's plan shows each tile as the piece it would be with the plan's other tiles standing (`aqueductGhosts`, as `wallGhosts`).
  **Triangles** a piece at detail 0 / 1 / 2 (lime): straight 626 / 498 / 200, end 472 / 336 / 222, corner 932 / 660 / 438, tee 1102 / 694 / 458, cross 1566 / 1022 / 676, the road's arch 1106 / 738 /
  200, a stair into a reservoir with an arm beside it 862 / 710 / 362; the castellum 9.3k / 3.5k / 1.0k, an inlet 410 / 238 / 134.
  **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Large map, demo 3 and 147 more tiles of aqueduct dragged round it, all running, 240 frames of a slow
  pan with a 1 px read back each, medians): along the run, 107 / 54 / 25 / 9 tiles in view at 0.5x / 1x / 2x / 6x, 12.6 / 12.1 / 14.8 / 16.5 ms against 11.7 / 11.1 / 14.4 / 15.9 without it (the GPU
  timer 9.1 / 9.9 / 12.4 / 14.1 against 8.9 / 9.7 / 12.1 / 13.9; 22k / 26k / 16k / 6k more model triangles, 22 / 25 / 4 / 8 more draw calls); over the city at 0.5x and 1x (152 and 45 tiles) 18.4 / 18.2
  ms against 18.3 / 17.9; the renderer's collect 0.1 to 0.7 ms either way.
* **The fleet in the game** (`models/fleet.js`): states from the sim's fields, read only.
  A waterside building never turns; it faces `b.waterSide` (or, for a ghost, the side the terrain gives), so its models are built facing +z and turned by the matrices of `more`: the building's own kit
  is empty (`'navalia:none'`), and the building, the hull, the stock and the drill are each a kit drawn in its frame with the side's turn in its matrix, so one kit serves all four sides (a kit a side
  would build four).
  The Navalia `open` staffed or `shut`, its hull a kit by `hullStep(progress)` (0 none, 1 under 25, 2 under 50, 3 under 75, 4 finished: the 2D sprite's two looks split at 50 too), its timber, iron and
  linen the warehouse's loads (`'warehouse:load:timber'`, one a hundred, as many as the yard's places: `stockLoads`, `NAVALIA.stock`); the Statio `open` or `shut`; the Portus `open` or `shut`, and at
  drill (`portusDrill`: a liburnian there with `drill` its id and state `training`, the Portus at full staff with a road, as `sim/training.js trainsNow` asks, read without its berth lookup, which caches
  on the building) the crews' kit and the corvus down, else the racked oars and the corvus up.
  The `more` lists are kept by their signature (side, state, step, stock, drill, frost), a few dozen in a city.
  In a hard frost (snow 2 or 3) each building's `:ice` kit leaves out the foam round its piles, as the water's margins freeze.
  Their lamps (lit while staffed): the navalia's lanterns, the station's beacon and its door's lantern, the Portus's two.
  A lamp in the open is given facing both ways; one on a face (the shed's pillar, the principia's door) faces its water turned with the building: `modelLamps` takes a lamp's facing along x too (`sx`),
  so its glow never shows through the roof from behind.
  One of an older save standing wholly on land (`waterRows` 0) keeps its sprite, which has a look for that: a type's optional `fits(b)` (`overWater`) is asked by the back end's `hasModel(type, b)`
  wherever the renderer draws a building, its shadow or its lamps.
  Ships stay the game's sprites: they berth past the front rows (the building's own water is closed to boats), standing on their tiles' ground line, so a model hides one behind it and one in front shows
  whole.
* **The forts, the barracks and the military academy in the game** (`models/militaryModels.js`): their state from the sim's fields, read only.
  A fort is `out` while deployed (`b.rally`) or with men away at a distant battle (`sim/away.js postsAway`), else `open` while it has men (its units, `u.fort`) or staff, else `shut`; the men of every
  fort are counted once a tick (`armyOf`, kept per game by its tick).
  The cavalry fort's stalls hold a remount for each of its men while the fort is home, none while it is `out` (they ride out with the troopers) (`STALLS`, a `more` list made once for each count, the
  farms' horse kits, instanced with the horse ranch's).
  The barracks is `out` while staffed with a recruit's training begun (`b.trainProgress`) and not held back (`b.blocked`: no fort with room, no arms; the count then stays at 100), and shows its stock as
  `more` kits kept by what they show (`barracksMore`); the academy is `out` while men drill there (recruits training at it, soldiers whose days there have begun: `drillersAt`, counted once a tick as
  `sim/training.js inTraining` counts them), its rider's horse a `more` kit.
  One kit a look and level whatever the state (`fort_legion`, `fort_legion:ice`...), so deploying a fort rebuilds nothing.
  The soldiers at rest stay the game's: drawn after the fort's strips (`Renderer.yardDepth`), over the model, picked as before; the rally standard stays the game's too, draggable.
  Their lanterns (`lamps`): at the forts' gates while the fort is not `shut` (from the game the pass last drew, `lastGame`, since `modelLamps` asks of the building alone), at the barracks' and the
  academy's gate piers while staffed.
  A build ghost shows each manned or staffed, with nothing in store.
  Cost, measured (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at 2x, the Large demo city with a garrison and an academy, the five in view, median ms a frame with a 1 px read back, three runs): 19.2 / 17.8 /
  17.6 ms at zoom 1 / 2 / 4 against 17.1 / 15.8 / 15.0 with their sprites, 155 to 190 more draw calls (the first cut, every part casting and every figure in its own cloth, drew 230 more).
* **The school, the library and the academy in the game** (`models/education.js`): their state from the sim's field, read only: `open` while staffed (`efficiency` above 0), else `shut`; their walkers
  out on their rounds change nothing, the building is still at work.
  One kit a look and level, no ice.
  Their lanterns (`lamps`, lit while staffed) face the street: the school's on its gate pier (one under the portico sat behind the awning, and the night's glow, which has no depth, showed on the roof),
  the library's two on its gate piers, the academy's two in its gateway.
  A build ghost shows each open.
  Console: `learning` builds a library and an academy beside the city (and a school if it has none).
* **The barber, the physician, the baths and the hospital in the game** (`models/health.js`; the models `models/tonstrina.js`, `medicus.js`, `balneum.js`, `valetudinarium.js`, what they share in
  `models/healing.js`): their state from the sim's fields, read only.
  The barber, the physician and the hospital are `open` while staffed (`efficiency` above 0), else `shut`; their walkers out change nothing.
  The baths take the fountain's states (`bathsState`, the same rule as `models.js fountainState`, kept in its own file: models.js imports health.js): `flowing` with `hasWater` and staff, `still` with
  water alone, `dry` without (the sim sends no bather out without water); their parts use the fountain's tags (`full`, `flow`, `dry`), the frost's `ice` (steam: shown only while flowing in a hard frost)
  and a tag of their own, `cold` (`partShows`: `still` or `dry`, the shut doors and the cold furnace).
  One kit a look and level whatever the state; a hard frost (snow 2 or 3) is its own look, `baths:ice` (the pool's water in the well's ice, no spout and nobody in the water).
  The tholos's cone is one geometry in two materials (`tholos-tile`, `tholos-tile-warm`), the cold one taking snow and the warm one (`flow`) little, so working baths shed the snow in winter.
  **Steam and smoke** (`healing.js plume`, `steamMaterial`): crossed ribbons of a grid whose vertex colours carry an alpha fading to nothing at their edges and top (RGBA colours: a part of their own),
  both faces built (the material is one-sided, one program fewer), see-through and writing no depth; their own copy of the water's ripples as a normal map, scrolled upward by the look's clock in the
  material's `onBeforeRender`, so they seem to rise and curl with no hook in the model pass and nothing moving on the CPU; built at every level, so the warm-up compiles their program.
  People are actors (see "The people"); a patient abed lies (the `lie` clip) under a blanket of the kit's (`healing.js blanket`), the hospital's beds and blankets built at every level as its sick are
  drawn.
  Their lanterns (`lamps`): the barber's and the physician's by the door, the hospital's hung in its gateway and by the hall's door, the baths' in their gateway and the warm room's window (facing +x:
  `[x, y, z, 0, 1]`), lit only while flowing.
  Triangles at the three levels: barber 10.9k / 3.0k / 1.0k, physician 21.4k / 4.2k / 2.3k, baths 23.1k / 9.9k / 3.4k, hospital 75.2k / 24.0k / 4.3k (the hospital's ranges keep their tiles' full detail
  but not the hundred bevelled rafters' ends under their eaves, a fifth of its first cut).
  A build ghost shows each at work, the baths dry where the reservoirs' pipes do not reach.
  Console: `healing` builds baths inside a reservoir's piped area (piping water to the town first if none reaches), a hospital, and a barber and a physician if the city has none.
* **The senate house and the governor's residences in the game** (`models/government.js`; the models `models/curia.js`, `praetorium.js`, `praetoriumMaius.js`, `regia.js`, what they share in
  `models/domus.js`): their state from the sim's fields, read only (`governmentState`): `shut` unstaffed (an empty office; a residence without its servants, which the sim's desirability counts for
  nothing); `out` staffed with trouble close (`alarmed`): a rioter making for this very building (sim/crime.js, a rioter's `target`: the residence is a mob's first choice, the senate its second) or a
  unit `hostileToRome` within `ALARM_TILES` (14, the gates' watch: raiders, Caesar's legions, a native warband attacking, wild beasts), read once a game tick (`watchOf`, kept per game by the tick); else
  `open`.
  A ghost (no id) shows `open`.
  The parts' tags are the ones there were (`open`, `shut`, `out`, `staffed`): the household only `open`, the guard at the door `staffed`, more guards `out` (the senate's senators, magistrate, lictors
  and guard are actors, below: `curiaActors`); the doors and shutters open `open`, shut in both `shut` and `out` (two copies of one geometry, as two tags: no new case in `partShows`); the fountains'
  jets, their rings and the basin's overflow `staffed`; the lanterns' lit panes `staffed`, their dark ones `shut`; the governor's standards fly `staffed`.
  **The columns** of every colonnade are kits of their own (`more`: one entry a colonnade, a matrix a column, made once a type and shared by every building of it), built by their key (`{type}:col:{i}`:
  `modelFor` takes the key's first word, the type, so no `MODEL_PARTS` entry) and warmed with the type: a palace's columns are one draw a part for every one in view, their geometry held once.
  One kit a look and level whatever the state; a hard frost (snow 2 or 3) is the residences' own look (`{type}:ice`): their pools and basins in the well's ice, the jets, rings and overflow gone.
  Their lamps (`lamps`, lit while staffed, `out` included): the curia's lampstands in its porch, the house's and the villa's lanterns either side of the door, the palace's lampstands at the head of its
  steps and on the hall's porch, all facing the street.
  The 2D flags are left out with their sprites (the models fly their own standards).
  Console: `government [house|villa|palace]` builds a senate house near the city (if it has none) and the residence of that grade, taking down the one standing (and putting it back where it stood if the
  new one finds no room).
  Triangles at the three levels (the model and its columns, at work): curia 46.1k / 6.6k / 1.9k, house 47.6k / 12.2k / 5.5k, villa 71.1k / 15.7k / 6.7k, palace 90.6k / 20.5k / 8.5k.
  Cost, measured (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Large map, demo 3 with the senate and all three residences standing together beside it (the one-at-a-time
  rule set aside for the measure), staffed, the app's own loop stopped and 240 frames drawn with a 1 px read back each, medians of two runs, the GPU timer the steadier figure): GPU 19.0 to 19.6 / 20.5
  to 23.6 / 17.7 to 17.9 ms at zoom 1 / 2 / 4 against 18.0 / 18.2 to 21.9 / 16.6 to 16.7 with the four as their sprites, 146 / 222 / 106 more draw calls with the sun's shadow pass, 55k / 255k / 137k
  more model triangles; the frame's wall time was noisy (other builds on the machine): 22.9 to 40.2 ms either way.
  A city has one residence, so half that in play.
* **The temples, the oracle and the mission post in the game** (`models/religion.js`; the models `models/aedes.js` (the small temple, and the builders both sizes share from their measures:
  `templeFrame`, `buildTempleBody`, `buildTempleGod`), `templum.js`, `tholus.js`, `sacellum.js`; each god's identity in `numina.js` (`NUMEN`: order, colours, dedication; the emblems, acroteria, pediment
  reliefs, cult statues); the rites in `sacra.js` (the altar, its fire, the smoke, garlands)): temples are placed often, so a temple is several kits instanced apart (`more`): the **body** every god's
  temple of a size shares (`aedes:body`, `templum:body`: podium, cella, roof, altar, doors, fire, the garlands), the **columns** of the god's order (`aedes:col:<order>`, one kit an order, a matrix a
  column; the grand temple's portico `templum:porticus`), the **smoke** over the altar (`sacra:smoke:thin|thick|wrath`, see-through), the festival's victim (the farms' pig, `pig:1:stand`); the
  building's own kit (`temple_<god>`, `temple_large_<god>`) holds only what makes it its god's, its small things (a plough, an anchor, sheaves, pots) in one part of plain colours, so forty temples of
  five gods draw the bodies in one call a part.
  The `more` lists are kept by their signature (size, god, state, angry).
  States from the sim's fields, read only (`templeState`): `shut` unstaffed; `out` staffed in its god's festival month (`festivalNow`: the god's `festivalsHeld` above 0 and `monthsSinceFestival` back at
  0, sim/religion.js holdFestival); else `open`; a ghost shows `open`.
  Tags as the other staffed buildings': the doors and the fire's embers `staffed`, the flames `open` and the festival's bigger ones `out`, cold ash and the shut doors `shut`, the feast's garlands `out`;
  the people of the rites (the priest, his boy, a worshipper; at a festival the flute player, the victimarius, the crowd) are actors (see "The people": `templeActors`).
  The god's mood (`godAngry`: its `angered`, from its wrath until its mood climbs back over GOD_CALM_MOOD) swaps the smoke for `wrath`: a soot cloud in a dark material of its own (`darkSmokeMaterial`:
  dark vertex colours on the steam's white came out a pale haze over a white temple), its alpha lifted.
  The oracle (no staff) is always `open`, its spring ice in a hard frost (`oracle:ice`), its ten columns one kit turned each to face out, vapour from its cleft; the mission post `open` staffed or
  `shut`, its olive the farms' olive kit and its gifts the warehouse's loads, instanced with theirs.
  Lamps (`lamps`, lit while staffed; the oracle's always): the altar's fire and the porch's lampstands, the oracle's tripods, the mission post's gate lantern and altar, facing the street.
  A temple drawn as a model burns its own fire, so the renderer leaves out the sprite's altar flame (`live: 'altar'`).
  Console: `temples [n]` builds n small temples of each god (default 1), a grand temple of each, the oracle and (in a city with native villages) the mission post near the city
  (`demoCity.js buildDemoTemples`).
  Triangles at the three levels, at work (the model and every kit of its `more`): small temples 36k to 46k / 8k to 10k / 2.5k to 3.2k, grand temples 57k to 75k / 15k to 17k / 4.5k to 5.4k, the oracle
  50k / 13k / 5k, the mission post 33k / 11k / 1.9k.
  Cost, measured (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Ground High, Large map, demo 3 and `temples 7`: 47 religious buildings, the app's own loop stopped and
  240 frames drawn with a 1 px read back each): 25.4 / 26.2 / 23.5 ms a frame at zoom 1 / 2 / 4 (47 / 41 / 11 of them in view, 0.74M / 2.47M / 0.91M model triangles) against 22.1 / 23.5 / 22.2 with the
  same buildings as their sprites; 160 / 254 / 82 more draw calls with the sun's shadow pass, the renderer's draw 2.4 ms more at zoom 1 and 2 (the cost is the CPU's, a draw call a part); the GPU timer
  16 to 18 ms either way.
* **The training buildings in the game** (`models/training.js`; the models above): their state from the sim's fields, read only (`trainingState`): `shut` unstaffed (sim/entertainment.js trains nobody
  then); `out` staffed while a `performer` walker of its own is on the road to a venue (`performerOut`: its `walkers` list, each looked up in the pass's game, so a walker of another kind or one gone
  changes nothing); else `open`; a build ghost (no walkers) shows `open`.
  The sim keeps no count of a menagerie's beasts, so they are always in their cages but the one on its way to the arena.
  One kit a look and level whatever the state; the gladiator school's, the menagerie's and the stable's `:ice` looks in a hard frost (snow 2 or 3); the stable's look by its faction (`factionOf`: one of
  the four by the building's id, `chariot_maker:<f>`), its driver's colours too (its cast kept by state and faction).
  Lamps (`lamps`, lit while staffed): the gate piers' lanterns, facing the street.
  Console: `training` builds an actor troupe, a gladiator school, a menagerie and a chariot stable near the city (`demoCity.js buildDemoTraining`).
  Cost, measured (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Large map, demo 3 with the console's arena and hippodrome: a gladiator school, a menagerie and a chariot
  stable by the venues, staffed and at work; the app's loop stopped and 150 frames drawn with a 1 px read back each, the best median of three runs each way, other builds running on the machine): 25.3 /
  26.3 / 26.2 ms a frame at zoom 1 / 2 / 4 against 23.9 / 27.1 / 26.5 with the three as their sprites (v0.20.27), the GPU timer 17.4 / 18.6 / 18.2 against 16.4 / 18.0 / 19.7: within the runs' noise; 32
  / 32 / 25 more figures in view (people, beasts and cars, a draw a piece), 32k / 85k / 163k more triangles.
* **The venues in the game** (`models/venues.js`; the models `theatrum.js`, `amphitheatrum.js`, `arena.js`, `circus.js`, their crowd and fittings `venue.js`, their people `venueActors.js`, the shows
  that move `venueShow.js`): their state from the sim's fields, read only (`venueState`): `shut` unstaffed, `open` staffed with shows booked (a show on: sim/services.js venueActive's test), else `out`;
  a hippodrome's other sections (`hippodrome_part`) take their main section's state and acts (`venueOf`, `sectionOf`: the main is section 0, a part its `section`, a build ghost its place in the plan's
  row, passed by `Renderer.placeGhostModels` as `section`, so a ghost Circus shows its three stretches).
  The acts (`venueActs`) are the `shows` booked: a play, bouts, a hunt, races.
  Tags: the awning, the lampstands' flames and the race's gates `open`, the furled awning `out` and `shut` (two copies of one geometry), the gates' leaves open `staffed`, shut `shut`.
  One kit a look and level whatever the state; the hippodrome a kit a section (`hippodrome:s0` to `s2`, both types built by one entry).
  **The crowd** is `more`: crowd groups instanced across every venue in view (one draw a part of each of the twelve group kits for the whole city), at the seats each model lists (`theatrumSeats`,
  `amphitheatrumSeats`, `arenaSeats`, `circusSeats(section)`: rows of groups along each row's curve, clear of the gates, boxes and stairs), filled by the share of its seats the city fills (`venueFill`:
  the people over the seats of every working venue of the kind, VENUE_SEATS, in fifths, at least one; the hippodrome by `CIRCUS_FILL`, 3,000, as it seats the whole city), each group on its feet or
  seated by the show's mood (`crowdMore`, a list kept by signature: in the arenas a wave of excitement round the oval and a few always up, at the theatre the audience rising to applaud now and then, in
  the circus the stands on their feet where the leading chariot passes), the mood stepping with the game's ticks (`showTick`: paused, the crowd holds still); no show, no crowd.
  The Arena's façade bays and the amphitheatre's stage are `more` too.
  **The people** (`venueActors.js`, cached by state, acts and section): masked actors (the training buildings' `sprop:tragic` and `sprop:comic`, worn on the head's bone) declaiming, talking and
  listening on the stage with a piper, the decurions seated in the theatre's front step and the editor and his lictor on the tribunal; the editor and his guest in the amphitheatre's box, the referee
  (summa rudis, his long rod the trainer's `sprop:virga`) by each bout, pipers; the governor and his guests in the Arena's box and the editor across; the governor in the Circus's pulvinar, the lap
  counters on the spina, the magistrate in his box over the gates with his arm up; attendants raking the sand when nothing is on.
  **The shows that move** (`venueShow.js`) are made-up units handed to the units' pass by the back end each frame after the real ones (`venueShows`, from `webglBackend.js present` before the pass ends;
  ids negative from the venue's), so they are drawn with the units' gear, fight clips and beasts: a pair of gladiators (`boutAt`: they circle, then trade blows, each `strikeTick` landing on its tick and
  each flinching at the other's `hitTick`; a murmillo against a thraex, at the Arena also a retiarius against a secutor: the unit look's `kit`), the hunt (`huntAt`: a venator with his spear, `look`
  'venator', against a lion, `look` 'lion': the menagerie's maned lion, `quad:lion`, stalking round him at a walk and roaring as it rushes in), and the race (`raceAt`, `chariotAt`: four quadrigas of the
  factions, `look` 'racer', a charioteer in his colour behind four horses at the gallop, two lanes round the spina, two cars to a lane a third of a lap apart, each faster and slower by turns so they
  pass; `lapsNow` counts the leader's laps for the eggs and dolphins, seven to a race).
  Every clock is the game's ticks: paused, a show is a still picture.
  They stand on the map's tiles as the building stands (`localToMap`, `trackToMap`: the hippodrome's track coordinates as `renderer.js raceSpot` lays the 2D race, tested at every turn); a venue drawn as
  a model leaves out its 2D crowd and, while the units' pass draws, its 2D race.
  Lamps (`lamps`, lit while a show is on: `modelLamps` asks of the building alone, so the state is read with the game the pass last drew): the lampstands by the stage and the gates, the torches and
  lanterns at the entrances, the circus's lampstands along its podium.
  Flat parts (the sand, the dark of openings, paving, water, flames: `flatParts`) cast no shadow, nor do the crowd's groups past detail 0.
  Console: `shows` builds an Arena, an amphitheatre and a Circus beside the city if it has none and books every show for a month (`demoCity.js bookDemoShows`).
  **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Large map, demo 3 with `shows`: a theatre, an amphitheatre, an Arena and a Circus, every one in a
  show and its crowd at a fifth (a new city's people), the app's loop stopped and 240 frames drawn with a 1 px read back, medians; other builds ran on the machine, so the frame's wall time was noisy and
  the GPU timer is the steadier figure): on the quiet runs the frame took 26.4 to 28.9 / 26.3 to 26.9 / 26.4 to 26.9 ms at zoom 1 / 2 / 4 against 24.1 to 25.0 / 25.4 to 25.9 / 23.8 to 24.2 with the four
  as their sprites (the GPU timer 19.1 to 21.8 / 19.3 to 20.8 / 18.4 to 21.0 against 17.1 to 19.1 / 17.6 to 19.2 / 17.4 to 20.9), with 165 to 205 more draw calls and 0.17M more triangles (the crowd at
  its closest level most of them: a group 1.1k triangles, its bodies alone casting).
  A laptop's RTX at about half this GPU would pay about twice the venues' GPU share, a millisecond or two more at 1x with all four in view; the crowd's and the shows' CPU does not grow with the GPU.
* **The civic monuments in the game** (`models/civicMonuments.js`; the models `thermae.js`, `mansio.js`, their shared pieces `civicParts.js`: rising walls cut at the course reached, groin and barrel
  vault skins, a lunette with a thermal window, a polygonal drum (those three now only the Caravanserai's), rubble and soot; the site's dressing is `worksite.js`'s).
  The look is read from the sim's site record (`b.mon`), never written: a ghost (no id) shows the finished monument at work; a site shows the stage under way at one of `STEPS` (4) steps of its work, a
  kit a step (`thermae:s<stage>:<step>`), its rising courses and its site (scaffolds, cranes, piles; centering where an arch needs it) built into that one kit; while a camp's crew is on it
  (`camp.crew.state === 'site'`, read once a tick for the city) and it is not halted, the kit is the `:w` one (its treadwheels drawn by `worksite.js siteMotion` as `more`) and its actors are
  `siteActors` (the crew and the cranes' men); finished, `thermae` / `mansio_magna` (`:ice` in a hard frost, `:sacked` while sacked).
  States through `partShows`' existing tags: the baths `flowing` / `still` / `dry` (fire, steam with `ice`, water), the inn `open` / `out` / `shut`; the store's own kit (`thermae:wood`,
  `mansio_magna:food`) is `more` while the store holds any.
  Casts are packed once a state; lamps (the baths' gate lanterns, tub hall windows and stoke hole, the inn's gate) light only while it works.
  A stage's kit is about 40 ms to build at the full level and is built a few times a stage.
  Triangles (finished, at work): the baths about 62k / 24k / 7k, the inn about 68k / 25k / 7k at the three levels; their sites at most 44k and 57k.
  New for them: the people's clips `trigon`, `halteres` and `swim` and the props `ball` and `halter` (appended), the mule as the horse rig's `quad:horse:mule[:pack]` option (long ears, no hanging mane,
  a pack saddle and panniers), and `beast:<kind>` as a people piece (the walkers' rigid ox at a wagon's pole).
  The look lab's Civic monuments scene (Shift+H, `labCivic.js`) shows both at every stage and finished in each state.
* **The native villages in the game** (`models/villages.js`; the hut `models/tugurium.js`, the meeting place `concilium.js`, the plot `arvum.js`, the flocks on the beast rig (`units/quadRig.js`,
  `quadMesh.js`: `goat` and `sheep`, appended), what they share `villageKit.js`, their surfaces `surfacesNative.js`: `daub` and `drystone`): their state from the sim's fields, read only (`villageState`,
  the same for every piece of a village): `war` while the meeting place's `attackDays` run (its men are the villagers out as units), else `angry` with the piece's anger at `ANGER_MAX` (a plot follows
  its meeting place), else `trade` while a mission post is at work (`sim/natives.js postWorking`, asked once a game tick: `watchOf`), else `calm`; a ghost or a piece without a game is `calm`.
  The people are the game's (`game.city.natives.people`: `ligurian` in the missions, `native` in the sandbox), read through `ctx.villagePeople` when a caller gives it (the lab, the tests: the model
  pass's own `ctx.people` is its people batch).
  Every piece is several kits instanced apart through `more`, its own kit empty (`tugurium:none`, `concilium:none`, `arvum:none`): a hut is one of six forms (`tugurium:<people>:<form>:<age>`, the
  Ligurians' round, oval and stone huts, the generic people's capanna, roundhouse and longhut; two thatches) turned so its door faces its meeting place (`hutLook`: the map's frame is the model's at the
  art's turn 0, so the turn holds at every view turn; the hut itself a little off the quarter turn, its yard by quarter turns only, which keeps a square in its tile), with its yard's things
  (`tugx:<thing>`: a saddle quern where the grinder kneels at the clips' `QUERN`, a woodpile, jars, a rack, a warp-weighted loom, a chopping block, a hurdle, a beehive) its hearth's smoke over its apex
  (`vsmoke:hut`) and now and then a goat tethered in a back corner (an actor grazing, looking up now and then), all from its id (`hash01`); the meeting place is its base (`concilium:<people>`: the ring,
  the hearth's kerb, the logs at `SEAT_H`, the lean-to or the pole hall, the fold, the statue-stele or the carved posts) turned a quarter turn by its id, the fire (`vfire:small` or `vfire:great`, the
  tongues in `village-flame`, the foliage's flutter in `VERT_SWAY`: alive on the GPU), the cauldron at the clips' `MORTAR` (calm), the spears and shields (roused), the goods for the trader (`vgoods`:
  hides, fleeces, honey, cheese, timber), the woods' downy oak by the month (`voak:<look>`, flora/treeModel.js; a few masses of leaf at the far level) and the smoke; a plot is
  `arvum:<people>:<crop>:<stage>`, the crop by its id, the stage by the month (`cropStage`, the year in the hills: the sim grows nothing there), turned by its id.
  The flocks are beasts on the beast rig, actors as the menagerie's are: the fold's three or four (`foldFlock`) walk a few steps and graze at each end (`goat:walk`, `sheep:walk`, `goat:graze`,
  `sheep:graze`: the neck down to the grass, the jaw working, a look up and a step forward once a loop), a hut's goat grazes where it is tethered; the goat lean and horned with its beard (`goatHorns`),
  the sheep deep under a fleece in the mantle's slot, both on small cloven hooves (`cloven`).
  The `more` lists are kept by their look (form, turn, things, state, the oak's look) and shared by every piece that looks so, nothing written a frame; casts by their look and state; the lamps by id,
  forgotten when the pass draws another game (the villages' ids start again in every game).
  A plot `needsGround` (its soil is the ground's, a farm's field's kind: with the ground's sprites it keeps its sprite).
  Lamps: a hut's hearth at its door, facing out of it (`HUT_LAMPS`, kept by id when its variant runs: `modelLamps` asks of a building alone); the meeting place's fire, given facing both ways.
  Console: `villages calm|angry|war|trade` sets every village's state (a staffed mission post for trading, built if none).
  Triangles at the three levels (the whole look with its kits): a hut 4.4k / 1.5k to 1.8k / 0.4k to 0.5k (the hut kit alone 1.4k to 5.3k / 0.8k to 1.1k / 0.1k to 0.3k), a meeting place 22.5k to 25.0k /
  5.0k to 5.6k / 1.8k to 2.5k, a plot 0.8k to 29.5k / 0.2k to 3.1k / under 0.1k (bare earth to a ripe crop in ear).
  A hut's hearth is drawn inside it at the full level only, a village's huts share one thatch's age: each is a kit more in view.
  **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Ground High, Mutina's map with its three Ligurian villages calmed, the app's loop stopped and 200
  frames drawn with a 1 px read back each, the second of two runs, the villages as models against their sprites on the same frames): zoom 0.5 / 1 / 2 / 4 / 6: 19.3 / 19.3 / 20.2 / 20.6 / 21.1 ms against
  17.5 / 17.7 / 17.4 / 17.7 / 18.1 (22 / 8 / 8 / 7 / 6 pieces in view, 48 / 16 / 16 / 15 / 15 villagers and beasts, 32k / 19k / 85k / 144k / 135k model triangles, 77 to 155 more draw calls with the
  sun's shadow pass); the GPU timer 13.4 to 14.4 ms against 14.0 to 19.0 (the models no dearer to the GPU than the sprites: the cost is the CPU's, a draw call a part); a first cut, each hut with its own
  thatch's age, its hearth at every level and four coats in each flock, drew 17 to 30 more calls.
* **The monuments' building sites** (`models/worksite.js`, shared by every monument): a stage's variant declares its site in its own metres and `siteParts(site, lod)` turns it into geometry, one entry a
  material `{ g, material, name, cast }` (names start `site-`), fresh copies of a cache kept by the site's content and level (`siteKey`: the crew is no part of it), so a stage's kit merges and frees
  them (`addSite(parts, site, lod, when)` adds them to a `TaggedParts`).
  The site: `scaffolds [{ x, z, w, d, h, ry, fallen, y }]` (a ring of standards w x d, ledgers and boards every `LIFT` 1.5 m, putlogs in to the wall, braces, a ladder on its +z face, lashings at the
  full level; `fallen` strewn by raiders; `y` the floor it stands on), `cranes [{ x, z, ry, h, kind, work, load, apart, y, stay }]` (`treadwheel`: the Haterii relief's crane, a two-legged jib leaning
  its reach, `craneReach(h)`, ahead of a wheel of radius `TREAD.R` with its drum; `shear`: Vitruvius's shear legs and windlass, `stay` the stake's distance behind),
  `centering [{ x, z, ry, span, rise, depth, y }]` (an arch's ribs, tie, king post, lagging and props on wedges) or `{ x, z, ry, dome: r, y, lag, half }` (a dome's ribs to the oculus ring, rings, the
  tower, the lagging up `lag` of its height; `half` an apse's), `piles [{ x, z, ry, good, n }]` (marble, timber, clay, iron, stone; wine and oil as amphorae, furniture, pottery and linen as crates and
  bales, food as sacks; n loads, at most `PILE_MAX` 9), `mortar [{ x, z, ry, y }]`, `rubble [{ x, z, ry, w, d, y }]`, `crew [actor]`.
  What moves is `more` kits under `MODEL_PARTS.site` (`site:wheel`, `site:load:<kind>`, `site:falls`, `site:pile:<good>:<n>`): `siteMotion(site, clock)` refills in place (kept per site object) the
  matrices of every treadwheel at `work` (or kept `apart`, still): the wheel turning at its treaders' pace (`TREAD.pace` over `TREAD.floor`), the load rising on its falls from the ground to under the
  jib (`liftCycle(h)`), shrunk away at the top and taken up again at the ground, so a stage's kit is the same with the crew there or not; `pileMore(piles)` gives the piles as instanced kits, a list
  cached by content, so goods arriving change a key, not the stage's kit.
  `siteActors(site)` is the crew plus the men every working crane needs (`craneCrew`: a treader in the wheel playing `tread`, appended to the clips, his feet on its floor and his hands on its spokes;
  the tag line's man; the shear legs' winder at the crank); `crewMason`, `crewCarrier`, `crewMixer`, `crewForeman` make the usual hands.
  `siteView(b, game)` reads a monument's look from the sim, read only: its stage, its `step` (quarters of the stage's work done, `RISE_STEPS` 4), its goods on site (`stock`: delivered less what the work
  has used, in cart loads), `crew` (a camp's crew in state `site` there, read once a tick, and not halted), `halted`, `struck` (raiders set it back in the raid now on: `sim/monuments.js raidKey`), and
  finished `sacked` and `open` (`closedReason`), with a signature `sig`.
* **The work camp and the Hall of Justice in the game** (`models/monumentModels.js`; the models `models/castraOperarum.js` and `models/basilica.js`): the camp `shut` unstaffed, `out` while its crew is
  away (`b.camp.crew.state` out, site or back), else `open`; its look `work_camp:<supply>` (`ok`, `hungry`, `dry`, `both`, from `b.camp.fed` and `water` while staffed: the larder's sacks, the cooking
  fire, the water in the jars); its parked ox wagons a `more` kit (`work_camp:wagon`, rural.js's cart), three less its walkers of type `cart`; the braziers on its gate posts and the kitchen fire its
  lamps.
  The basilica: building, `basilica:p<quarters>` (0 to 15: `progOf(view)` is the stage plus its quarters, and `SCHEDULE` in basilica.js says when each part rises: set-out, podium, walls, column drums,
  porch, clerestory, trusses, rafters, tiles, the tribunal's platform, its rail, its fittings), `:x` after a raid's setback, its site's static dressing (`basilicaSite(prog, struck)`) merged into the
  kit; its piles, its finished columns (`basilica:col:nave`, `basilica:col:porch`, instanced) and its cranes' wheels and loads are `more`; its crew and the cranes' men are actors while a crew is on it.
  Finished, `basilica:done` or `basilica:sacked`, `open` while it works, else `shut` (the doors, the porch's lanterns); the court's people in the porch and on the tribunal.
  Console: `monument basilica [stock|done]` lays its site with a work camp beside the city.
  Lab: the Monuments scene, Shift+W (`labMonuments.js`): the basilica at its stages, raided, halted, finished and sacked, the camp in four states, and the site's pieces and piles one by one.
  Triangles at the three levels: the finished basilica 50.0k / 8.8k / 3.3k (its columns 20 copies of 0.2k to 1.9k more), its building stages up to 21.0k / 5.6k / 2.9k (the model alone, the site's
  dressing apart), the work camp 29.9k / 11.0k / 3.7k, a treadwheel 1.4k / 0.8k / 0.4k, a scaffold 3.2k / 1.4k / 0.4k.
  **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Large map, demo 3 with `monument basilica stock`: its site half through its walls with the crew on
  it, the camp beside it, both in view, paused, the page's own frame time over 200 frames, medians of two runs each way against v0.21.1, where both were sprites): zoom 1 / 2 / 4: 9.1 to 9.9 / 8.9 to
  11.5 / 7.0 to 7.4 ms against 8.0 to 8.7 / 8.0 to 8.3 / 5.3 to 5.7, 30k / 78k / 135k more model triangles.
* **The Great Sanctuaries, the Pantheon and the Lighthouse in the game** (`models/sacredMonuments.js`; the models `models/fanum.js` (the sanctuary's massif, faces, ramps, stairs, porticoes and the
  temple while it rises), `fanumGods.js` (each god's ground), `fanumPeople.js` (its people, its crew, its site), `pantheum.js`, `pharus.js`, the rubble `sacredRuin.js`; the site's dressing the shared
  `models/worksite.js`; the look lab's Sacred monuments scene, Shift+G, `src/dev/labSacred.js`, drawn through the game's own `ModelPass`), designed from the record, not the sprites.
  **The Great Sanctuary** (5 x 5) after Praeneste (polygonal terraces, the two ramps across the lowest face), Terracina (the summit on arched substructures) and Tibur (the temple in a court of
  porticoes; the Tabularium's arches framed by half-columns): a forecourt, three terraces (1.6, 3.4 and 5.4 m) behind an arcade of dark rooms and an arcade with half-columns under an attic cut FANVM
  CERERIS (the god's genitive) in gilt, vaults along the flanks, porticoes down the summit court, and the summit temple built by the temples' own builders from a measures table of its own
  (`FANUM_TEMPLE`, hexastyle: `aedes.js buildTempleBody`, `buildTempleGod`), so its order, painted frieze, gilt dedication, pediment, acroteria, cult statue and altar are the god's (`numina.js NUMEN`).
  The god's ground on the lower terrace's wings (Ceres's grove and cista, Neptune's spring, basins and bronze dolphins with their jets, Mercury's stalls and caduceus, Mars's trophies, taken arms and
  sacred spears, Venus's myrtle-edged rose beds, dovecote and shell fountain).
  **The Pantheon** (5 x 5) after Hadrian's: sixteen granite columns (kits by shade, `pantheum:col:grey|pink`), the frieze's M AGRIPPA L F COS TERTIVM FECIT, the eagle and wreath in the pediment, the
  block with its ghost pediment, the brick drum in three zones with relieving arches, the stepped rings, the dome a sphere's cap in gilt bronze with its ribs, the oculus and its bronze rim, inside the
  coffered sphere (the real sun's shadow casts the oculus's light), the forecourt's colonnades.
  **The Lighthouse** (3 x 3, waterside: built facing +z as the fleet's, turned to its water by the matrices of `more`, `fleet.js waterSideOf`, `turnActors`; an older save's wholly on land keeps its
  sprite, `overWater`) after the Pharos and Ostia's on the coins, A Coruna's and Dover's: a quay with the keeper's lodge and the timber store (its logs a kit by how full the store is,
  `pharus:wood:<n>`), a platform of tufa ashlar over the sea, a battered square storey of limestone with courses of tile and a ramp winding round it twice, an eight-sided storey, a round lantern of
  eight columns under a bronze cupola with the god and his trident, the blaze of crossed logs before a bronze mirror.
  **Stages** (`sacredView`, the sim's fields read only, through `worksite.js siteView`): the stage under way and its work in quarters make a timeline `t` = stage + (quarter + 0.5) / 4 (`stepOf`,
  `timelineOf`); each model's builder takes `t` and builds what is done by then, the part under way rising course by course (`FANUM_TIMES`, `PANTHEUM_TIMES`, `PHARUS_TIMES`: each part's start and end);
  a kit a step (`fanum_mars:1.2`), the columns standing as `more` matrices (as many as stand), the temple's god kit from the dedication's stage.
  The site's dressing is a kit of its own by step, goods on site and crew (`<word>:site:<step>:<piles>:<crew>`), the shared site's parts made level by level and lifted (`siteKit`: a scaffold against a
  high face stands on its terrace, `y`); a crew on site (a work camp's crew there, not halted) turns the treadwheels (`worksite.js siteMotion`, refilled in place each frame, lifted and turned with the
  building) and brings the stage's builders and the cranes' men (`siteActors`); halted or without a crew, nobody and the wheels still.
  Struck by the raid now on (a site) or sacked (finished): rubble, fallen drums and burnt beams (`<word>:ruin`), some columns left out, the fires out.
  Finished: `open` while staffed (the Lighthouse while fuelled too), the temple's fire, smoke, lamps and people; a sanctuary in its god's festival month `out` (the feast); the Lighthouse's blaze and the
  altars' thick smoke at near twice its size over the tower by day, its fire a lamp at night, dark (cold ash, no smoke) without timber or keepers.
  A build ghost shows each finished.
  Triangles at detail 0 / 1 / 2, finished with every kit of its `more`: the sanctuaries 72k to 103k / 23k to 28k / 7k to 9k, the Pantheon 92k / 18k / 5.5k, the Lighthouse 31k / 16k / 2.9k; a site's
  stage less.
  The people's prop `logs` (a keeper's firewood on the shoulder) is appended to `people/props.js`.
* **The homes** (`render3d/models/houses.js`, with `houseKit.js`, `housesTents.js`, `housesSmall.js`, `housesStone.js`, `housesTall.js`, `housesVillas.js`, `housesGrand.js`, `housesPalatia.js`; Shift+K
  in the lab, the Houses scene of `src/dev/labHouses.js`: every level in each of its four looks lived in, the first look of each empty, labelled, and a joined block of four): all twenty housing levels
  from the tent to the Imperial Palatium are 3D models, designed from the record (Vindolanda and Trajan's Column for the tents, Vitruvius's first houses, Pompeii, Herculaneum, Ostia, Cosa), not the
  sprites; a home whose footprint does not fit its level's model (a villa that has not grown) keeps its sprite (`fits`).
  The **Tent** (level 1, `housesTents.js`) is a ridge tent along z of undyed wool or hide (`ridgeTent`: two sloped sheets that sag between their poles, patches laid over them, a gable at the back, a
  flap at the front), crossed poles at both ends carrying a ridge pole, guy ropes to pegs, a ring of fieldstones with a pot on a tripod (`fire`), and a basket, bedroll, sack, log pile or jar; its flap
  is two tied-back halves while `open` and one cloth across the front while `shut` (`clothOpen`, `clothShut`), and coals glow only while `open` (`emberOpen`).
  The **Family Tent** (2) is two bays of the same on three poles, a hide awning on a batten and two poles in front of the flap, a rush mat, a water jar, a second fire and, in one look, a washing line.
  The **Lean-to** (3) is a ridge beam on two forked posts with a shallow front slope to a low wattle wall and a short steep back slope, in reed (`pentRoof`) or sods, a wattle end, a bank-and-stone end,
  a hide curtain in a low doorway (drawn aside while `open`), a footing, a woodpile, a hearth, and in one look a wattle pen with a pig (`livestock.js buildPig`, one coat, rooting).
  The **Hut** (level 4, 1 x 1) is a rubble or mud-brick room on a stone footing under thatch (gabled, hipped, or in crude tiles as a lean-to or across the street), a plank door, a clay smoke pot on the
  ridge, a bench, jars, a woodpile or a hurdle of withies by the door.
  The **Cottage** (5) is plastered over a red dado, a shuttered window beside the door, a tiled roof, in a small walled yard with a fig, a trellis, an arbor over the path or a well-head (puteal) with
  its windlass frame.
  The **Townhouse** (7) is a narrow two-storey house: a taberna open across its width (stone jambs and lintel, a masonry counter with its wares, amphorae, fruit, bolts of cloth or loaves, the boards
  that shut it), a stair door, rooms above with a timber balcony (maenianum) or windows with shutters and window boxes, a hanging sign, an awning, a line of laundry or a brick chimney.
  The **Apartment House** (10) is three plastered storeys (red, cream, ochre or pink washes), two of the four looks over a ground floor of bare tufa rubble (`TUFA`), with a stucco string course, a shop
  and a stair door, a balcony on timber beam ends, shutters, a low tiled roof.
  The **Tenement** (11, 2 x 2, 8 m) is an insula of four plastered storeys round a small light court (inner walls with their own windows, a well-head, washing across it), three shops and a stair door
  along the street, balconies on brick corbels, and a tiled roof that slopes up from the eaves to the court's rim as a hipped roof with a light well (four trapezoid slopes, its own kit
  `house:tenroof:0`, the same for all four looks, added in `more`).
  **Heights** (to the eaves, under a small temple's 7.3 m apex so every temple roof stands above every home; the homes are broad, their roofs low): tent 2.0 m at the ridge, family tent 2.0 (awning 1.8),
  lean-to 2.2 at the beam, hut 2.2 m, cottage 3.0, townhouse 4.5, apartment house 6.0, tenement 6.8 (rim 7.1).
  **Colour**: most homes are plastered (lime white, cream, pale ochre, soft red, salmon); brick fronts are the minority (one apartment house look in four, the townhouse's shop level in one, two tenement
  looks in four), in pale desaturated tones, with one thin stucco string course, not a band a storey.
  **Variants**: four looks a level, picked by `variantOf(id, level, cell)`, a hash of the building's id (`hash01`, no random: the same after a reload), covering the wash of the plaster or the colour of
  the brick, the roof's form, shutters, awnings, balcony and what stands in the yard or the shop; the building's own turn (to its access road, set at placement) and the view's turn do the rest.
  A 2 x 2 block of four single-tile homes joined by the sim is a `house:plot` kit (a kerb) with its four homes in `more`, each cell its own look.
  **States**: `open` when `house.pop > 0` (shutters swung back, doors open, the shop's boards stacked, lamps and people), `shut` when empty (every shutter closed, the shop boarded, nobody); the build
  ghost of the house tool, which places a vacant lot, shows `house:lot` (pegs and a cord on trodden earth).
  **People** (`peopleOf`, packed once a look and a mask into casts): a woman stirring the pot or spinning wool by the tents' fires, a man sitting on a log, a child; a woman at the door sweeping or
  spinning, a shopkeeper counting at his counter, a customer talking, a woman on the balcony; each home shows about half of its few people, a different few by its id, and only where the people's own
  level is 0 or 1 (a tile 150 device px wide or more: `ctx.people.lod`), so hundreds of homes at the far zoom add none.
  **Lamps**: a lived-in home may light a window or two by hash (`lampsOf`: one in five of a tenement's windows, two in five of a home's, the shop's lamp, a hut's door, a tent's fire, a lean-to's
  doorway), on the front, inside the footprint.
  **Cost** (the hard rule): a kit's parts share five materials (`houseKit.js Bag.add`: stone, window dark, paint, flags and earth with the plaster; pots with the tiles; woodwork casts no shadow and
  close up is in the state's own part), and from the middle level of detail out the woodwork, the paint and the yard are plaster too, the openings are painted on solid walls and the shop's boards and
  the closed shutters are left to the close level, and far out the brick is plaster as well: a kit is two to five draws, so a street is a few instanced draws a look (600 homes draw no more meshes than
  120: `tests/houses3d.test.mjs`).
  Triangles of the drawn state, per level (tent, family tent, lean-to, hut, cottage, townhouse, apartment house, tenement), over the four looks: close 1,200 to 1,700, 2,000 to 2,300, 1,700 to 2,700, 800
  to 1,400, 1,500 to 2,700, 2,000 to 3,300, 3,000 to 4,300, 11,800 to 12,400; middle 340 to 590, 660 to 740, 760 to 1,200, 360 to 620, 670 to 900, 770 to 1,000, 1,100 to 1,400, 3,400 to 3,600; far 60 to
  280, 210, 170 to 280, The **Stone Cottage** (6, `housesStone.js`, 1 x 1; heights: eaves 3.1 m, ridge 3.85) is a one-storey house of tufa (two looks bare rubble or ashlar, three plastered over a bare
  stone footing), a tiled gable (along or across the street, antefixes come with `roofSlope`), a dark vent in the gable for the loft, one shuttered window with a bench under it, a studded door (the nail
  heads show shut) and in one look a vine on a trellis over the door; people: a woman sweeping and a man on the bench.
  The **Merchant House** (8) is the townhouse's plan with a wider shop (`MERCHANT`): the boards stacked in the jamb in `open` (lod 0 only) and across the mouth in `shut` (`boards` of `housesTall.js`),
  the counter and wares, baskets, a hanging sign, a red dado between the openings, then a timber balcony (two looks) or a pergola of posts, rafters and vine over the shop (two looks), a tiled roof with
  a clay smoke vent on the ridge; eaves 4.2 m, ridge 4.95.
  The **Domus** (9) is the House of the Surgeon's plan at 4 m: a blank front 3.85 m to the eaves (ashlar in two looks, plastered over a red dado in two), a narrow door with stone jambs, two small shops
  with boards (two looks) or two high slit windows (two looks), an atrium roof of four slopes falling inward from the eaves to the compluvium (`atriumRoof`: timbers round the opening, a stone basin and
  its water on the floor below), and a small tiled gable over the door with a terracotta plaque at the apex (ridge 5.0 m, the tallest single-tile home).
  There is no day and night state in the kit: the shops show boards only when the house is empt.
  **Peristyle Villa** (15; ridge 7.1 m) has a street front 4.9 m high with a porter's door (stone jambs, studded leaf) and two shops, the atrium block with `atriumRoof` (the Domus's, exported from
  `housesStone.js`), a tablinum hall behind it (5.4 m walls, a gable along z with a terracotta plaque at the apex, two Tuscan columns in its opening), two low side rooms, and a peristyle of 12 stuccoed
  Tuscan columns with an architrave and lean-to tiled roofs (`shed`, `peristyle`) round a court with a basin, frescoed garden walls and, by look, figs, cypresses, a vine arbor or laurels in pots;
  painted terracotta plaques along every eave.
  The **Marble Villa** (16) is the same plan with marble where it shows: a marble doorframe and threshold, dado panels of marble between the openings, marble columns, a marble rim round the impluvium, a
  marble basin with a jet and a statue on a pedestal.
  Marble is a part of its own in `GrandBag` (the kit's `Bag` has none): the same `material('marble', ...)` options as every other model (one key, one look), plaster from the far level of detail.
  The **Mansion** (17; tower ridge 8.2 m) grows to the lot's edge: four shops and the door under a second storey with a timber balcony, a two-storey back range with a loggia of marble columns over the
  peristyle's front row, a second garden behind with a long marble pool and cypresses, and a tower-like dining room at one back corner (the side by look) under a pyramid roof.
  The **Palatium** (18; ridge 9.0 m) has a porch of four Ionic columns (cushion capital, two volutes; no Corinthian) with an entablature, a frieze of plaques and a pediment, a double-height atrium nave
  (7.2 m walls with clerestory windows, ridge along z) between two lower bays with lean-to roofs, a great peristyle with a long marble basin and a fountain, four statues on bases, a garden pavilion
  (podium, four columns, hipped roof) at the back, and statues and cypresses in the forecourt: the roofs step from the nave's 9 m down through the porch, the bays and the garden's 4 m.
  People (`grandPeople`): a porter at the door (on the porch for the Palatium), the lady and the master talking, a child, a servant sweeping; up to five, about half out by id.
  Lamps: the door, the shops and an upper window on the front.
  Triangles per look (the four looks of each), close 17,800 to 23,400 (the roofs' tiles are 12,000 of it), middle 5,200 to 7,700, far 760 to 1,500; build 20 to 230 ms close up the first time.
  Measures in `GRAND`.
  140 to 190, 260 to 300, 170 to 190, 200 to 220, 450.
  Measured on a Large demo city of 140 homes (console `demo 3` six times, then `homes`) at pixel ratio 2 on an RTX 5060 Ti with vsync off, 43 to 56 homes in view, models against the same homes as
  sprites, median of five alternating runs: +0.7 ms at 1x, +1.7 ms at 2x, +2.1 ms at 4x (about 100 to 160 more draws; a draw costs about 15 microseconds of the CPU).
  The console's `homes` sets a demo city's homes to these levels (and grows some Apartment Houses into Tenements where there is room) so they can be seen together.
  A look is built in 1 to 15 ms; the tenement, once 30 to 50 ms close up, is now its walls (the upper storey built once and copied up the height, boxes written straight into arrays: `houseKit.js box`)
  at about 8 to 10 ms and its roof, a kit of its own, about 6 ms, built apart and shared by its four looks; from the middle level out it is 3 to 5 ms.
  No home shows bare brick or a chimney (`tests/houses3d.test.mjs` holds it): the games are set in the Republic, when Rome's tall houses were rubble, tufa and timber framing under plaster; Ostia's bare
  brick-faced insulae are three centuries later and read as a modern block.
* **The Insula, the Villa and the Garden Villa** (levels 12, 13 and 14, kinds `ins`, `tvilla` and `gvilla` (the Peristyle Villa of level 15 is `villa`, in `housesGrand.js`), all 2 x 2, 8 m;
  `render3d/models/housesVillas.js`, merged into `houses.js` as `VILLA_BUILDERS`, with `VILLA_PEOPLE` and `VILLA_LAMPS`; `houseKind` returns them for size 2 only, as for the tenement, never as a block
  of four; four looks each, one kit a look, no extra roof kit): the **Insula** is three storeys (9.4 to 9.6 m with its vents) of plastered rubble over a tufa footing (`rubble`, proud of the wall), the
  plaster texture's own red dado along the street, three shops with counters and a stair door, balconies on timber beam ends (looks 0, 2, 3), in look 1 an outside timber stair wrapping the +x side with
  doors to the second and third floors, washing, pots on the sills, an awning or a hanging sign, a light well open to the sky (its four walls built a storey at a time with windows and a well-head), and
  a tiled roof in several pitches (a front wing at 1.2 to 1.4 m of rise, a shallower back wing, two hipped side wings) with terracotta smoke vents.
  The **Villa** (6.4 m with its plaques) has a blank plastered street front (a studded door between stucco pilasters, a barred porter's window, three small high windows), two storeys round a peristyle
  (ten Tuscan columns of stuccoed tufa, a lean-to roof over the walk, a cistern head), a roof that falls from the eaves to the compluvium's rim (so the open square shows its inner walls and windows from
  the camera), terracotta plaques along the eaves on look 3, and a kitchen garden behind (low walls with tile coping, beds, a bean frame, a water jar, a fig from `houseKit.fig`).
  The **Garden Villa** (6.4 m) is the house along the back (looks 0, 2) or the left (1, 3: the whole kit is turned a quarter, the gate with it) with a two-storey front over a loggia of eight columns, a
  hipped tiled roof, and its garden before it: a low wall with tile coping and a gate (open when lived in), a fountain basin on the crossing of two gravel paths, two box-edged parterres
  (`learning.js hedge`, a laurel in one, a sundial in the other), a herm (`learning.js herm`), cypresses (`learning.js cypress`), and a vine pergola on posts in looks 0 and 3.
  **The plaster texture repeats every 4 m up a wall and paints its red dado in the first 1.3 m of each repeat** (`surfaces.js plaster`): a plain tall wall shows a red stripe at every 4 m, so these three
  build each storey as its own wall and slide its texture coordinates up (`plainFrom`) so that every storey above the ground floor starts in the plain wash; the older tenement and apartment house still
  show the stripe.
  States as the tenement's (shutters, doors, the gate, the shops' boards); people (an Insula's two shopkeepers, a woman talking in the street and one at a balcony or the stair door; a Villa's porter, a
  matron in the court and a servant sweeping the garden; a Garden Villa's gardener, a matron by the fountain and a woman in the loggia) and lamps as the others.
  Triangles per look, close, middle, far: insula about 15,700 to 16,800, 3,500 to 4,000, 480 to 510; villa 9,900 to 10,300, 2,800 to 2,900, 620; garden villa 10,000 to 10,700, 3,100 to 3,500, 550 to 600
  (the far limit for these three is 700, a little over the tenement's walls, whose roof is a kit of its own); a look builds in 15 to 45 ms.
* The **Grand Palatium** (19; ridge 9.3 m) has a 5 m street front of three shops, two doors and five upper windows (the great door's sill carries HAVE in strokes of dark tesserae, lod 0 only), a Tuscan
  and a tetrastyle atrium side by side, the second peristyle with six columns a side, a long pool, figs or cypresses by look, and a back range of 8 m walls with an upper loggia of marble columns.
  The **Imperial Palatium** (20; belvedere roof 10.9 m) swaps the shops for a street porch (four Ionic columns on a marble platform, an entablature with plaques, a pediment with an acroterion group, two
  bronze lampstands) and a forecourt (round marble fountain, four statues on bases, low walls with marble caps), puts a belvedere tower (6.6 m walls, a loggia of Ionic columns, a hipped roof with a
  bronze finial) on the block's corner (the side by look), and gives both peristyles marble Ionic columns and long basins, a summer pavilion (podium, two columns, a gabled roof, three couches round a
  table) in the back row of the great garden and a marble-framed garden gate in its side wall.
  People (`palatiaPeople`): a porter, a client waiting, the lady and the master talking, a child, a servant sweeping; six, about half out by id.
  Lamps: the doors and windows of the front.
  Triangles per look: close 39,000 to 44,000, middle 11,800 to 13,700, far 1,860 to 2,400.
  Measures in `PALATIA`.
* **Levels of detail** (`lodFor`): the camera is orthographic, so one level a frame from the size of a tile on the screen: 160 device px or more the full model, 72 or more the middle one, else the far
  one (2x pixel ratio: zoom 1.5 and 2 full, 0.5 to 1 middle; 1x: 1.5 and 2 middle, 0.5 and 0.75 far; WebGL's 3x, 4x and 6x the full model, except at Ground Low, which goes by half the scale: there 3x
  and 4x at a pixel ratio of 1 take the middle level).
  The full model is the look lab's, made to be seen at its Zoom x2 (the game's 4x) and checked at 6x on the GPU: round parts have the segments for it (the puteal 216, the rolled awnings 20 a stripe, a
  stripe a cylinder so its edge stays sharp: one cylinder tinted by its vertices smeared each stripe into the next), the weeds of an idle farm are lumpy clumps shaded smooth at the full and middle
  levels (twenty flat faces read as cut gems), and the look's textures hold 200 to 640 px a metre where 6x shows about 136 (bricks, tiles and stone stay sharp).
* **The fountain's look follows its neighbourhood** (`fountainTier.js`, render-only: the sim never sees it): from the desirability at its own tile (which its own value does not reach: what its
  neighbours give), in four bands after the homes that live there: below 8 the lava lacus (tents to cottages), 8 to 19 the limestone one (townhouses, merchants' houses), 20 to 36 the marble basin (the
  domus to the insula), 37 and up the nymphaeum (villas and palaces).
  Kept per building, it changes only once the desirability is 3 past a band's edge, so a quarter wavering at an edge keeps its fountain.
  Its state from the sim as its sprite shows it: running (`hasWater` and staffed), full and still (water, no hands), dry; in a hard frost (snow level 2 or 3) a running one grows icicles, a dry one's
  puddle and the well's water freeze.
  Snow lies on the stone and rain wets it from the weather (the look's `uLookSnow`, `uLookWet`; `uLookMetres` 4 so its noise is as fine as in the lab's metres), the water runs with the game's clock.
  The models' programs are compiled on their own slot in the rig's light (`compileAsync(slot, camera, scene)`: three compiles hidden objects too, so hiding the ground would not keep its shader out).
  With the ground Off (the sprites' ground) the stains on the stone are hidden under the ground's tile sprites, which draw after the models.
* **Ready** (`hasModel`): a model draws only once its materials' textures are painted (on this GPU, a quarter size on a software GL) and its programs compiled, in the background (`compileAsync`, under
  the very light and output it draws with, on a mid-detail kit of every look); until then, and after a lost context until all is painted and compiled again, the building's sprite is drawn.
  The light changing (the shadow map on or off with the ground's quality) compiles again.
  It never waits silently (`ModelPass.status()`, `watch()`; the console's `models` and the performance readout show it): a compile that throws is said on the console and tried again twice before the
  models give way to the sprites for good (`failed`); after the compile every model program's link status is checked (one the GPU's compiler refused would leave a hole where the building stands, so the
  sprites instead); textures that could not be painted fail them too; still not ready after 20 s, the console hears what they wait for; a compile that never reports done is taken as done after 30 s
  (three finishes it at the first draw: a stall once, not sprites for good).
  The painter likewise fails its queue loudly when its own compile throws (it used to leave every texture waiting), and a height that cannot be read back no longer fails its texture.
  The models got ready in about a second under ANGLE's D3D11, D3D11 WARP, OpenGL, Vulkan and SwiftShader.
  Shutting the WebGL back end down frees every texture and material of the look (`resetLook`): a new renderer paints its own.
* **The build ghost**: placing a building drawn as a model (a well, a fountain, a market, a forum, a warehouse, a prefecture, an engineer's post, a granary, a Navalia, a Statio, a Portus: facing the
  water the terrain gives there, `waterRowsSide`, its slip empty and no crew at drill) shows its model (no goods, its doors open) where it would stand (`Renderer.placeGhostModels`, `ghostModel`),
  see-through and tinted green, or orange with no road in reach, its opaque parts only (two materials of the look's one see-through program), in the rig's own ghost slot drawn after the sprites, over
  everything, as the 2D ghost is; the fountain in the look of the spot's own band.
  The 2D tint under it stays.
* **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at 2x, 100 wells and 100 fountains placed round the demo city's middle, ms a frame waiting for the GPU each frame): Large map 34.9 / 34.5 /
  34.6 at zoom 2 / 1 / 0.5 (74 to 87 draw calls, 3.9M / 2.4M / 0.66M model triangles), against 35.6 / 40.1 / 38.6 with the old primitive wells and the fountains' sprites (1,056 to 3,185 draw calls);
  Uber 35.3 / 34.6 / 34.5 against 35.4 / 40.0 / 39.0.
  The floor of about 34 ms is the read-back that waits for the GPU in the measurement, not the models.
  The market, the forum and the warehouse (the Large demo city's two markets, forum and warehouse, stocked: the markets at 40% and 90% of every good, the warehouse with seven goods in 27 loads; the same
  setup, 1600 x 900 at 2x, a 1 px read-back each frame, two runs each, alternating): 20.5 / 19.0 / 18.9 ms at zoom 0.5 / 1 / 2, against 20.1 / 18.1 / 18.0 with their sprites; draw calls 114 / 136 / 159
  against 65 / 43 / 31; the GPU timer 14.0 to 16.2 ms against 13.5 to 15.7; the page's own draw 1.9 to 2.0 ms against 0.9 to 1.4.
  The first cut (a part for each step's share of a display, every good in its textured materials casting its shadow) cost 1 to 3 ms more and drew 157 to 227 calls.
  Merged with the farms and the granary (the same city, which then also has four wheat farms and a granary as models): 20.9 / 19.6 / 19.2 ms against 20.4 / 18.6 / 18.3 with the three as sprites, draw
  calls 128 / 179 / 185 against 81 / 86 / 57.
  Under SwiftShader (the CI) the models are ready about as soon as the demo city is built.

## Trees and rocks (`render3d/flora/`)

The WebGL back end draws the map's trees and rocks as 3D models, with the 3D ground on (Ground High or Low; with the ground's sprites the 2D world stays 2D, its tree and rock sprites with it).
Classic does not change.

* **Species** (`species.js`), designed from the vegetation of central and southern Italy and the western provinces as the botanists and the ancient writers (Theophrastus, Pliny's Natural History XII to
  XVI, Columella, Virgil's Georgics II) describe it, not from the sprites: the **Italian cypress** (a narrow flame, an accent among the others, never a wood of its own), the **stone pine** (a tall bare
  red-brown trunk under a flat parasol of needle tufts), the **holm oak** (a dense dark evergreen dome, grey beneath), the **downy oak** (a broad open crown of lobed leaves, russet in autumn, its dead
  leaves kept through the winter), the **sweet chestnut** (long toothed leaves, golden in autumn), the **oriental plane** (flaking pale bark, big hand-shaped leaves), the **white poplar** (a tall oval
  crown, silver beneath; not the columnar Lombardy poplar, a 17th century cultivar), the **white willow** pollarded for withies (Columella IV.30: a squat trunk, a knob, a mop of shoots, golden twigs in
  winter), the **wild olive**, the **bay laurel** and the **myrtle** of the maquis (white flowers in June and July), the **wild cherry** (white blossom in April, red in autumn), the **almond**
  (pink-white blossom on bare wood in February and March) and the **date palm** of the Desert Frontier's oases.
  Each has a size (a little under nature's, `FLORA_SCALE` 0.8: a tile is 4 m), a crown's envelope, a trunk, its limbs and twigs, its spray texture, its bark and its colours by look; the look by month
  (`lookOf`): leaf, spring (young leaves, lighter and fewer), blossom, autumn, bare, the downy oak's dead leaves, the myrtle's flowers.
* **Where** (`layout.js`, pure, tested in node): a tile's plants from its own byte of the variant layer, its place and its distance to water, never a neighbour's terrain, so clearing a tile never
  changes the trees round it.
  The habitat by the distance to water (`wet` 2 tiles or less: poplar, willow, plane; `fresh` to 6; `dry` beyond: pine, holm oak, wild olive), each climate's weights (`CLIMATES`: Tyrrhenian for Etruria,
  Liguria, Campania, Lucania and Bruttium; Adriatic for Picenum, Samnium and Apulia; Padane for Gallia Cisalpina, no pine or wild olive; Iberian for Hispania; Narbonese; the desert's palms) by the
  province's region (`data/sites.js`) and map type.
  Woods grow in stands: a smooth field over the map (`standField`: value noise whose lattice values are variant bytes of tiles 6 apart) picks a stand's species from the habitat's weights, about two
  trees in five are drawn from the whole mix, the accents (the cypress) only that way.
  A tile has a main tree near its middle, some a second smaller one, and on drier ground some a shrub.
  Rocks: an outcrop, boulders and scree by the tile's byte; on a volcanic province's map (Puteoli 50%, Volsinii 35%) lava boulders among them.
* **Trees** (`treeModel.js`): grown into the species' crown envelope (`ENVELOPES`: flame, parasol, dome, broad, tall dome, ovoid, mop, round, shrub), so the silhouette is the species' whatever the seed:
  the limbs head for points on the envelope round the trunk, their branches for points near those, the twigs nearer still (tapering tubes, `models/orchard.js limb`, the bark's texture tinted by the
  species).
  The crown is a heap of **lobes** (`lobesOf`), as a real one is boughs: each has a closed lumpy body in a surface of small leaves (`leaf-mass`), dark beneath and lit on top, which hides the limbs and gives the crown its weight.
  Over the lobes lie cards, each a **spray** of leaves painted on the GPU (`surfacesFlora.js`, below) and cut out by its alpha, shingled along the lobe with its tip lifting off, so the outline breaks into leaves.
  The bodies are smaller in a thin crown (spring's, the winter oak's) and absent from bare wood and blossom.
  A card is folded along its twig at the full level, drawn from both sides with its lobe's outward normal (`materials.js LOOK_KIND.FOLIAGE`), and shaded darker under its lobe and toward the crown's foot in its vertex colours, which carry the species' and the season's colour (the sprays are painted a pale neutral green: one texture for every season).
  How many cards a tree has (`LOD_MAX`) is what a wood costs: close up, 1900 a tree doubled the frame, 800 keep it within a third.
  Light through the leaves: a crown with the sun behind it glows at its rim.
  The date palm is its own: a ringed curving trunk, fronds as bent strips of the frond's texture, the dead ones hanging.
  Two shapes (seeds) a species; the tile's own scale and turn.
* **Open ground** (`layout.js shrubsOfTile`, on grass tiles with no road, building or rubble: `flora.js tileFlora` 3 and 4): on a dry patch (the ground's own SCRUB kind, `groundMap.js kindOf`) shrubs in thickets and clearings by the woods' stand field, and field stones; in pasture a bush on about one tile in thirty.
  Scenery only: the sim knows nothing of them, and a tile built on loses them.
* **Rocks** (`rockModel.js`): a crag of one leaning limestone block with others split from it along its joints, faceted where it broke, boulders split from them, scree, dark lava boulders; stones from a superellipsoid (boxy for a
  bed's blocks, rounder for lava) cut flat by a few planes where they split, worn round, uneven by noise; sunk into the ground, darker toward the foot (contact shade), moss low on the side away from the
  sun and on ledges, the `crag` texture's lichens (grey-green crusts, orange Xanthoria, black streaks).
  Snow and rain as on every model.
* **Textures** (`surfacesFlora.js`, recipes as `surfaces.js`'s, painted on the GPU): sprays of ovate (holm oak, laurel, myrtle, cherry), lobed (oak), lance (willow, olive, almond), toothed (chestnut),
  palmate (plane) and deltoid (poplar) leaves, the stone pine's paired needles in a brush, the cypress's flat sprays of scale leaves, the palm's frond, blossom; each a 2 x 2 atlas of sprays (a branched
  twig, its leaves alternating along it, each leaf with its stalk, midrib, side veins and a low dome for the normal map, later leaves over earlier ones), the coverage into the albedo's alpha
  (`alpha: true`: the painter's third mode, `paint/recipe.js`); barks (pine plates, plane mottle, smooth with lenticels; the farms' furrowed `bark`); weathered limestone (`crag`).
  Painted with the models' at the start (`FloraPass` asks for them when it is made): asked for later they would hold the models back to their sprites while they paint.
* **Wind, snow, rain** (`materials.js`): the look's sway in the vertex shader (`LOOK_KIND.WOOD` and `FOLIAGE`: the whole tree slowly by its height, the wind's way in the world whatever the tree's own
  turn, gusts rolling across the map, each spray fluttering faster); snow settles on what faces up (the tops of crowns, branches, rocks) by the weather's cover; rain darkens bark and stone.
  No CPU work a frame.
* **The engine** (`flora.js`, the game's and the lab's): chunks of 16 x 16 tiles hold their tiles' plants and rocks; at each map revision the tiles whose flora comes or goes (`tileFlora`: forest with no
  road or building, rock with no building, as the 2D renderer draws their sprites) lay out their chunk again, so a building placed over a wood or a cleared tile shows at once.
  A **base** is a species in one shape (or a rock kind in one); each has a kit (`kit.js`) for its look this month at the level in view, built the first time it is wanted (a few ms), every part an
  InstancedMesh, a base's parts sharing one buffer of instance matrices: a draw call a part whatever the number of trees.
  Each frame the caller gives the chunks in view, the level, the month, the view's turn; the buffers are filled again only when one of those changed (a still view costs nothing), the trees nearest the
  camera first (the GPU's early depth test then throws away more of what is behind).
  A new look (a month, a level of detail) is built behind the old one within a budget a frame and swapped in whole once every base has it, as the sprites' looks are.
* **Levels of detail** (`floraLod`, by a tile's width on the screen, as the models'): from 300 device px the full trees (every twig, small folded sprays; at a pixel ratio of 2 the zooms 3x to 6x), from
  180 the middle level (limbs and branches, sprays twice the size, a quarter as many, their colour texture only and no shadow taken: 1.5x and 2x), below it the **impostors** (`impostors.js`, 0.5x to
  1x): the game's camera never changes its angle, so a picture of each tree taken from it stands for the model; baked on the GPU from the middle level into an atlas of 192 px cells (its colour before
  light, cut out, and its normal in the card's axes, so the sun and the sky still light it and snow settles by it), drawn as upright cards facing the camera across the ground (as the sprites stand:
  hidden and hiding by depth as they are), their height stretched by 1 / cos 30 to cover on the screen what the model does; every far tree of every species one instanced card, one draw call.
  Baked again when a season changes a look, behind the last season's pictures (an atlas of 48 cells holds both) and swapped in whole once all are baked, so a far wood never drops to its meshes for the
  frames the bakes take; never before the sprays are painted.
  Ground Low takes each level a zoom step sooner, as the models do.
* **In the game** (`floraPass.js`, `webglBackend.js`): with the flat ground nothing of it is prepared (its textures are asked for when the 3D ground is).
  Its group sits in the models' slot (`sunRig.js`), so it is drawn with the models' opaque parts (left out of their see-through draw), casts into the sun's shadow map (High; the middle and full levels,
  fewer than 3,500 in view; the trees just off the view's top and left, the sun's side, are kept to throw their shadows into it) and is left out of the ground's own picture.
  It draws only once its textures are painted, every base on the map has a kit and its programs are compiled (`compileAsync` on its group and a hidden card of every material of every kit built, shown or
  not, again when the shadows come or go; a new level or look is swapped in only once its programs are made, so the first zoom to 6x never compiles at its draw); until then the renderer draws the
  sprites (`drawsFlora`, `Renderer.render` leaves the tree and rock sprites out while it is true).
  Depth as the models': a walker behind a crown is hidden by it pixel by pixel, a building's sprite in front is drawn over it.
  Picking is by the tile, as before.
  The console's `flora` reports what is drawn, the level and memory; `flora off` draws the sprites, to compare.
* **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, Ground High, the demo city, the camera over the map's biggest wood and panning, ms a frame with a 1 px read back,
  against v0.20.12 with the sprites): Large 0.5x / 1x / 2x / 6x 11.5 / 14.5 / 18.0 / 17.5 against 12.6 / 14.5 / 15.3 / 14.9; Uber 14.1 / 15.0 / 18.9 / 24.5 against 13.9 / 14.9 / 15.3 / 15.1 (2,850 /
  1,230 / 730 / 440 trees and rocks drawn, 20 / 20 / 81 / 81 draw calls).
  The cost is the sprays' layers on the screen, not triangles: alpha to coverage, the sprays' normal and ORM reads and their shadow taps at the middle level, anisotropic filtering and twice the cards
  made a wood at 2x 40 ms and at 6x 48 before they went.
  Triangles a tree at the full / middle level (summer): cypress 4.5k / 1.8k, stone pine 4.3k / 1.0k, holm oak 3.4k / 0.7k, downy oak 3.3k / 0.7k, chestnut 3.7k / 0.8k, plane 3.3k / 0.7k, poplar 4.3k /
  1.3k, willow 4.7k / 1.3k, wild olive 2.4k / 0.6k, laurel 2.6k / 0.6k, myrtle 1.9k / 0.7k, wild cherry 2.7k / 0.9k, almond 2.6k / 0.6k, date palm 1.5k / 0.3k; an impostor 2.
  Memory on the GPU: the sprays', barks' and limestone's textures about 40 MB with their mipmaps, the impostor atlas 18 MB, the kits' geometry 1.5 to 9 MB (the full level's built only when zoomed in).
* **The lab's Woods scene** (`src/dev/labWoods.js`, P): every species alone in both its shapes, labelled with its look this month; a wood on dry and fresh ground and its edge against a meadow; a river
  with its wooded banks; limestone and lava rocks; lone trees; drawn by the game's engine on the game's ground at the chosen month and level of detail (0, 1, 2 the impostors: L), through the moods, the
  seasons, snow and rain.
  `window.__lab.woods` has `setMonth`, `setLod`, `specimenAt`, `triangles(species, lod, look)`, `stats()`, `bytes()`; `__lab.surfaceImage(name)` shows a painted texture.

## The people (`render3d/people/`)

The WebGL back end draws the people of the buildings drawn as models moving, in instanced meshes skinned on the GPU (the look lab's People scene, `labPeople.js`, the minus key, shows every body,
garment and clip).
Every building with people in it draws them so: the temples, the oracle, the mission post, the school, the library, the academy, the forum, the senate house, the governor's house, villa and palace,
the prefecture, the engineer's post, the barber, the physician, the baths, the hospital, the forts, the barracks, the military academy, the watchtower, the Navalia, the Statio, the Portus, the
gardeners' yard and the venues (the theatre, the amphitheatre, the Great Arena, the hippodrome).
No kit merges a mannequin any more; `learning.js person` and `figure.js figureParts` are left for statues, which are carved and stand still.
Classic does not change, nor does the sim: the people are render-only.

* **The rig** (`rig.js`): 25 bones of a man 1.70 m tall at rest (arms hanging a little out, palms to the thighs), metres, facing +z, his left at +x: root (the hips), spine, chest, neck, head; each
  side's clavicle, upper arm, forearm, hand, fingers and a prop bone at the hand's grip; thigh, shin, foot, toe.
  Every bone rests unrotated, so a pose is a rotation per bone about its joint and its skinning matrix is its world matrix times a translation by minus its joint (`pose.js write`).
  A woman is the same bones; a child is drawn at 0.78, what the head's bone carries scaled up 1.14 about the neck in the shader (`aActMisc.x`).
* **Poses and clips** (`pose.js`, `clips.js`): a clip is a loop of `dur` seconds whose pose is a function of its phase built from whole waves (`sin 2 pi k t`) and keyframes read round the loop (`track`,
  eased pose to pose), so its last frame runs into its first (the tests check every seam).
  A Pose takes the root's place and turn, FK rotations (Euler YXZ in the parent's frame: a hanging limb swings forward with a negative x rotation, the spine leans forward with a positive one, y turns
  left), targets for the hands and the feet solved by a two-bone solver (`ik2`: the elbow in the plane of a pole pointing back and out, the knee ahead), and prop bones placed outright (the pipes at the
  lips, the patera over the fire, the pump's beam) for the hands to reach.
  `stand()` underlies the standing clips: the weight shifted from leg to leg and held there (the hips over the planted foot, the free knee easing, the shoulders tilting against the hips), breathing, the
  head glancing about and holding.
  The walk plants its feet for real (`footAt`: heel strike, the sole flat, heel off, toe off, the contact point moving back at `WALK_SPEED`, then an arc forward), so on a route walked at that speed
  (scaled) the feet hold the ground.
  A toga wearer plays a clip's `@toga` variant where the clip leaves the left arm free (the folds on the bent forearm).
  The clips: idle, listen, talk, walk, carry, sit, write, read, orate, teach, pray (orans), sacrifice, flute (the tibiae), pump, hammer, sweep, count, give, recite, hold, shoulder, cheer, guard; and the
  work of the buildings converted after them: row and rowRight (at a rowing frame, the oar out on his left or right: catch, drive leaning back, the blade out and feathered, recovery), beat (the
  hortator's mallet on his block on the catch), drill (Vegetius's drill at the post: the shield up, a thrust of the gladius from behind it, a punch of the boss), patrol (a sentry's walk on his round,
  spear upright, shield on the arm), shoot (the composite bow: nock, draw to the jaw, hold, loose, the hand to the quiver and back), shave (the barber's razor down a cheek, a hand on the head) and
  shaved (his client, head tipped back), stir (a pestle round a mortar), dine (reclined on the left elbow on a couch, a cup in hand, reaching to the table, drinking), windlass (a crank turned, the body
  rocking into it), prune (spring shears along a hedge), reach (a roll taken from a cupboard's shelf, its tag read, put back), lie (abed on the back, the head on a pillow, breathing, turning the head, a
  hand to the brow now and then).
  A clip that works at something exports where that thing must be in the actor's frame (`PUMP`, `ROW`, `BEAT`, `WINDLASS`, `DINE`, `SHAVE`, `MORTAR`, `SHELF`), and the model puts its pump, thole pins,
  block, axle, couch, client, mortar or shelf there (the tests check the oar's line passes its thole, the mallet lands on the block, the hands stay on the crank).
  Baked once (`bakeClips`, 90 to 115 ms) into a float texture, a row a frame at each clip's own rate (3 to 40 a second: 4,363 rows of 75 texels with the walkers' clips, 5.0 MB of GPU memory; the tests
  hold it within 8,192 rows: the targets' GPUs read 16,384 and more, and the texture is only as tall as the clips baked, so the higher limit costs nothing until clips fill it, each row 1.2 KB), its
  table (start row, frames, rate) a uniform array.
* **Pieces** (`mesher.js`, `body.js`, `garments.js`, `hair.js`, `props.js`, `pieces.js`): everything a person is made of is a piece of its own, a skinned geometry (position, normal, uv in metres;
  `aBones` and `aWeights`: four bones, normalised; `aMat`: a material slot and a baked tone) built by its key at a level of detail: `body:<m|f|c>`; `tunic:<kind>:<short|knee|long>[:broad][:stola]`,
  `toga[:velato]`, `pallium`, `palla[:veil]`, `paenula`, `lorica`, `limus`, `caligae`, `helmet`, `bulla`, `wreath`; `hair:<crop|curls|bun|bald>`, `beard:<full|short>`; `prop:<name>:<L|R>` (patera,
  tibiae, tablet, stylus, rollOpen, roll, spear, scutum, broom, purse, axe, fasces, acerra, hammer, chisel, coin, beam, sack, oar, gladius, razor, pestle, cup, bow, arrow, crank, shears).
  A prop is skinned to its hand's prop bone, but a piece may name any bone: the bow's string has its nock on the other hand's prop bone, which the shoot clip puts at the drawing fingers (or on the
  string at rest), so the string is drawn back; a prop bone placed with `scale` near 0 hides what it carries (the arrow once loosed).
  Surfaces are grids of rings (`Mesher.grid`), each quad facing away from its vertices' `c` (the tube's axis) whichever way its rows run, normals averaged over vertices at one place (seams, split
  stripes).
  The head is one surface shaped and carved (`headPoint`: brow, sockets, the nose rising from a low bridge to its tip with its wings, philtrum, lips, chin, cheekbones, the jaw narrowing), its rows and
  columns crowded where the face is; eyes (sclera, iris, the lid's shade), ears, brows in the hair's colour.
  Garments are rings round the trunk's section pushed out (`drapeLoft`), folded by sums of waves deepening away from where the cloth is held (diagonal for a wrapped toga or palla), a fold's depth
  darkening its tone; the trunk's weights above the belt, the skirt's below (`skirtWeights`: the thighs' share growing downward, the middle shared so the cloth spans a stride, the shins below the knee
  for a long one, the back held by the root).
  Stripes (clavi) are split columns, so their edges stay sharp.
  The toga's folds over the bent left forearm are made in the toga's pose and brought back to rest through the inverse of their skinning (`fromPose`).
  Triangles, a citizen (body, tunic, hair) and a senator (with his toga): 5,660 / 1,377 / 343 and 7,282 / 1,809 / 451 at the three levels.
* **The material** (`material.js`): one MeshStandardMaterial on the wool's texture (`surfaces.js wool`), through the look's patch (`patchLook`: snow by the posed world normal on heads and shoulders,
  rain's wet, the clip under the ground), then the people's (`patchPeopleShader`; each line it swaps is checked, so a newer three or a changed patch throws, and the tests catch it): the skinning matrix
  at the top of `main()` (four bones in the two frames either side of the instance's time, blended; on a route two clips cross-faded at each change), applied to the rest position (a child's head scaled
  first) at `begin_vertex` and to the normal at `beginnormal_vertex`, then the route's turn and advance.
  A vertex's slot (`mesher.js SLOTS`) picks its colour (one of its instance's eight, packed 24-bit sRGB in `aActCol0` and `aActCol1`: tunic, mantle, skin, hair, trim, leather, accent, metal; or a fixed
  one: the eyes, wood, papyrus, gold, bronze, iron), with a tint (the lips', the nails'), its roughness and metalness, the woven texture's share (none on skin), its snow and its wet.
  One program for everyone; the shadow casters' (`peopleDepthMaterial`: depth for the sun, distance for a lamp) skinned alike, each mesh's `customDepthMaterial` and `customDistanceMaterial`.
  The time is the look's clock (`uLookTime`: with reduced motion everyone holds still).
* **Instancing** (`batch.js`): a piece at a level is one InstancedMesh across everyone who wears it, its instance attributes `aActClip` (clip, phase, speed, the route's pause clips), `aActRoute`
  (length, speed, pauses), the colours, `aActMisc` (head scale, the route's ends' facings).
  Each frame the model pass hands the batch the cast of every building it draws with the building's matrix; a signature of the set (each cast's id, the matrix, the seed) is kept, and the buffers are
  written only when it changes (a building into view or out, a state, the level, the view's turn): a still or panning view writes nothing.
  Each building gives its people a phase and a speed of their own from its place (`seedOf`), so two temples' priests never move in step.
  A piece is built the first time it is wanted within the model pass's 8 ms a frame (one build a frame may overrun: a full-detail body takes 10 to 20 ms; the same piece at another level stands in
  meanwhile, and a person with a piece neither built nor buildable waits whole for a later frame, never drawn half dressed) and freed after 900 frames unseen; the pieces are found by a number packed
  with the actor, not by a string.
  Their levels follow the size of a tile on the screen, their own (`peopleLodFor`: 300 device px and more the full body, 150 the middle): at a pixel ratio of 2, zoom 1 and under the far level (casting
  no shadow), 1.5 and 2 the middle, 3 and closer the full.
  A building not drawn draws nobody; the build ghost draws nobody.
  Warmed with the models (`warmPeople`: a hidden instanced proxy of the material in the slot; the depth caster's compiled apart under a render target, as the shadow pass draws it).
  A route's state has a twin on the CPU (`actors.js routePose`) the tests read: the turns take the short way, nothing jumps, the walk's clock runs on through the turns (and fades in across the loop's
  wrap); the walk plays at the route's speed over the clip's own stride (a laden man's is shorter).
* **The actors' API** (`actors.js`): a model's variant may return `actors`, a cast packed once (`cast(list)`, kept by state as `more` lists are): each actor
  `{ at, ry, body, scale, dress, hair, beard, props, clip, phase, speed, route, colours, seed, old, sync }` in the model's metres (the file's header says what each is).
  A route walks `length` metres ahead of the actor's facing and back at `speed`, pausing at each end in that end's clip, turned to face that end's way (`faceEnd`, `faceStart`, in the model's frame): the
  temple's priest walks from the foot of the steps, where he prays toward the god, to the altar, turns to it and pours.
  Colours come from the palette of Roman dyes (`DYES`: undyed wool in its sheep's shades, bleached white, madder, weld, saffron, woad, a green of woad over weld, walnut, ochre, the murex's purple) by
  the actor's seed when not given (`hash01`: no randomness, the same after a reload); a toga's border is its accent (its own white, a magistrate's purple), a tunic's clavi its trim (none unless given).
  Actors marked `sync` keep time together: the batch gives them the building's phase and speed alike (their own `phase` on top, 0 unless given), so a crew rows to its hortator's beat; every other actor
  gets a phase and a speed of its own.
* **Converting a building**: write its people as a function of its state returning actor specs in its own metres (`templeActors`, `schoolActors`, `forumActors`, `curiaActors`, `prefectureActors`,
  `tholusActors`, `sacellumActors`, and the rest below), drop its merged people from its kit, return `actors: cast(...)` from its variant (cached by state); a seated actor stands its feet `SEAT_H` under
  the seat's top; a prop a clip moves (the pump's beam) leaves the kit's copy tagged for the states in which nobody works it.
  The tests (`tests/people3d.test.mjs`) check every converted type keeps its people (their feet and a reach round them) on its footprint at every view turn; what they hold may reach a little past (an
  archer's nocked arrow up to 0.4 m out over his parapet, aimed out from the tower or the fort).
  **Adding a clip**: an entry in `CLIPS` (`dur`, `fps`, `pose(P, t, m)`, `toga` if a toga wearer plays it) of whole-cycle waves and `track` keys only (the seam test fails otherwise), feet given targets
  (`stand`, `sit`, `walkLegs`), hands by `P.hand` in the actor's or the chest's frame, props by `P.prop` or `propAlong`.
* **The buildings' people** (each model's `*Actors(state)`, cached by state by its registry; nobody when unstaffed unless said):
  * *Learning* (`education.js`): the library (`libraryActors`) two readers on the bench, rolls open, the scribe copying on his stool, the librarian walking the hall along the cupboards and taking a roll
    down at each end (reach at `SHELF`), a slave by the capsa; the academy (`academiaActors`) the master teaching in the exedra, three pupils on its bench, a young man in the toga declaiming from the
    platform to two listeners, a reader, two philosophers walking the covered walk in step (`sync`).
  * *Health* (`health.js`): the barber (`tonstrinaActors`) shaving his client under the linen cloth (shave and shaved: the client's head at the clip's `SHAVE.head`, `CLIENT_HEAD`), one waiting, one
    talking; the physician (`medicusActors`) talking to a patient on the couch's edge, his assistant grinding at the mortar (stir, the table set so its mouth is at `MORTAR`; the kit's pestle shows only
    shut), a mother and her boy waiting; the baths (`balneumActors(state, ice)`, only `flowing`) bathers in the pool (none in a frozen one), on its rim, talking and resting on the palaestra, at the
    labrum, the capsarius on the portico, one walking to the warm room door, the stoker raking the furnace; the hospital (`valetudinariumActors`) the sick lying in the wards (lie), a convalescent on the
    couch with the physician, a soldier and an orderly walking in in step, an orderly with a dish along the corridor, the surgeon at the operating table.
  * *Government* (`government.js`, the senate as before): the governor's house (`praetoriumActors`) the governor in the praetexta talking with a friend in the garden, servants sweeping and carrying, the
    lady reading with her maid, clients on the street benches, a guard at the door; the villa (`praetoriumMaiusActors`) the governor and two guests reclined on the triclinium's couches round its table
    (dine: the couches at `DINE.top`), a slave and a piper, the lady and her daughter walking the pool in step, a gardener pruning a lemon tree; the palace (`regiaActors`) the governor speaking from the
    hall's steps with a tribune and a secretary, petitioners, lictors with the fasces, gate guards, servants; `out` (trouble near) the household indoors and soldiers at the door (three, four with one on
    his round, nine at the palace).
  * *Services* (`services.js`): the engineer's post (`engineerActors`) the winder at the shear legs' windlass (its roller at `WINDLASS`, the kit's crank only shut), the surveyor sighting along the groma's
    plumb lines, a mason dressing a block, a carpenter mortising a beam.
  * *Military* (`militaryModels.js`, `wallModels.js`; `castra.js soldier`, `wallSentry`, `atPost`/`DRILL_AT`): the legion fort (`legionActors`) sentries pacing the walks over the gate and the rampart
    (patrol, guard at the ends), two guards at the standards; the archer fort (`archerActors`) an archer shooting over the breastwork, sentries, an archer at the butts; the cavalry fort
    (`cavalryActors(state, horses)`) sentries, a trooper carrying fodder along the stalls and one by each few stalled horses (`troopersFor`: the count follows the horses in the stalls, which follow the
    garrison; a cast kept by state and count); nobody on watch while the men are out; the barracks (`barracksActors`) the clerk writing on his stool, while one trains the recruit striking at the post
    (drill, `atPost`: the sword's point lands on the post) beside his instructor; the military academy (`academyActors` in `campus.js`) the master seated on his tribunal, while men drill five at the
    posts, two archers at the butts, a trooper at the ring horse's head and a comrade; the watchtower (`turrisActors`) archers shooting over the gallery's rail and a sentry pacing it.
  * *Fleet* (`fleet.js turnActors`: each building's actors turned to its water side, a cast kept by side): the Navalia (`navaliaActors`) the winder at the slip's windlass, a clerk, a carrier on the
    staging, shipwrights hammering at a hull on the slip; the Statio (`statioActors`) a marine on guard at the door, one marching the quay, a sailor carrying on the mole; the Portus
    (`portusActors(state, drill)`) the drill master on the quay, and while a crew trains twelve rowers pulling to the hortator's beat (row, rowRight and beat, all `sync`), marines sparring on the hulk and
    one on the dropped corvus.
  * *Gardens* (`decor.js`): the gardeners' yard (`yardActors`) a gardener clipping a box hedge in its trough (prune, the hedge set so the blades meet its face), another carrying compost up the path.
  * *Shows* (`training.js`): the troupe (`grexActors`) three players on the stage in their masks (`sprop:tragic`, `sprop:comic`: worn on the head's bone), a hero declaiming in his saffron syrma, a heroine
    (a man in a woman's mask and robe, as every part was played) and a comic slave capering, the manager teaching from his stool with the script, the piper with his tibiae, a slave carrying a costume to
    the cart; while the players are out the manager reads and a slave sweeps the stage.
    The gladiator school (`ludusActors`) in the units' gear (`gear`: murmillo, thraex, galerus, manica, greaves, loin) with practice arms (`sprop:rudis`, `uprop:parmula`, `uprop:net`, `uprop:trident`): a
    murmillo and a thraex trading blows half a loop apart (`sync`), a retiarius thrusting at a secutor on guard, two recruits striking the posts (`atPost`), one resting, the trainer calling the strokes
    with his rod (`sprop:virga`), the lanista at his tablets.
    The menagerie (`vivariumActors`): the lion pacing his cage along its bars (a beast's route) and roaring at its end, the lioness at rest (`quad:lion:maneless`), the leopard pacing (gone while `out`),
    the bear ambling and rising on his hind feet; staffed, a keeper carrying a haunch (`sprop:meat`) to the lion's bars and pushing it through, one with a hay fork, the bear keeper with his staff;
    unstaffed the cats lie and the bear stands.
    The stable (`factioActors`): a horse at each manger always; staffed a team yoked to its car going round the meta at a trot, the driver in his faction's tunic (`orbit`: the car and driver on their
    circle, each horse on its own at its own speed, all at the car's angle, so the team turns as one and every foot holds the ground), another team standing in its yoke with grooms at the horses' heads
    and its driver by with his whip (gone while `out`), a groom carrying a sack along the stalls, one sweeping.
  * *Venues* (`venueActors.js`, by state, acts and section): actors in worn masks on the theatre's stage with a piper, the decurions in their chairs and the editor on the tribunal; the editors and
    governors in the arenas' and the circus's boxes, a referee by each bout, the lap counters on the spina, the magistrate over the starting gates; attendants raking the sand when nothing is on.
    The crowd in the seats is not actors but instanced kits (see "The venues in the game"); the fighters, the hunt and the race are the units' pass's.
* **Beasts, cars, gear and orbits** (appended to the actors' API for the shows' buildings): an actor may be a beast on the beast rig (`beast: 'quad:lion'`: its clips the beasts', its route's too;
  `aActMisc.w` 1: the people's shader skins it from the beasts' texture, `units/beastTexture.js`, one copy shared with the units' material) or a rigid car (`rigid: 'cart:chariot'`, `aActMisc.w` 2: its
  wheels turned by the metres it covers), wear the units' gear (`gear`) and hold the units', the walkers' and the shows' props by their key (`uprop:`, `wprop:`, `sprop:`: `people/showProps.js`), and go
  round a circle instead of a route (`orbit: { r, speed, x, z }`: `aActRoute.x` negative, the shader turns the figure about its place, its walking clip at the speed it goes; `actors.js orbitPose` is the
  CPU's twin the tests read).
  Every older clip, piece and attribute keeps its meaning; the units' and the walkers' variants of the shader are untouched.
  * *Villages* (`villages.js`; the clips appended for them: `grind` kneeling at a saddle quern (`QUERN`: the upper stone a prop, `muller`, under both hands), `spin` (a `distaff` and a `spindle` that turns
    on its thread, twelve whole turns a loop), `hoe`, `horn`, `jarCarry` and `jarStand` (a `jar` on the head), `play` (squatting), `sitTalk`, `lean` (on a `crook`); the units' gear worn at home through
    the actors' `gear`, a Ligurian's sheepskin and long hair, a cloak, as the villager units wear them): a hut (`hutActors`) a woman grinding at her quern or spinning in the yard's corner, a child at
    play, now and then a goat tethered behind (a calm village's men are out at the flock, the plots and the meeting place); roused, a man with his spear at the door's corner and his wife watching; at war,
    no man at home.
    Whoever stands in a hut's yard stands in a front corner, past every form's eaves (`tugurium.js HUT` `eave`, `underEave`: the tests check them).
    The meeting place (`meetingActors`) the elders talking on the logs, the cook at the cauldron, the herdsman by the fold, a man mending the fold's gate, children, a woman bringing water on her head
    along a route; trading, a man and a woman by the goods; roused, an elder haranguing, the war horn, seven men with spears (`guard`, `protest`); at war, the horn, the old, the women.
    A plot (`plotActors`) one hoeing between its rows, none ripe, at war, from December to February, and fewer roused.
* **Proof on the GPU** (`ModelPass.probePeople`, the smoke test): the people drawn alone at two clock times into a small target cover pixels and change them: drawn, instanced, skinned on the GPU, moved
  by the clock alone.
* **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, Ground High, Large map, demo 3 with `temples 6`, the senate, the school, every god's festival on (the
  crowds out), every building staffed, the app's loop stopped and 150 frames drawn with a 1 px read back, medians): zoom 1 / 2 / 3 / 6: 527 / 398 / 250 / 51 people in view at the far / middle / full /
  full level; the frame 28.3 / 29.2 / 25.9 / 22.7 ms against 26.0 / 28.3 / 25.5 / 22.6 before (v0.20.22, its still mannequins at the closest level only), switching the people off on the same frames 1.1
  to 1.6 ms less; their draws 38 a level (a piece in view each; their shadows at the middle and full levels only); 0.24M / 0.62M / 1.6M / 0.32M people's triangles.
  The CPU: 0.02 to 0.05 ms a frame to gather them (a still or panning view writes nothing); a full write of the buffers 0.5 ms for 527 people, 1.0 ms for 1,135 (`temples 22`, zoom 0.75 and 1).
  A laptop's RTX (about half this GPU's throughput) would pay about twice the people's GPU share, 2 to 3 ms with a thousand of them in view far out; their CPU share does not grow with the GPU.

## The walkers in 3D (`render3d/walkers/`)

* **One figure pass for four** (`render3d/figures/figurePass.js`, v0.30.6): the walkers, the units, the ships' crews and the people in buildings are each an instanced-figure pass (pieces built within a
  frame's budget, rooms that grow, instances written per frame, pieces dropped after `KEEP_FRAMES` unseen, warmed, restored after a lost context, disposed).
  That machinery lives once in `FigurePass`; each pass keeps only what differs (what a piece is, its material, whether it casts shadows, its first room, what `hide` and `drop` reset).
  `figureMaterial.js` holds the texture, material and depth-material factories the walkers and units share.

While the WebGL back end draws the buildings as models, it draws the walkers (all but the ships) as people of the people system rather than as live sprites.
Classic, and the WebGL back end before its models are ready, draw the sprites as before; the sim never sees any of it.

* **The hand-off** (`renderer.js walker3d`): for each walker in view the renderer works out what it always did (walkerWorld's place, a bridge's lift, the distance walked with the frame's share, a
  prefect's fire) and asks the back end `canDrawWalker(w, ctx)`.
  Yes: it hands the walker over (`walker(w, at, ctx)`), pushes no sprite, and its click spot gets `reachX`, `reachY`, the far end of what goes with it (a cart before him, a wagon, a team, a family
  behind) along its facing (`walkerReach`), which `pickWalker` tests as a segment (the sprite's `ahead` is the same test along x).
  No: its sprite, that frame.
  A walker's pieces not built yet keep its sprite, never a gap.
  The selected walker's ring and the night's lanterns are still painted from its item (`walkers3d`).
* **Looks** (`look.js`, pure): `walkerLook(w, ctx)` is a list of figures, the walker first: people (an actor spec for `actors.js pack`, plus `wprops` of `props.js`), rigid pieces (`beasts.js`: a mule, a
  horse, an ox, a handcart, a wagon, a chariot, a rope), each placed `self`, `ahead` in the walker's frame, `trail` (that far back along the way he came, a side offset, optionally aimed at another
  figure: a wagon at its ox) or `rope` (between two figures' points); the clips each walks and stands with; the loads on a cart (the warehouse's `buildLoad` kits, placed by the model pass).
  Colours by the walker's id (`hash01`, the dyes' palette): stable for good.
  `lookKey` says what a look depends on (type, cargo, family, mule, packs, god, venue, sender); the pass makes a look again only when it changes.
* **Motion** (`motion.js`, render-only state by walker id, forgotten 240 frames after last seen): the place from walkerWorld (metres: view tiles x `TILE_M`, a deck's lift through `ART_PX`); the facing
  toward the step being walked, eased over the metres walked (`TURN_M`), or over time standing (a prefect turning to his fire), the short way; an odometer from `w.walked` (its wrap and a teleport
  ignored) that drives the walking clips (time = metres / the clip's stride x its loop, a child's stride by its scale), so feet hold the ground at any game speed and stop while paused; standing clips on
  the look's clock; a clip change fades over `FADE`; a moving flag held `MOVING_HOLD` so a tick's stop on a tile is no stop.
  A trail of points every 12 cm (14 m kept) places the followers along the road, facing along it, so they turn the corner where he did; put somewhere he did not walk to, the followers line up behind him
  again.
  A prefect runs to a fire (`run`), throws water at it standing (`douse`); a physician treating talks.
* **The clips added** (`clips.js`, appended): the walkers cover 3.2 m a second at 1x, past a stroll, so they stride out (`WALKER_STRIDE` 1.6 m a loop on hips `STRIDE_DROP` lower: the feet stay in the
  legs' reach, as the tests check), `stride`, `run` (2 m a loop, a flight between), `push` (the hands on `HANDCART.handle`), `headCarry`, `hipCarry`, `bundle`, `lead` (the rope hand at `LEAD_HAND`),
  `march`, `brandish`, `haul`, and standing `douse`, `protest`, `drive`: 357 rows of the bone texture (3,736 with them; 4,363 with the buildings' working clips after them).
* **The GPU** (`material.js`, `pass.js`): one float texture of figures (`FIGURES_ROW` 256 a row, four texels each: place and facing; the clip and its time, the clip faded from and its time; the fade,
  the metres rolled, the gait's cycle, how much it moves; a rope's length and rise), written each frame and uploaded as the rows used: the only upload of a frame while the same walkers stay in view.
  The people's shader through `patchPeopleShader`'s variant: the top of `main()` reads a piece's figure (`aActMisc.w`) in place of the building route, and the rest pose is scaled (a child) and moved to
  the figure's place after the turn.
  A rigid piece is not skinned: its vertices name a hinge in `aBones.x` (a wheel turned by the metres rolled over its radius; a leg's upper and lower part swung by the gait, a walk's four beats or a
  trot's diagonals, the knee folding as it comes forward; the neck nodding), the beast's back bobbing; a rope's metre is stretched to its length.
  Instances (one InstancedMesh a piece and level, in the models' slot: lit by the sun, shadows at the middle and full levels, the snow and rain of `patchLook`, hidden behind models by the depth buffer)
  are written again only when the set in view changes (who, in what look, at what level).
  Pieces are built at the people's level for the zoom (`peopleLodFor`), 6 ms a frame (one build may overrun), freed after 900 frames unseen.
  The programs are compiled in the background once the models are ready (a hidden proxy each; the shadow caster's under a render target), and the walkers draw only once they are.
  The cart loads go through `ModelPass.extra`: the model pass places them with the warehouses' own kits (one draw a part for all of them).
* **The lab** (`labWalkers.js`, the = key): every walker type and the variants that look different on a loop of road each, labelled, drawn by the game's pass; `__lab.walkers.where(i)` and `closeUp(i)`
  for close-ups, `setClock` to hold them still.

## The units in 3D (`render3d/units/`)

While the WebGL back end draws the buildings as models, it draws the land units (Rome's soldiers, the raiders of every people, Caesar's legionaries, rebel gladiators, a village's men, wolves) as 3D
figures rather than live sprites; the ships are their own pass's.
Classic, and the WebGL back end before its models and the units' programs are ready, draw the sprites; the sim never sees any of it (`npm run sim` is byte-identical with it on).

* **The hand-off** (`renderer.js unit3d`): once a frame `be.unitsFrame(tick + alpha, units, view)` starts the pass (the game's ticks with the frame's share: every clock of the units is the game's, so a
  paused battle is a still picture); for each land unit in view the renderer works out what it always did (its place between ticks, a bridge's lift, the tiles it has walked) and asks
  `canDrawUnit(u, ctx, foe)` (ctx: the people of the raid it came with; foe: the map step to whom it fights, a unit or a wolf's prey).
  Yes: `unit(u, at)`, no sprite; its item stays with `marks` (`militaryArt.js drawUnitMarks`: the selected fort's ring, the health bar `unitTop` world px over its feet, the night's torch) and its click
  spot is the same, so `pickUnit` picks as before.
  A unit whose pieces are not built keeps its sprite that frame.
  On the sim's `unitDied` the renderer tells the back end (`unitDied`), which keeps the fallen.
* **Looks** (`look.js`, pure): `unitLook(u, ctx)` is a list of figures (a person, a beast, a car), each with its place in the unit's frame or its mount (a rider on figure k's `seat`, an elephant's crew
  on its `deck`), its pieces, colours and clips (`move`, `run`, `stand`, `ready` under threat, `attack`, `flinch`, `fall`; a beast's `stand`, `slow`, `fast`, `attack`, `fall`, a wolf's `rest`).
  The key (`unitLookKey`: type, people, role, arms) changes when a legionary trades his pilum for the gladius; the pass keeps the old look until the new one's pieces are built, so no figure flickers to
  a sprite.
  Colours by the unit's id (`hash01`).
  The peoples map to dress (`PEOPLE_LOOK`: Gauls and Boii, Germanic for the Cimbri and the generic band, Ligurian, Punic, Iberian); the first man of a legion fort (`slot` 0) is its signifer, among
  Caesar's men a few carry the eagle and the flag (`roleOf`).
* **Gear** (`gear.js`, `props.js`, `pieces.js`): pieces skinned to the people's rig as the garments are: helmets (Montefortino and its crest, the eastern conical, the Gaulish cap, Attic, the gladiators'
  murmillo and thraex, the signifer's pelt, a soft cap; the Imperial Gallic is the people's `helmet` with a white `plume`), cuirasses (the people's mail `lorica`, `segmentata`, `squamata`,
  `linothorax`), `bracae`, `sagum`, `hide`, `loin`, `belt`, `torc`, greaves, `manica`, `galerus`, `quiver`, `scabbard`, `longhair`, `moustache`, the Suebian `knot`; arms on the prop bones
  (`uprop:<name>:<L|R>`: pilum, the scutum with the legion's device painted by `legionDevice` on its face's grid, clipeus, thureos, round, caetra, aspis, parmula, spatha, longsword, falcata, sica,
  handaxe, greataxe, lance, dory, javelin(s), sling, trident, net, furca, club, signum, aquila, vexillum).
  A flag's cloth carries its distance from the bar in `aBones.w` (200 and up, weight 0: no bone is numbered so high), and the shader ripples it along its normal (`material.js`).
  `buildUnitPiece` builds `uprop:`, `ugear:` and `quad:` keys and hands the rest to the walkers' (`buildWalkerPiece`: the people's pieces, the chariot).
* **The beasts** (`quadRig.js`, `quadMesh.js`): a wolf, a horse and an elephant on one skeleton plan of 31 bones (pelvis, loins, thorax, two neck bones, skull and jaw, ears, three tail bones, four a
  leg, three for the trunk), each species its own joints at rest.
  A pose rotates bones and gives each foot a target: a two-bone solver finds the elbow (behind) or the stifle (ahead) in the leg's plane, the shoulder blade swings the foreleg's top with its reach, and
  a foot beyond reach is let rise onto its toe (no leg ever parts at a joint).
  Gaits (`GAITS`): a foot is down for its `duty` of the loop while its ground moves back at the stride's speed, then arcs forward with the lower leg folded; the walk's lateral sequence, the trot's
  diagonals, the canter, the horse's transverse gallop and the wolf's rotary lope with its flights and the back folding and stretching, the stalk; standing, biting, rearing, the elephant's tusk toss,
  lying, the fall.
  The tests hold a planted foot within 4 cm of its mark (a gallop's full stretch) and every clip seamless.
  The bodies are lofts of superellipse rings along the trunk (rump to brisket: a wolf's deep narrow chest and tucked loins, a horse's barrel), the neck, the skull and its jaw, each leg (from its muscle
  mass inside the body to the paw or the hoof) and the tail; the shoulder's and haunch's mass is weighted to the leg too.
  Coats by slot: a wolf's flanks in the mantle's slot (rough and woven, as fur takes light), its saddle the hair, the cream the trim; a horse's coat the skin, mane and points the hair, socks the trim.
  Tack: the four-horned saddle with its cloth, girth, breast strap and breeching hung with phalerae, the bridle; a Numidian's neck rope; a chariot pony's yoke saddle; the elephant's tower.
  The clips bake once (`bakeBeasts`, about 20 ms: 18 clips, 796 rows of 93 texels) into a texture of their own with their table, and the seat's and deck's track a frame (`riderAt`) so a rider is put
  where the back carries him.
* **The beasts of the shows** (appended to `quadRig.js`, `quadMesh.js`): a Barbary lion (1.1 m at the shoulder, deep in the chest, a short broad muzzle, round ears, amber eyes, a mane of shaggy rings
  from the withers round the back of the skull framing the face, `lionMane`, its `maneless` lioness, the tufted tail), a leopard on the lion's frame at 0.64 (slimmer, its coat spotted by the vertices'
  tone: `leopardSpot`, solid spots where a rosette's ring would be under a pixel) and a brown bear (the shoulder hump, a dished face, dark lower legs, long pale claws; plantigrade: `SPECIES.bear.slant`
  sets its cannons at rest so a planted sole lies flat under the heel, none for the other species); the horse's trot (the team round the stable's yard).
  Clips: `horse:trot`, `lion:` and `leopard:` stand (the tail's tip flicking), walk (the pacing: the head under the back's line, the shoulder blades rolling), lie (a sphinx: the forepaws flat on the
  ground by their targets) and roar (the head thrown up, the jaws wide); `bear:` stand, walk (an amble, the weight rolling) and rise (up on the hind feet to scent the air, held, down).
  Appended after the elephant's, so every older index stands: 30 clips, 1,671 rows (29 ms to bake).
  Triangles at the three levels: lion 6.3k / 1.6k / 0.6k, leopard 5.4k / 1.3k / 0.5k, bear 5.6k / 1.5k / 0.5k.
* **The clips added** (`clips.js`, spread at the end of the people's `CLIPS` so every older index stands): charge, bowMarch, shoulderArms, shieldWall, fight, hew, chop, thrust, throw, sling, mounted,
  rideStrike, fall, flinch (73 clips; a route's two pause clips now pack as b + 128 a).
  Each attack clip lands at its `HIT` phase.
* **Motion** (`motion.js`, by unit id): the place from the sim's (interpolated) through `toView` in metres; the facing toward the step taken, or the foe while standing, eased over the ground covered or
  game time; an odometer from `u.walked` drives the walking clips and the gaits (feet hold the ground at any speed).
  A fort's men are eased into one phase, its own from the game's ticks, a third of a loop a second at most, so they march in step without a slide.
  An attack clip plays at `HIT + since / cooldown` from the sim's `strikeTick`, so the blow lands on its tick and runs on to the next; a blow taken (`hitTick`) plays `flinch`; under threat (`threat.js`:
  the nearest foe within a grid of 8-tile cells) the line is held; a legionary under threat 1.6 to 7 tiles from it throws his pilum once (the throw clip played through), then fights with the gladius
  until 10 s pass with no threat.
  A beast gallops (or lopes) charging, hunting or fleeing, else canters (or trots); a wolf at rest lies down.
  Riders: the mount's clip and time read back through `riderAt`, the rider's pitch sent to the shader, which turns him about his hips.
  The dead (`died`, matched by type and place to the figure last drawn there): the look kept, `fall` played from the death and held lying, `CORPSE_S` (40 s of game time), then sunk away over `SINK_S`;
  at most 160 kept.
* **The GPU** (`material.js`, `pass.js`): one float texture of figures (four texels: place and facing; the clip and its time, the clip faded from and its time; the fade, metres rolled, how much it
  moves; a person's pitch and roll), uploaded as the rows used each frame; through `patchPeopleShader`'s variant, with the beasts' skinning (`aActRoute.w` 3: `beastSkin` from `uBeastBones`), the
  chariot's hinged wheels, the rider's pitch and the flag's ripple.
  Instances are written again only when the set in view changes.
  Pieces are built at the people's level for the zoom (`peopleLodFor`), 6 ms a frame, freed after 900 frames unseen; the programs are compiled in the background (`warm`), and the units draw only once
  they are.
  `be.unitsOn = false` draws the sprites instead (to compare).
* **The lab** (`labUnits.js`, the backslash key): every unit type and people in cells of open ground, labelled: a legion marching in step, the line before a Gaulish band, a melee, archers, cavalry,
  Caesar's legion with its standards, each people's warriors at their work, the chariot, the elephant, gladiators, villagers, a wolf pack, wolves resting, trotting and biting, the fallen.
  `__lab.army.units` (every figure), `cells`, `closeUp(i)`, `stats()`; `__lab.setClock(t)` holds them still.
* **The shows' figures** (`look.js SHOW_LOOKS`, picked by a made-up unit's `look`; `kit` picks a gladiator's arms): the venues hand the pass made-up units for their shows each frame
  (`models/venueShow.js venueShows`, see "The venues in the game"): a `racer` (a charioteer in his faction's colour, the leather cap and the reins round his waist, the light car, a quadriga of four
  horses under the yoke), a `venator` (short tunic, bound legs, arm guard, hunting spear), a `lion` (the shows' `quad:lion`, its walk, stand, roar and lie); a look's key carries the look, kit and
  faction.
* **Cost, measured** (RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, the small map's demo city with its garrison and a Gaulish raid made up to 300 units before the forts,
  the app's loop stopped and 150 frames drawn with a 1 px read back, medians, sprites against 3D on the same frames): zoom 1 / 2 / 6: 292 / 291 / 171 units in view (328 figures at zoom 1), the frame
  35.8 / 30.6 / 26.6 ms in 3D against 50.4 / 49.0 / 30.0 ms with their sprites (each the second of two runs; the first runs warm the GPU), so the units in 3D make no frame slower and the widest ones
  much faster (the sprites are painted live on the CPU each frame).
  Their draws 37 (a piece in view each, its shadow at the middle and full levels), 0.24M triangles at zoom 1 (the far level), 0.66M at zoom 2; the CPU 0.4 to 0.6 ms a frame for the pass with its
  figures, a full write of the instances only when the set changes.
  A laptop's RTX at about half this GPU would pay about twice the units' GPU share, a few ms at zoom 2 with 300 in view, still under the sprites' CPU cost.

## Ships in 3D (`render3d/ships/`)

While the WebGL back end draws the buildings as models, it draws every vessel the sim moves (a walker of kind `ship`: merchant ships and fishing boats; a unit with `naval`: liburnians and raider
ships) as a model with its crew in place of its live sprite.
Classic, and the WebGL back end before its models and the crews' programs are ready, draw the sprites as before; the sim never sees any of it.

* **The designs** (`designs.js`, numbers only; `hulls.js`, the geometry): seven, from the record.
  The *corbita* (the Torlonia relief, the tomb of Naevoleia Tyche, the Madrague de Giens wreck: a round deep hull, the sternpost curling into a swan's neck over the master's cabin, a square mainsail and
  the artemon raked over the bow, two steering oars, a deck over a hold of amphorae), the *coaster* (a small trader of the same build: one mast, one steering oar, half decks and an open hold), the
  *liburnian* (the Navalia's own hull, `models/harbour.js hullPoint`, here with its upper bank's ports where its benches are, a narrow gangway, the fighting decks, a mast, the hortator's block), the
  *lembos* (the light open pirate galley of the Illyrians and Ligurians: a pointed cutwater, round shields on the rail), the *Punic galley* (after the Marsala ship, black-pitched with a ram, the
  Phoenicians' horse's head on the stem), the *Venetic ship* (Caesar's Gallic War 3.13: flat-floored, high stem and stern, cross beams through the sides, an anchor chain, a sail of hides), the *fishing
  boat* (open, thwarts, a lateen-like sail, the net in the stern).
  A hull is `shapePoint(t, f)` (t stern to bow, f keel to sheer: the half-breadth's fall toward each end, the sheer's rise, a round bilge giving way to a V at the ends, or a flat floor), its strakes
  pitched below the waterline and painted above, built keel at 0 and lowered by its `draft` so a ship's frame has the water at y = 0 (the look's clip hides what is under it).
* **The kits** (`models.js MODEL_PARTS.vessel`, built and instanced by the model pass like a building's `more`): `vessel:<kind>:hull` (two draws at the middle and far levels, wood and paint, the metal
  painted gold; a third, gilt and bronze, close up), `vessel:<kind>:yard:0` (the yard), `vessel:<kind>:furl:0` (the yard with the sail brailed up along it: one kit, drawn in the yard's place),
  `vessel:<kind>:sail:0[:<partner colour>]` (the cloth hanging from the yard, its belly along +z), `vessel:net`, `vessel:catch`, `vessel:debris`.
  A second mast (the corbita's artemon) is the main's yard and sail kits scaled to its size: no draw more.
  The pass places them each frame through `ModelPass.extra` (chained after the walkers' loads): a ship's matrix is its place and yaw, pitched and rolled (`pass.js shipMatrix`); a sail's is its yard's,
  turned about the mast by the brace and scaled by how far it is let fall (y) and how full it is (z, negative a little: aback); the net lies flat on the water off the starboard side.
  The sails' cloth is two-sided and glows a little by day (`hulls.js sailGlow`: linen lets the sun through, so a sail seen from its shaded side is not black).
* **Looks** (`look.js`, pure): `vesselKind` (a merchant by its partner: Massilia's and Cirta's coasters, the rest corbitas; a raider by its raid's people, `RAIDER_CRAFT`: the Gauls', the Boii's and the
  Cimbri's a Venetic ship, Carthage's a Punic galley, everyone else's a lembos), `vesselMode` (moored, under sail, rowing, at anchor, fishing, fighting: the sail set or furled, the rowers pulling or
  easy, the net out, the catch aboard), `crewOf(kind, mode)` (actor specs in the ship's frame: the merchant's helmsman, master and two hands hauling on the sheets, at the quay carrying sacks; the
  fishing boat's two at the oars and its helmsman, at the grounds one casting (`douse`) and one hauling (`haulLine`); the liburnian's fourteen rowers, the hortator on his block, the helmsman and three
  marines, shooting when it fights; a raider's rowers, steersman and up to eight warriors, each shown while the ship still carries that many, `u.crew`, one swinging a pot at the bow as it throws).
  Cast per look key and cached.
* **The rowers** (`designs.js benches`): each oared design has its benches, a rower a side each (staggered on a narrow hull), his thole on the oar box's port or the gunwale; a rower faces the stern, so
  the starboard side rows `rowShipRight` and port `rowShip`.
  Three clips are appended for the ships (`people/clips.js`, after every other, the units' too: indices 73 to 75, 76 in all, under the route packing's 128): `rowShip` and `rowShipRight` (`ROW_SHIP`: the
  land frame's `row` stroke at a ship's bench, the thole close over the seat, the long `sweep` prop, 3 m, dipped through the drive and lifted clear through the recovery, so on every hull its blade goes
  into the water and comes out of it: the tests check each bench) and `haulLine` (hauling a line hand over hand: a sheet, a net): 108 rows of the bone texture (5,183 in all with the units', within the
  tests' 8,192).
* **Motion** (`motion.js`, pure; render-only state by id, forgotten 300 frames after last seen): the place is the sim's (for a moored ship its mooring, `moorings.js`: glided there and back over `MOOR_S`
  as it comes in and casts off); the heading turns toward the way it moves, eased over `TURN_M` metres covered (a curve, never a corner), lying still toward its mooring's heading, a squadron holding the
  water bows out from its rally point, a ship at anchor swinging into the wind, over `TURN_S` seconds, always the short way; a view turn turns every heading with it.
  The sea: heave, pitch and roll from three long waves read at its place and the look's clock, smaller on a longer hull, rougher in rain; a heel to leeward under sail; a hurt warship lower and listing.
  The sail: braced round to the look's wind (`LOOK.uniforms.uLookWind`, the one the trees sway in) and filled by it from abaft the beam (`trimFor`), brailed up at `dt * 0.6` a second.
  The rowers' clock advances a loop of the clip for every `STROKE_M` (5 m) rowed, no faster than `MAX_STROKES` a second, so oars and rowers keep time with the hull's way at any game speed and rest when
  it does.
  The wake: a point every `WAKE_STEP` covered.
* **Moorings** (`moorings.js`, pure, in map tiles): a merchant at its Emporium, a fishing boat at its wharf (or shipyard), a liburnian training at the Portus lie *alongside* the building's front,
  centred on their berth's tile, their side `MOOR_GAP` off its face, the bow the nearer way they came; a liburnian at its station lies *stern-to* (as Roman warships lay), its stern `MOOR_GAP` off the
  front, the squadron side by side by their berth numbers, `STERN_TO_STEP` apart.
  The sim's spots for a station's four berths are the water tiles round its berth, where four hulls of 8 m would overlap; the render lays them along the front instead (the tests check no hull reaches
  into its building on any side and none touch).
* **The crews** (`crew.js`): the people system's pieces, clips and colours in a variant of their shader (`patchPeopleShader`'s, as the walkers'): every ship in view has a cell of four texels in one
  float texture (its place and yaw, its tilt as a turn about the world's axes, the stroke's clock, how many warriors it carries, whether it floats), written each frame and uploaded as the rows used; a
  crewman's instance holds his place and facing on the deck, his clip, phase and speed and whether it runs on the ship's stroke clock, which warrior he is, the ship's cell.
  The vertex shader skins him, turns him by the ship's yaw and his own, then carries him with the hull's tilt and place: he rides it as it heaves, pitches and rolls.
  Instances are written only when the set of ships or what one of them does changes.
  Crews are drawn a level coarser than the town's people at the same zoom (`CREW_LOD_STEP`), without boots, half way out without beards, tablets, sacks or mallets (`MID_SKIPS`), far out without helmets,
  spears or bows either and every head of hair cropped (`FAR_SKIPS`), cast no shadows, and draw after the hulls (a rower's legs inside his hull fail the depth test before they are shaded).
* **The hand-off** (`webglBackend.js items`): each walker or unit item the renderer queued that is a vessel is taken by the pass (`take`) instead of being painted as live art; only the marks are
  painted: the selected ship's ring round its hull, a damaged warship's health bar (`render/shipArt.js health`).
  The pass sets the item's click spot to run from the stern to the bow (`reachX`, `reachY`: `pickWalker` and now `pickShip` test the nearest point of that line), and leaves the stern lantern's place on
  the item (`it.lamp`) for the night's light map (`renderer.js collectLights`), every 3D ship with its lantern lit.
* **Lost ships** (`pass.js end`): a ship in view one frame and gone from the sim the next, a unit with no hull left (`hp <= 0`) or a fishing boat (fired, or lost with its wharf), goes down where it was:
  settling by the stern, rolling over, under in `SINK_S` seconds (`sinkPose`), its debris floating for `DEBRIS_S`.
* **The wakes**: one indexed mesh of foam (the look's see-through material, its vertices' alpha), rebuilt each frame from the trails: two arms spreading from the quarters, a churned streak behind that
  settles sooner, a bow wave curling back from the stem, all as strong as the ship is fast; none for a ship at its mooring.
* **The lab** (`labShips.js`, Shift+B): every design under sail, rowing, at work, at anchor and moored (a quay, the game's Statio with three liburnians stern-to), on the game's water, labelled, moving
  by the game's motion; `__lab.ships.closeUp(i)`, `where(i)`, `stats()`, `setClock(t)` for motion stills.
* **Cost, measured** (a busy harbour and a sea fight on a coast: demo 2 with `harbor`, `fishing`, `navy` and `searaid 24`, the raiders met by three liburnians with a merchant ship by, 8 or 9 vessels and
  some 120 crewmen in view at 1x, 7 at 2x, 4 to 6 at 6x; RTX 5060 Ti, ANGLE D3D11, 1600 x 900 at a pixel ratio of 2, render scale 100%, 3D ground High, the game paused, the app's loop stopped and 150
  frames drawn with a 1 px read back, medians of three runs, the ships in 3D against their sprites (`shipsOn` false) on the same frames): zoom 1 / 2 / 6: 17.9 / 20.1 / 19.2 ms against 17.9 / 19.9 / 19.1
  with the sprites; run to run the medians move 0.2 to 0.3 ms either way, so the two are level within that.
  The hulls, sails and wakes alone (crews off) drew at 17.7 / 19.9 / 19.0, as fast as the sprites or faster (a live sprite at 6x is a big canvas painted and sent each frame); the GPU's own time is the
  same or lower with the ships.
  What was cut to get there, each measured: the hull two draws but close up (the metal and the lantern's pane in the paint), the yard and its furled sail one kit, the artemon the main's kits scaled, no
  shadows from the yard, the furled sail or the paint (the planks' and masts' shadows stand for the hull's), the crews a level coarser than the town's people, casting no shadows, drawn after the hulls,
  their smallest pieces left off away from the closest zooms (`MID_SKIPS`, `FAR_SKIPS`: one head of hair, no beards, boots or tablets far out), the wakes' mesh indexed and made without an array a frame.
  The ships' own CPU a frame: 0.12 ms to hand over and move 9 vessels, 0.03 ms to end the frame (the crews' instances written only when the set changes).
  A laptop's RTX at about half this GPU's throughput keeps the same balance: the ships add no GPU time to the frame, and their CPU does not grow with the GPU.

## The 3D ground (`render3d/ground/`)

The WebGL renderer draws the map's ground as lit 3D ground instead of its sprites: everything over it (buildings, trees, rocks, walls, bridges, walkers, units, effects) draws as before, on top, in the
same order; the well and the fountain are 3D models in the same light (see "The look lab's models in the game").
Classic does not change.

**Every ground the game can show**, read from the code (the map's layers, what the 2D renderer derives, what the sim does to the ground), and how the 3D ground draws it:

| Ground | Where it comes from | Drawn by |
|---|---|---|
| Pasture | `Terrain.GRASS` | kind GRASS: tufted grass, swards of other hues, daisies in spring |
| Scrub | grass 6+ tiles from water, in patches (2D: plain grass) | kind SCRUB: garrigue cushions in clusters on stony soil, blossom in spring |
| Meadow | `Terrain.MEADOW` (fertile) | kind MEADOW: lush laid grass, flower drifts in spring |
| Forest floor | `Terrain.TREES` (the trees are 3D models with the 3D ground: "Trees and rocks") | kind FOREST: oak leaves, needles, twigs, moss; russet leaves in autumn |
| Rocky ground | `Terrain.ROCK`, also an earthquake's crack (`sim/events.js`) | kind ROCK: limestone breaking through, scree, lichen (the outcrops and boulders are 3D models: "Trees and rocks") |
| Dune sand, beach | `Terrain.SAND`; within 2.6 tiles of water a beach | kinds SAND, BEACH; a wet band at the water |
| River, lake, pond | `Terrain.WATER`, a body never 6 deep | water over a silt bed, green-blue, still banks |
| Open sea | water 6+ tiles deep somewhere | water over sand, blue, surf at the shore |
| Shore | where land meets water (2D: shore masks) | the shore distance: a smooth coast, the wet band |
| Natural edges | a kind beside another (2D: blend fringes) | bent, height-won blends: wandering |
| Country road | `Road.ROAD`, no building beside | gravel with two wheel ruts and a grassy crown, rounded bends, a worn verge |
| Town street | a road with a building (not a farm) beside, the Imperial road's ends | basalt between limestone kerbs, a gravel margin |
| Plaza | `Road.PLAZA` | travertine flagstones to its edges |
| Bridge | `Road.BRIDGE` (the deck is a sprite) | the water under it |
| Roadblock, map gates | on a road | the road (they are sprites) |
| Building yards | any building's footprint (the sprite covers most; the margins and gaps show) | site YARD: trodden earth, linked across buildings |
| Construction | buildings appear whole (a rise in the art); clearing trees makes grass | the yard, the new terrain |
| Gardens, statues | `kind: 'decor'` | the grass they stand in |
| Wall, aqueduct | `map.wall`, `map.aqueduct` off roads | site FOOTING: grass worn through along them |
| Farm: wheat, vegetables, flax | `farm_wheat`, `farm_veg`, `farm_flax`, by `progress` | site GRAIN, VEG, FLAX: ploughed, sprouting, growing, ripening, ripe; resting in winter (`farmDormant`), weeds when idle; the farmhouse strip a yard |
| Farm: orchard, olives, vines | `farm_fruit`, `farm_olive`, `farm_vine` (trees and vines are sprites) | site ORCHARD, OLIVE, VINES: grass hoed round each tree and along each row |
| Pig farm, horse ranch | `farm_pig`, `horse_ranch` (its own art covers most) | site PEN (mud and straw in the fence), PADDOCK (grazed and trodden) |
| Native village | `native_hut`, `native_crops`, ... | yards; the crops' plot ploughed soil (its ridges are the sprite's) |
| Rubble | a collapse, a raid, a quake, a broken wall (`map.rubble`) | rubble: stone, brick, tile, mortar; lumps break through snow |
| Burned ruin | rubble whose ruin's cause is a fire (`sim/ruins.js`) | ash and charred beams, the grass round it scorched |
| Burning | `game.fires` | the ash's embers glowing, snow melted round it |
| Seasons, snow, rain | `weather.js` | tints, flowers, leaves; snow levels 0 to 3; wetness and puddles |

Not on the map, so not drawn: marsh, wolves' dens (`sim/wildlife.js` keeps a den's place, the 2D art draws nothing there), fishing grounds (water as any).

* **The type map** (`groundMap.js`, pure: tested in node).
  One RGBA byte quad per map tile, uploaded as a texture the size of the map: R the kind of ground (`KIND`: the six terrains, plus kinds read from where a tile lies: grass at least 6 tiles from water
  dries to SCRUB in patches of about eight tiles, sand within 2.6 tiles of water is BEACH, a water tile's own ground is the BED its water lies on; SOIL is a layer the fields use, no tile's kind); G the
  road layer (links N E S W as `roadMask`, the surface: basalt for a street in town (a road with a building that is not a farm on any of its eight sides, so a block's corners and the crossings at its
  ends pave too, a road joining two or more such roads (a gap between blocks, a crossing where streets meet), or the Imperial road's fixed ends at the gates: Roman towns paved their streets), gravel for
  a country road, flagstones for a plaza, so a town paves itself as it grows along its roads; rubble; a bridge, which leaves the ground as water); B the signed distance from the tile's middle to the
  water's edge (+ land, - water, `128 + 16 d`, capped at 7.9 tiles: read between tile middles it gives a smooth coast round the tiles' corners, the water's depth from its edge out and the wet band on
  land); A the water's kind (a body 6 tiles deep somewhere is the open sea, else fresh water), whether a building stands there, whether the rubble is a fire's (its ruin's cause, `sim/ruins.js`) and
  whether it still burns (`game.fires`).
  No marsh: the map has none, and the ground must not suggest a kind of tile the sim does not have; the derived kinds are all looks of tiles the sim treats alike (scrub is grass, beach is sand).
  `GroundMap.update(hooks)` compares the layers it read last time (terrain, roads, rubble, the Imperial road, walls, aqueducts, and from its hooks farms, buildings, sites, their owners and burnt
  rubble), repacks the changed tiles and every tile within two of them (road and site links, and a street paved by a building on a diagonal or two tiles off), and reports the chunks it touched; the
  shore distance is worked out again only when water itself changed.
  What changes between the map's revisions (a field's growth, resting and idling; a fire going out) is repacked by `refresh(live)` on the tiles that can change (the farms' and the fires'), four times a
  second (once a second at Low, whose kept picture each change redraws), and uploaded only when a byte changed (growth in 64 steps: about one a game day a field).
* **The site map** (`groundMap.js` `detail`, filled from `groundSites.js`): a second byte quad per tile for what people made of the ground that is not a road.
  R the site (`SITE`: YARD, FOOTING, SOIL, GRAIN, VEG, FLAX, ORCHARD, OLIVE, VINES, PEN, PADDOCK), G a field's growth, B the sides that carry on into the same site (a field links only to its own farm's
  tiles, yards and footings to any: a town's trodden ground is one), resting, idle, the footprint's size, A the tile's place in its building and the building's turn (the shader finds where the farm's
  art stands its trees, vines and fence, and which way its rows run).
  `gameSiteHooks(game)` reads it from the game, never writing it: a farm's field by its crop and progress (its farmhouse's strip, the art's u 0..1 turned with the farm, is a yard), a horse ranch a
  paddock, a pig farm a pen, a native village's plots ploughed soil, any other building a yard (a garden or statue keeps its grass; a pier's rows over the water, the water), a wall, or an aqueduct where
  no road runs under it, a footing; it is worked out whole at each map revision (a building comes or goes) and the farms read again in between.
  With the 3D ground drawn, a farm's sprite draws only what stands up (`buildingArt.js FARM_BARE`: the farmhouse, its haystack, trees, vines, the pen's fence and pigs) and the ground draws its field;
  the Classic renderer is unchanged.
* **The apron** (`apron.js`, `ground.js` `apron`, `flora.js` `apronChunk`; the game only, the lab has none): the land goes on past the playable rim, 8 tiles wide (16 on Uber), so the map's edge is no
  cliff beside the last farm.
  One extra mesh (four quads, one draw call) on the ground's own material; the shader reads the type map clamped to the rim, so grass, water (at the rim's depth), sand and rock repeat outward, without
  what people made (the site map and rubble are not read outside, roads end at the rim).
  Past the rim the ground is a shade darker, has a faint dark kerb on the rim line, and fades into the horizon colour (`HORIZON_RGB`, the day mood's backdrop) from a fifth of the width to the far edge;
  the ground's picture is cleared to the same colour, so the void is no longer near black.
  Trees of the province's mix (`apronTrees`, at most 420, none within 1.5 tiles of the rim, thinning to 0.6 of the width, only on a grass, meadow or forest rim) are one more flora chunk laid out once
  per map.
  Nothing in the sim, saves, minimap or picking sees it; weather, snow and night act on it as on the ground.
* **Chunks and turns** (`ground.js`): one quad per 32 x 32 tiles (`CHUNK`), all sharing one material and the type map: the ground is flat and all its detail is in the shader, so chunks only bound what
  is drawn (a 256 map is 64 quads).
  The quads lie in the MAP's coordinates in a group that `setTurn()` turns and moves into the view's (as `view.js toView`: a quarter turn is minus a quarter about three's y), so a view turn moves one
  matrix.
  Nothing is made or freed as the map changes: roads, plazas, rubble, yards and fields are bytes in the type and site maps (4 bytes a tile each: 256 KB each for the largest map, uploaded whole when
  anything in it changed).
* **The textures** (`groundSurfaces.js`, `groundTextures.js`): 20 procedural layers of 256 px (2x shows about 45 px a metre, so 256 px over 2 to 6 m is enough; WebGL's 4x shows about 90 and 6x about
  136: grass, meadow and gravel at about 100 px a metre stay about one texel a pixel to 4x and soften a little at 6x, and basalt paving, flagstones and rocky ground, 43 to 64 px a metre, are magnified
  two to three times at 6x, where their shapes still read cleanly, with no repeat to be seen.
  Larger layers were not taken: the recipes' blurs and normals are in pixels, tuned at 256, so a bigger size changes the look, and four times the memory): pasture, meadow, scrub, forest floor, rocky
  ground, dune sand, beach, ploughed soil, river bed (the first nine in `KIND`'s order), gravel, basalt paving, flagstones, rubble, ripples, and for the sites a yard's trodden earth, a pen's mud, wheat,
  vegetables, flax and a fire's ash.
  Each packs colour with its height in the alpha, a normal map, and occlusion, roughness, how much of the pixel is living plants (the season tints only those) and in the ORM's alpha its seasonal marks:
  the pasture's daisies, the meadow's flowers and the scrub's blossom (shown by the season's `flowers`: a flush in spring, a few in summer, none in winter), the last leaves down on the forest floor
  (russet and gold by `leaves` in autumn), wheat's ears (they ripen first), a vegetable's ready colour, flax's flowers, the ash's embers.
  They are painted on the GPU, each into a layer of three array render targets, all in one go once their programs are compiled (see "How textures are made"): about 21 MB on the GPU with their mipmaps,
  nothing in the page.
  Recipes were tuned from screenshots on the GPU in the Ground types view: the forest floor is whole oak leaves in two layers, pine needles, twigs and moss; grass varies by sward and has bare earth only
  where worn through; scrub's cushions grow in clusters on bare stony ground.
* **The shader** (`groundMaterial.js`): three's MeshStandardMaterial (so the sun, its shadow map, the sky's light and the tone mapping light it as they light the well), its surface worked out per pixel.
  Kinds: the four tile middles round the pixel give four kinds and bilinear weights, read at a point bent by three octaves of noise (up to about half a tile), so the line between two kinds wanders; each
  kind's height is added to its weight, so where kinds meet the higher one's bumps win (grass tufts over the edge of sand, leaf litter under the trees creeping out), with a small bias by kind
  (`KIND_BIAS`: woods spread, sand gives way).
  Most pixels sample one kind.
  High samples each organic layer by hex tiling (after Mikkelsen's "Practical Real-Time Hex-Tiling": a triangle grid about half a repeat across, each corner the texture turned and moved its own way,
  blended by nearness and height), so no repeat lines up over a field (the earlier second copy mixed in by patches still showed a lattice down the screen at Zoom x2); never the furrows, a field's rows,
  paving or flagstones, which are square to the map.
  Large soft noise varies tone and dryness over a field.
  **Every sample a pixel takes is planned first** (slots: 0-3 the kinds, 4-5 its site, 6-8 its road's surface, kerb and margin, 9 rubble) and taken in one loop with a bound the compiler cannot see, the
  three hex taps written out inside: ANGLE inlines every call, and a sample written at each place that reads a layer took the compile from 0.8 s to 2.5 s (a loop over the taps' arrays cost another 1.8
  s); planned, 1.3 s.
  Sites from the pixel's own tile, unbent: a clean straight edge where the site ends (a yard's softened by the grass's tufts leaning over it, a footing's worn and wandering), a field's headland raised a
  little; a field is ploughed soil with its crop over it as much as has grown (the rows' middles first, by the crop's height), young shoots yellow-green, wheat ripening to gold ears first, flax blue in
  flower then golden brown, stubble while it rests in winter, weeds coming in from the edges when it is idle; an orchard's and an olive grove's grass is hoed round each tree, a vineyard's along each
  row, where the sprite stands them; a pen is mud and straw inside its fence; a paddock and a footing are grass worn through in patches.
  Burned rubble is ash and charred beams with the grass round it scorched in a wandering edge, its embers glowing (breathing, in the emissive) while the tile still burns.
  Roads from the pixel's own tile: a distance field of a centre square and an arm to each linked side (corners rounded, junctions filleted), so roads bend and meet as the 2D art's do, 76% of a tile
  wide, with a worn verge.
  Its two wheel ruts and the grass on the crown between them are measured from the line down the road's middle (`gRoadLine`: out from the tile's middle to each linked side), not from the shape's own depth, whose arms overlap and restart at every tile: that drew the ruts as a ladder.
  A street's basalt has a dark gutter, limestone kerbs and a gravel margin; a plaza is flagstones to its edges.
  Rubble is read between tile middles like the kinds, so a fallen block's rubble is one heap.
  Water from the shore distance: the bed seen through the shallows fading into the water's colour (a river green-blue, the sea blue), two scales of ripples drifting, a broken line of foam lapping at the
  edge, the sky's colour by Fresnel on the rippled normal in place of the environment's reflection (a hazy horizon made the water milky), glitter (High); a wet band on the land.
  Weather and season are uniforms that move smoothly, unlike the 2D art's steps: the season's position along the art's looks (`MONTH_LOOK`, day by day), snow by the weather's cover (`groundSnow`: by
  kind, little on roads which stay trodden grey, thin on yards, none on water; first on the bumps, then everywhere, keeping some of the ground's relief; a field's ridges and rubble's lumps break through
  deep snow, and a fire melts it round itself, leaving wet ground; the margins of water freeze under deep snow, never the middle, so a river still reads as water), wetness (`Weather.wet`, render only:
  it soaks in with rain and melting snow and dries over some nine game days) darkens what soaks it up and leaves puddles that mirror the sky in hollows, with rings while it rains (High).
  Textures are read with `textureGrad` and derivatives taken once at the top, as the kind loop branches per pixel.
  The value noises (some forty, by where they are read) are computed in three batches, what every pixel reads, what snow reads, what water reads, each one loop over a table whose bound the compiler
  cannot see, so the noise's code is in the program three times: ANGLE's D3D compiler unrolls a loop whose bound it knows, and the copies were half the shader's compile (1.2 s to 0.8 s alone on a
  desktop).
* **In the game** (`groundPass.js`, called by the WebGL back end): drawn each frame into a texture of its own (the shader tone maps and encodes sRGB itself, `GROUND_OWN_OUTPUT`), at `scale` of the WebGL
  canvas's pixels (the render scale's), and copied onto the canvas behind the models' opaque parts: the copy is a quad at the far plane with the depth test on, so it fills only what no model wrote; in
  the 3D world's scene (`sunRig.js`, shared with the models) with a sun (the 2D art's light: from the upper left of the screen at every turn) and the sky as image-based light (three's Sky in a PMREM,
  made once and again after a lost context).
  Drawn smaller, it is stretched smoothly; at full size it is copied pixel for pixel (against the old direct draw: the same picture but the map's outer edge, which loses its multisampling).
  The ground's shader is most of the GPU's work: on an RTX 5060 Ti at 2728 x 1800 (a pixel ratio of 2) while panning, 14 to 16 ms of a frame's 16 to 17 ms of GL work; at half the pixels each way the
  frame's GL work is 6 to 7 ms.
  The quads drawn after are not tone mapped: their raw shader writes the art's bytes whatever the renderer's output settings.
  **The night and an overcast sky stay 2D**: the renderer's light map multiplies the whole picture after the scene, ground and sprites alike, with its warm pools of lamplight; done in 3D as well it
  would darken the ground twice under sprites darkened once.
  So the 3D ground keeps its daylight key at every hour and in every weather: as the sun sinks (its height follows the time of day, so morning and evening light rakes across the ground's relief) or
  clouds come, a hemisphere light makes up exactly the light the sun no longer gives, and only the light's direction and softness change.
  **Depth**: the ground writes none, as its sprites wrote none: the sprite quads stand like cutouts on the ground line of their depth and some paint in front of it (a walker's feet, an overlay's flat
  footprints, which a ground writing depth hid in a first try), so the models clip themselves at the ground plane instead (`uLookClipY`): a building rising out of the ground still shows nothing under
  it.
  **Shadows**: the 2D building shadow shapes are drawn over the ground as before (`fill`); a building with a model casts its real shadow from the sun's shadow map (drawn with the models' opaque parts
  just before the ground; High only, fitted to the view, redrawn only while a model is in view, and cleared with the models left out of it wider than 96 tiles), and its 2D shape is left out.
  **Overlays, hints, the ghost, rings, signs** are drawn after the scene as always.
* **Quality** (*Settings > Ground*, `?ground=`, console `ground`): High (two samples a kind, puddles, glitter, model shadows, moving water) or Low (one sample a kind, still water, no shadow map).
  Low keeps its picture: its texture is drawn again only when the camera, the map or the light changed, and each frame copies it, so a still view costs a copy (good for a phone's battery too); it is
  drawn at most at 75% of the canvas's pixels each way (`LOW_SCALE`: panning redraws it every frame), and Low takes the models' simpler level of detail a zoom step sooner.
  Off is the flat sprites.
  Auto: Off on a software GL (no GPU), Low on a GPU in the processor (an Intel UHD laptop ran High at 100% of its GPU and sluggish) and on touch screens, High elsewhere; and an Auto ground at High goes
  to Low once when frames stay slow on the GPU at the render scale's lowest step.
* **Start-up**: the layers' programs and the ground's shader compile in the background side by side as soon as the back end starts (`compileAsync`, KHR_parallel_shader_compile); the shader, compiled at
  its first draw, froze a desktop for 2 s on ANGLE's D3D11, so it is compiled on a stand-in ground on the same arrays and under the very output state and lights it is drawn with (a compile under the
  quads' state gave another program and a 1.4 s freeze at the first draw).
  The layers are painted in one go when their programs are ready (about 12 ms of the page's time), at the first moment the game's own start leaves the page free (about 1.1 s after the pass starts on a
  desktop); the shader is ready at about 1.6 to 1.7 s (1.1 to 1.2 before the site map and hex tiling; the 3D ground first draws at 2.6 to 2.75 s from navigation instead of 2.1 to 2.2).
  The ground's sprites draw until both are (`stats.ground`: `loading`, then the quality; `stats.groundTexReady`).
  Measured, no long task at the first draw.
* **Cost, measured** (1600 x 900 at a pixel ratio of 1, the demo city in the middle of the map, a frame timed with the picture read back): on a GPU (RTX 5060 Ti, ANGLE on D3D11), the widest zoom: Large
  12.2 ms at High, 13.0 at Low, 16.7 with the ground's sprites (351 draw calls against 193); Uber 10.9 / 10.4 / 15.2; the closest zoom about 10 ms in all.
  With every ground type (site map, hex tiling, 20 layers), the same city timed the same way before and after: Large widest 11.3 / 13.3 / 16.4 ms before, 11.5 / 11.2 / 16.1 after; closest 10.1 / 10.7 /
  10.3 and 10.3 / 9.8 / 10.1; Uber widest 11.6 / 11.2 / 16.7 and 11.5 / 11.2 / 16.5, closest 10.5 / 9.3 / 10.0 and 10.3 / 9.7 / 9.8 (High / Low / sprites); at a pixel ratio of 2, High 34 to 36 ms both
  (the 2D canvas's copy is most of it): no change past the noise.
  The 3D ground is cheaper than its sprites: one quad per chunk instead of a sprite per tile.
  Under SwiftShader (software GL, as in CI) the ground's shader is most of a frame: Large at the widest zoom 490 ms at Low drawn every frame (75 with a plain material); Low's kept picture brings a still
  view to 58 ms (the sprites: 120), Uber 49 (99), but moving the camera redraws at about 450 ms, hence Auto's Off there.
  Memory: about 21 MB of textures on the GPU and none in the page, the type and site maps 4 bytes a tile each.

## Composition, render scale and the performance readout

* **The page's canvases** (`Renderer.mountLayers`, `useLayers`): with WebGL drawing, three canvases are stacked in `#app`: the WebGL canvas, a transparent 2D canvas over it (the overlay,
  `Renderer.over`), and #view on top. #view keeps the input exactly as before (events, cursor, `elementFromPoint` in `input.js`): it is made see-through (`opacity: 0`, which still takes clicks) and
  nothing is drawn on it, and the two under it have `pointer-events: none` (`.view-layer`).
  The renderer's `ctx` is the overlay's while WebGL draws and #view's otherwise, so the 2D passes after the scene need no change.
  While WebGL cannot draw (a lost context) Classic draws on #view, shown again, and the layers are hidden; `setBackend` removes the WebGL canvas when the player goes back to Classic.
  The overlay is cleared only when something was drawn on it, and hidden (left out of the page's compositing) on frames where nothing will be: the weather, no-road signs, the tool, the hovered tile, a
  selection, a fort being deployed, a dragged flag (`clearOverlay`).
* **What moved into WebGL** (`webglBackend.js post()`, `render3d/postPass.js`): everything between the scene and the weather, so the night darkens it as it always did and nothing of the scene is copied:
  particles, gulls and birds are painted by their own functions into cells of the live-art texture (`effects.js drawParticle`, `Renderer.fishingSpots`, `Ambient.drawFlock` and their boxes), drawn in
  front of everything (depth `FRONT`) after the build ghost; the cloud shade's puffs are quads of one soft disc painted once (`ambient.js cloudPuffSpec`, the same gradient cut to the same ellipse); the
  night's light map is a render target at half the view's pixels (less at a lower render scale), cleared to the sky's tint with the pools of light added (blend one, one: 'lighter'), then multiplied over
  the picture (destination colour times source: 'multiply' of an opaque picture), then the glows added; the lightning's flash is a colour added over everything (`Weather.flashAlpha`; the 2D overlay's
  drops are then not brightened by it, a difference no one sees in a flash a tenth of a second long).
  Against the copy at a pixel ratio of 2, the same scenes: day, an overlay, a selection and the build ghost differ only at the map's outer edge (0.3% of pixels); the night by up to 3 levels on 12.6% of
  pixels, dusk up to 7 (rounding in the light map).
* **Render scale** (*Settings > Render scale*, `?scale=`, console `scale`; `render3d/renderScale.js`): the WebGL canvas is drawn at `sceneScale` of the view's device pixels and the page stretches it to
  the view (`Renderer.sizeLayers` sets its CSS size; every quad is still placed in the view's device px, so picking and the overlay are untouched), its ground at `groundShare`.
  100%, 75% and 50% are fixed; Auto (the default) steps along `LADDER`: the ground first (75%, 50% of the device pixels each way), then the scene (75%, then 50%), down to a quarter for the ground.
  It decides once a second from the frames as shown: a step down when the mean interval is over 21 ms, the page's own work is under three quarters of it (fewer pixels would not help a page busy with the
  sim) and, where the GPU timer has an answer, the GPU's time is at least half of it (a browser holding the page to 30 frames a second, a battery saver or a 30 Hz screen, with the GPU idle is not slow);
  frames slower than 120 ms are hiccups and left out, unless nearly all of a second's frames are, when the second is judged on them (a GPU that slow still steps down); a step up only after four fast
  seconds in a row (at most 17.6 ms, or the GPU busy under 35% of the interval: the rate is held down by something else), not within `wait` (6 s) of the last step down, and where the GPU timer says the
  next step's pixels fit in 11 ms; a step up followed within 4 s by a step down doubles `wait` (up to 2 minutes), so it never flickers between two steps; 1.5 s to settle after each.
  It starts at the top on a graphics card, with the ground at about one pixel per CSS pixel on a GPU in the processor (half the device's at a pixel ratio of 2), and at the scene's half with no GPU at
  all.
  The HUD, menus, text and the 2D overlay never change.
  Multisampling is asked for only on a graphics card (decided by a throwaway context before the real one): it smooths the models' edges, and on SwiftShader it was 2.3 times the frame at a pixel ratio of
  2 (321 against 149 ms at the widest zoom).
* **The performance readout** (F3, *Settings > Show the performance readout*, console `perf`; `render/perf.js`): frames a second, the mean interval between frames and the slowest in the last second, the
  page's milliseconds by stage (sim, collect, draw, copy while there was one, overlay, ui; Classic draws as it collects, so its drawing is in `collect`), the GPU's own time for the WebGL frame from a
  timer query (`render3d/gpuTimer.js`, EXT_disjoint_timer_query_webgl2, a frame or two late; `n/a` where the browser has none), draw calls, the view's size and pixel ratio, the 3D scene's size and
  scale, the ground's quality, the models' state (`ModelPass.status()`), and the GPU the browser draws with (WEBGL_debug_renderer_info; with Classic, asked of a throwaway context).
  When that GPU is a chip in the processor (`isIntegratedGpu`: Intel's UHD, Iris and HD Graphics, AMD's Radeon "Graphics" with no RX model, Adreno, Mali) it adds how to give the browser the graphics
  card on a laptop with both (Windows Settings > System > Display > Graphics).
  Every WebGL context asks for `powerPreference: 'high-performance'`, but on Windows the browser's own setting decides which GPU it uses.
* **Measured** (headless Chromium, ANGLE on D3D11, RTX 5060 Ti, 1600 x 900 CSS, Large map with the demo city, the camera panning so Low redraws too).
  Headless frames are paced by a synthetic clock, so their intervals say little about the GPU; each frame here is followed by a 1 px read of the WebGL canvas, and "GL work" is the page's render plus
  that wait for the GPU (an upper bound; the GPU timer reads 1 to 3 ms less).
  Zoom 0.5 / 1 / 2, ms a frame, before (v0.20.8 with the readout added) and after: at a pixel ratio of 1, High 5.7 / 5.7 / 5.7 and 5.5 / 6.2 / 5.9, Low 5.8 / 6.5 / 6.5 and 4.5 / 4.6 / 4.6; at 1.5, High
  8.4 / 10.6 / 10.8 and 8.5 / 10.5 / 10.9, Low 9.4 / 11.7 / 12.2 and 6.8 / 7.9 / 7.7, with the ground at half its pixels (Auto's start on a GPU in the processor) 4.7 / 4.9 / 4.5 and 4.8 / 5.0 / 4.8; at
  2, High 12.6 / 16.2 / 16.9 and 12.9 / 16.3 / 17.3, Low 14.6 / 18.6 / 19.8 and 9.8 / 11.9 / 12.6, the ground at half 5.7 / 6.4 / 6.5 and 6.1 / 6.8 / 6.7.
  The copy and the 2D passes were the 2D canvas's work, which the GPU did apart from the GL frame, so the GL work at full scale does not change; what they cost the page went from 0.1 to 0.6 ms to under
  0.1.
  The page's own stages: collect 0.4 to 1 ms, draw 0.5 to 0.8 ms.
  With the CPU slowed 4 times (DevTools' CPU throttling) at a pixel ratio of 2: High 20.1 / 20.8 / 20.4 before, 21.0 / 21.5 / 20.7 after, 12.9 / 11.3 / 10.0 with the ground at half; Low 22.1 / 23.2 /
  22.7, 17.0 / 16.5 / 16.0 and 13.2 / 11.3 / 10.4 (the page's render 5 to 9 ms of it).
  Under SwiftShader (no GPU at all, the worst case) at a pixel ratio of 2 with the ground off, a frame every 492 / 463 / 832 ms before, 169 / 152 / 336 after at full scale (no copy, no multisampling),
  72 / 55 / 171 with Auto (it settles at the scene's half).

## How textures are made (`render3d/paint/`)

Every procedural texture, the look's surfaces (`surfaces.js`) and the ground's layers (`ground/groundSurfaces.js`), is painted on the GPU, into the render targets the materials sample, as soon as its
programs are compiled: a few milliseconds of GPU time for all 34.
Nothing is painted on the CPU, kept in the browser or drawn as a stand-in: on a cold start the textures are in before the first frame.
The CPU keeps only the models' own noise (`texgen.js`: where grass grows, how a block leans) and the paving's height, read back from the GPU.

* **A recipe** (`paint/recipe.js`) is data and a little GLSL, in stages: **fields** (the height and up to three more numbers per pixel, into a float target F: masks, a stone's id, the distance to its
  joint), a separable box **blur** of F's channels (a radius each: the neighbourhood's average the cavity reads, or a low-passed height), **colour** (the albedo in sRGB, mixed as a painter mixes, and
  occlusion, roughness and metalness, or for the ground plants, from F, its blur and noises of its own; and `dec` into the ORM's alpha, for the ground its seasonal marks) and a **normal** map by Sobel
  from a mix of F's and B's channels.
  A stage's noises are named specs (`fbm()`, `ridge()`, `cells()`: cells, octaves, a seed offset, gain, stretch, `uv`, `vu` or `diag` coordinates, a warp by an earlier noise) that its code reads by
  name, a `cells()` as a `Cell` (id, f1, edge, d).
  The single source of truth for a texture's look is its recipe.
* **The toolbox** (`paint/glsl.js`): the lattice hash in 32-bit integers (as JS's `Math.imul`, so a seed gives the same stone on every GPU), periodic gradient noise, fractal noise whose every octave
  tiles, ridged noise, Voronoi cells with the true distance to their borders, a downhill-safe `sstep`, the cavity, sRGB to linear.
  A stage's noises are not called one by one: they are a uniform table evaluated in one loop (`paintNoises`), so a program holds the noise's code once.
  ANGLE on Direct3D compiles every inlined call; written call by call a recipe compiled three times slower, and compiling is what painting costs.
* **The painter** (`paint/painter.js`, one per renderer): a texture is a set of uniforms (its recipe's index, its seed, a hash of its name, its noise table, its size), not a program.
  Programs hold four recipes each (`RECIPES_A_PROGRAM`; a uniform picks one) plus one for the passes they share (the blur, the ground's height range, the Sobel): ten for the 34 textures (nine for 28
  before the ground's six site layers).
  Measured on ANGLE's D3D11, compiling the 28 side by side: 0.77 s as two programs, 0.43 s as eight, 0.75 s as 28.
  They are compiled with three's `compileAsync` (KHR_parallel_shader_compile, the page never waits on the compiler), and everything queued is then painted in one go: per texture the fields, the blur
  (two passes), for a ground layer its height's range (two reductions: the alpha is the height normalised over the layer), the albedo, the ORM and the normal, never binding a texture a pass draws into.
  Fields are float (`EXT_color_buffer_float`; half floats or bytes where a GPU has none), the outputs 8-bit as the materials read them, the albedo in an sRGB target (the hardware encodes, the mipmaps
  are made in linear light).
  A surface's targets are drawn once each and make their mipmaps then; an array target's mipmaps are made at its last layer, not at every layer.
  `painter.start()` begins compiling before the caller's task ends (the lab builds its models meanwhile).
* **The targets**: `surfaceTextures(name)` (`materials.js`) returns a surface's three 2D targets at once, at their final size (`surfaceTargets`), repeating every `metres`; `groundTextures(renderer)`
  (`ground/groundTextures.js`) the ground's three 20-layer array targets (`arrayTargets`), about 21 MB on the GPU with mipmaps and nothing in the page.
  Their pixels are undefined until painted: the lab's first frame waits for `surfacesReady()` and the ground's `ready`, the game draws the ground's sprites until then.
* **Read back**: the street's paving is a mesh displaced by the basalt's low-passed height (its blur's y), read back once with three's `readRenderTargetPixelsAsync` (a pixel buffer and a fence: the page
  does not wait for the GPU); the paving lies level until it comes, a frame or two later.
  `painter.readPixels(target, layer)` reads a target's bytes at once, for checks only (`__lab.textureReport()`, `src/dev/texReport.js`).
* **A lost context**: the painter listens to the canvas, compiles again and paints every texture again once it is restored; a target its owner freed (`painter.forget`) is left alone.
* **Measured** (RTX 5060 Ti, ANGLE on D3D11, headless Chromium at 1600 x 900, a fresh profile each time; the sandboxed iframe is `<iframe sandbox="allow-scripts">` over http, as the artifact viewer,
  where IndexedDB was blocked and every visit painted again; ms from navigation):

| | Before (CPU workers, IndexedDB) | After (GPU) |
|---|---|---|
| Lab: first frame | 4.9 to 5.0 s (sandboxed 4.8 to 4.9) | 1.19 to 1.26 s (sandboxed 1.23 to 1.26) |
| Lab: the well's textures all in | 2.2 s (sandboxed alike) | 0.87 to 0.92 s (sandboxed alike) |
| Lab: the ground's layers all in | 1.8 to 1.9 s | 0.81 to 0.87 s |
| Lab: programs at the first frame / after a tour of scenes and moods | 35 (6 of them a material compiled twice) / 45 | 32, then 10 behind it (the Ground scene, the night) / 45 |
| Lab: the first frame's own draw | 1.8 s (compiling) | 55 ms |
| Game (`?renderer=3d`): the ground's layers in, from its pass's start | 1.3 s | 1.07 to 1.12 s (the page busy 12 ms sending them) |
| Game: the 3D ground first drawn | 2.75 s (and a 55 ms stall at that draw) | 2.14 to 2.22 s (no stall) |

In the game the layers' programs are ready a few hundred milliseconds after the pass starts, but the game's own start keeps the page busy (two tasks of 0.74 and 0.37 s) and the layers are painted at
the next free moment; the ground waits on its own shader's compile (about 1.1 to 1.2 s, cut from 1.6 to 1.8 by its noise batches), not on its textures.
No main-thread task over 50 ms comes from the textures.
Under SwiftShader (the smoke test's `ground low`), painting the 14 layers takes about 1.8 s and the ground draws at 2.5 s, as before (2.8 s).

## Audio (`audio/`)

* **Sound effects** (`sfx.js`): a few oscillators or a noise burst per sound. The app suspends the audio context while the tab is hidden.
* **Starting the sound**: browsers hold audio back until a user gesture.
  `App.tryAutoplay()` creates the context at boot (and when a background tab becomes visible) if the music would be heard; where autoplay is allowed it simply runs.
  Otherwise the main menu shows the **title gate** (`ui.js` `showAudioGate`, `menus.js` `titleGate`): its click, tap or key press starts the menu music, and a short guard afterwards swallows the rest of
  that gesture (a double-click's second click, a held key's repeats) so no menu button is pressed by it.
  Unlock listens to `pointerdown`, `pointerup`, `touchend`, `click` and `keydown` (a touch only counts on its release); the context's `statechange` drops the gate whichever way the sound started.
* **Music** is generated, never recorded, in three layers:
  * `composer.js` writes the notes and nothing else (pure, deterministic for a random source, tested in node).
    A `Piece` has a mood (tempo range, meters, modes, keys, lead instrument, drum and lyre styles, the silence after it, a target length), an opening (`INTRO_STYLES`: who starts), and a form built to the
    target (a few minutes): the opening, then rounds of 4-bar sections repeated until it is long enough (A the theme, A2 moved up or down, B a higher answer, C a calmer contrast on the other pipe with a
    thinner accompaniment, an interlude for the lyre alone, A3/A4 ornamented), then an ending (battle music has none).
    A one-bar theme returns varied in the A sections; harmonies are perfect fifths under a drone; melodies move mostly by step, put chord tones on strong beats and long notes, and end phrases on the tonic
    or the fifth.
    `Piece.texture()` decides which parts play in each bar.
    `TRACKS` is the library for menu, day and night: ten named pieces, each written from a fixed seed (`seededRandom`) with its own key, tempo, meter, pipes, opening and length, so a track sounds the same
    every time; `pickTrack` chooses at random, never one of the last `TRACK_MEMORY`.
    `windDown()` ends a piece early at the end of its phrase.
    `nextBar()` returns timed events (`{ t, dur, inst, midi, vel, pan }`).
  * `instruments.js` synthesizes them: Karplus-Strong lyre (cached per note, tuned with `playbackRate`), reed pipe, pan flute, drone, frame drum, horn, sistrum, plus a generated reverb and a gentle
    high-pass.
    `Studio` holds what all pieces share; each piece plays through its own `Band` so it can fade out while the next begins.
  * `music.js` schedules bars half a second ahead on the audio clock (look-ahead scheduling: steady timing even when frames stutter).
    `nextPiece()` plays a track for moods that have them, a new piece otherwise.
    Raiders and festivals take over at once (the old piece fades out); between calm moods a track that also belongs to the new mood plays on, and one that does not winds down to its ending.
    It leaves silence between calm pieces, plays a track by name (`play`, console and music lab), and can render any mood offline (`renderMood`) for WAV export and tests.
* The app picks the mood every frame (`App.musicMood()`): raiders or Caesar's legions on the map (the same danger music), then a recent festival (`festivalDay`: within 24 days (`FESTIVAL_MUSIC_DAYS`) of
  the last one held this session, so a festival every 2 months still leaves days of ordinary music), then night (the sky's lamps) or day; the main menu has its own.
  Victory plays festival music, defeat the night music.
* Checking what you cannot hear: `tests/e2e/music.html` plays each track and each mood, and renders every mood and measures peak and loudness and each instrument's tuning; the smoke test runs
  `App.musicSelfCheck()` in the built game.

## Adding things

* **Turning a new building**: it turns by itself if its art keeps to `draw.js` (boxes, roofs, polygons through `P()`, windows, doors): check it at every turn in
  `tests/e2e/artsheet.html?turns=<its key>`.
  Things painted on one face (a sign, a frieze, an inscription) go in `decal(nu, nv, fn)` with the face's outward side as written, art drawn in raw pixels about its middle only suits a building in
  `SAME_EVERY_WAY`, and a building whose facing the world decides gets a `turnRule()` reason (`sim/construction.js`).
  `tests/turn.test.mjs` draws it at every turn.
* **A new building**: add an entry to `data/buildings.js` (pick an existing `kind` if possible; `name` is the Latin name every message and panel uses, `en` the English one shown with it in the build
  menu, its tooltip and the panel title through `fullName`, and `PLURALS` its Latin plural for counted messages), add an art function in `render/buildingArt.js` (`ART` map, and a height in `HEIGHT`; the
  fishing buildings' art is in `render/waterArt.js`, the hippodrome's and chariot maker's in `render/hippodromeArt.js`), unlock it in `data/scenarios.js` (missions 5 and 6 list every building but the
  hippodrome's: a new building joins them unless it is held back).
  If it needs new behavior, add a case in `Game.updateBuilding()` and a module in `sim/`.
  Draw windows and doors with `windows()` / `door()` and they light up at night by themselves; torches go in `TORCHES` (`render/lighting.js`), flags in `FLAG_SPECS` (drawn with `flagPoles()`).
  Check the result in `tests/e2e/artsheet.html` and `tests/e2e/render.html` (`time=0.8` for night, `ladder=1` for a home of every level beside the city).
* **A new walker**: `data/walkers.js` + an effect case in `sim/services.js` (roamers) or a state in `sim/walkers.js` `onPathEnd()` (criminals: `sim/crime.js`, their waits end in `criminalAfterWait()`),
  words in `ui/walkerTalk.js`, a look in `render/walkerArt.js`.
* **A new house need**: add the field to `HOUSE_TIERS` (and its default in `L()`), measure it in `evaluateHouse()`, check it in `checkNeeds()`, explain it in `describeNeed()` (`ui/infoPanel.js`) and
  `tierNeeds()` (`ui/advisors.js`).
* **A new trade partner**: `TRADE_PARTNERS` in `data/scenarios.js` (`route: 'land' | 'sea'`, `pos: at(lon, lat)` where the city really is, `color` for its sails, caravans and dot), and a road or lane
  from its city into the network (`ROADS` or `LANES` in `data/empireRoutes.js`; or, to keep the Etruscan coast's way exact, a chain in `ROUTES_LL`, `data/empireGeo.js`): roads over land, lanes over
  water, which `tests/empire.test.mjs` and `tests/sites.test.mjs` check from every site, and which must not shorten any Etruscan route.
  A new site goes in `SITES` (`data/sites.js`) with roads or lanes joining it.
  Only give sea partners to scenarios whose maps have navigable water.
  A partner's yearly purchases for one mission go in the scenario's `demand` and `demandChanges` (on `DEMAND_TIERS`, `sim/tradeDemand.js`), never in its table, so other missions keep theirs; a small
  island city needs its island in `ISLANDS_LL` (Delos is drawn a little bigger than life).
* **A new soldier type**: `data/units.js`, a fort in `data/buildings.js` (`kind: 'fort'`, `unit`), a `RECRUIT_COST` in `data/goods.js`, art in `render/militaryArt.js`.
  A new enemy kind: `data/units.js` (side `enemy`, its `siege`), a look of its own in `render/militaryArt.js` (`tests/peoples.test.mjs` checks every land unit draws, each kind differently), and a place
  in a people's `mix`.
  A new people: `PEOPLES` in `data/peoples.js` (shares adding to 100, a `target`, `breaks`), and the missions or sites it raids (`PEOPLE_BY_MISSION`, `PEOPLE_BY_SITE`).
  A new ship: `naval: true` in `data/units.js`, its behavior in `sim/navy.js`, its art in `render/shipArt.js`.
* **Balance**: `config.js` first (difficulty levers: `data/difficulty.js`).
  Then `npm run sim -- --years 5` (add `--difficulty insane`, `--raids occasional --garrison`, `--size 256`) to see the effect without playing.
* **A new map size**: add it to `MAP_SIZES` and `MAP_SIZE_NOTES` (`world/mapgen.js`) and to the `map=` flag list in `core/debug.js`.
  `GameMap` allows up to 256x256 (paths in saves are packed as 16-bit indices).

## Testing

* `npm test`: about 1,400 node:test tests (the count is in the roadmap's latest release entry): `tests/texpaint.test.mjs` (every texture recipe packs into the noise table; the painter: four recipes a
  program, a texture's passes in order never reading what they draw into, an array's mipmaps made once, a restored context painted again, the ground's arrays not ready until it is; the materials' one
  program key), `tests/render3d.test.mjs` (the WebGL renderer's camera lands every point on the 2D camera's pixel at every zoom, turn and pixel ratio; one depth for sprites and models, a walker in front
  of a tall model in front of it at every height; every model (the well, the fountain's four looks, frozen too) inside its tile at every turn and level of detail, turning as art turns and rising out of
  the ground; a kit keeping every triangle, a part a material; a fountain's state showing its stream, puddle and icicles; the fountain's look from its neighbourhood and its margin against flicker; the
  level of detail by a tile's size on the screen; whole-pixel sprites and seamless stretched strips; live-art boxes holding the measured art; the sprite cache telling `onDrop`; the `renderer=` flag),
  `tests/imports.test.mjs` (the module graph: no import cycle under `src`, re-exports counted as edges, and no sim module importing a re-exported name through `military.js`, `navy.js`, `battle.js`,
  `trade.js`, `market.js` or `legion.js`), `tests/games.test.mjs` (the Great Arena's city-wide 5, its performers' 52-tile round, Ludi and Circenses held, refused and cooling down, the lift fading,
  saves), `tests/marble.test.mjs` (marble taken at placement or refused with nothing taken, given back by undo, the hippodrome charged once, the top homes needing it and falling back without it, every
  mission having a source, the save upgrade), `tests/military.test.mjs` and `tests/view.test.mjs` (units and off-road walkers stepping aside from a building or wall placed over them, men standing at a
  rally point still reaching their spots by it, a man of Rome left on a new gate; a fort's men at rest in its yard, each on his spot well inside the walls, in and out only between its door tile and its
  gate at every turn of the fort, called out to their posts by a raid or a wolf within 12 tiles and back in after it, not in and out by turns as a wolf roams about the line, turning at once when they
  stand to or down halfway, nobody fighting from the yard, never stranded with the gate built over, walled into a pocket or every side shut, an older save's men walking in, a man of an older save on his
  way to a distant battle leaving by the gate, no raider picking a man inside and no thief caught through the wall; a figure hidden by a building only where one of its strips drawn after him is opaque,
  at every view turn and zoom, with no pixel read while drawing, and a soldier in the yard drawn after the fort and clicked there); `tests/gardens.test.mjs` (gardens and statues: the Topiaria and its
  gardener; care full for a month, then a step every 20 days to 25% and never below; a gardener within 2 tiles restoring it, and one walking his road; desirability ring by ring and marked for a new pass
  only on a step; no fading where the mission has no yard; plazas, the arch, the residences and the Oracle never fading; the difficulty lever; the v24 save upgrade, a round trip and a hand-edited step;
  the capacity model's yards; the overlay, the panel's words and the untended sprite), `tests/natives.test.mjs` (native villages: 2 or 3 in Mutina and Luna, away from the road, off the meadow, angry at
  the start, none elsewhere; the sandbox only when asked, with the map, the road and the game's stream unchanged; a building on angry land starting an attack and one off it, a road or the mission post
  not; the villagers tearing it down, then going home; the missionary's calm within 4 tiles, its wearing off at 100 and a calmed meeting place ending an attack; soldiers fighting villagers only while
  they attack; the trader's 3 loads above the keep level at the cheapest price, none without a staffed post or from an angry village; no clearing; the overlay's land; saves; the missionary as a roamer
  and raiders passing villages by; villages never idle or a problem); `tests/fame.test.mjs` (the Hall of Fame: the worked example's 452, the caps on people and pace, the difficulty multiplying the base
  but not the battles and raids; the ten best wins in order, one a mission, ties keeping the older ahead, a lower replay changing nothing; the career with the Caesar bonus; storage read back the same
  and junk as an empty hall; a campaign game's win, and none for the sandbox); `tests/bridges.test.mjs` (the ship bridge at 100 Dn a tile and 3 tiles of water at least, the low bridge at 40 and 1,
  unlocked with the ship bridge; a merchant ship's route under a ship bridge and none past a low bridge, the navigable and fishing water split there and whole again when it is cleared or undone; the
  placing warning for a dock cut off from the sea and a wharf cut off from its fishing grounds, and their panels' line; no low bridge on the sea entry, over a boat or into a ship bridge; a merchant
  ship, a fishing boat and a raider ship under way when one goes up, each stopping short of it; saves with and without the layer; the art on both axes at every height a ramp gives it; walkers on the
  ship bridge's ramps and deck on both axes at every view turn, standing on exactly what is drawn (the deck's heights as the view orders them, a ramp's foot on the bank), ships before the deck and
  people after it, the masts measured from the ships' own art against the deck's height; a foot at a junction met at road level, a roadblock on the bank (the ramp starts at the water), a run that turns
  on the water staying up (or coming down where its road leaves sideways onto a bank), a ship's mast cut under a ramp, two bridges side by side keeping their way, the low bridge's short ramps);
  `tests/autoPause.test.mjs` (the six switches and their defaults, older or broken stored settings, each switch stopping for its own kinds and no other, and the sim's labels: a fire that breaks out or a
  riot's but not one spreading or set by raiders or legions, a collapse from neglect but not a raid's, of a raid's staged warnings only the scouts' report (by land and by sea), the raid by land and the
  raider ships, Caesar's legions setting out and arriving, the Emperor's request, the call for troops, an outbreak of disease but not the month's sum); `tests/cycle.test.mjs` (idle as the panel's red
  and amber status but not understaffing alone, homes and a hippodrome's sections never stops, previous / next of a kind by id wrapping both ways, next idle of a kind from any of them, the tour of every
  idle building kind by kind, the I key going on from the open panel or else the one shown last, and that cycling changes nothing in the city); `tests/tradeSwitches.test.mjs` (trade by partner: every
  switch on by default and stored only while off; a caravan from a buyer switched off buying none while another buyer still does; a seller switched off bringing none and the trade log naming what each
  visit sold and bought; the global mode still the master both ways; a ship's manifest leaving out switched-off goods and one switched off mid-stay landing and loading nothing more, its cargo no longer
  counted as on its way; lot by lot at a moored ship, nothing handed over from the quay, a worker reaching the warehouse after the switch taking nothing and letting go of its claim, a lot brought back
  after it staying the city's and unpaid; a switched-off ship's horses holding no room at the ranches; a partner with every switch off sending nobody while its wait runs on, and off the empire map; a
  busy route's pace counting only goods switched on; wine sources and the horses warning counting only sellers switched on; the Goods table's count; saves, a version 20 save loading with every switch
  on); `tests/events.test.mjs` (the table's 26 of 128 entries and its odds, the difficulty scaling the whole table, every mission entry a real mission with real goods and its scheduled years within its
  planned ones; Rome's wage stopping at 36 and at the floor of 12 and what the mood reads; a drawn event happening once switched on and cooling down, 12 months for wages, 36 on Easy and 12 on Insane,
  and nothing when switched off by the setup, the mission or the URL flag, or when it cannot happen; the sandbox's switch per event: one unticked never drawn in 1,500 months while the others come
  exactly as often as with all on, none ticked drawing nothing, every one ticked giving the same four years of events as before the switches, the list saved and loaded, and a v23 save's one switch
  becoming all or none; the URL flag's and the sim's `events` option; a land disruption's 48 days with the visits lost, not saved up, and the Martius-to-Iunius example; a sea one needing a staffed
  Emporium, sandstorms in the desert; Neptune sinking a ship under sail but not a moored one and stopping ships for 80 days; bad water's drops; the oldest mine or clay pit to rubble with a message at
  it; a new Caesar's favor 50 in its month; Figlina's pottery 20% dearer both ways from its month with its news; a medium quake's tries and days, rock with nothing on it, the Imperial road whole and its
  messages; the road from entry to exit holding through six quakes; desirability after each day of a quake the same as a loaded game's; the cracks' leanings; the same quake from the same seed and after
  a save mid-quake; no quake without a city; wolves' dens holding through a large quake; Puteoli's in its month and none with the flag; the gladiators' revolt in its month only where a school works,
  called off for good otherwise; saves with and without the events' state; the game's random stream untouched; the sandbox switch kept in a save); `tests/prices.test.mjs` (distance factors for the
  nearest, the farthest and a middle partner by route length, one partner at base, both ways dearer at a far partner, no partner paying more for a good than another charges the same year, every trading
  mission's market of 2 to 4 goods and none in the sandbox, Cosa's wine and the desert's timber worked, the year drift at 1 in the first year, bounded, centred on 1, seeded and never touching the game's
  random stream, prices the same after a save and load and the New Year news naming the biggest moves, a far caravan's payments both ways and its imports only as far as the treasury pays at its own
  price, and the panels' words); `tests/sites.test.mjs` (every mission's site, every site on land and by the water or up a river, every frontier over land, the Etruscan coast's twelve routes reproduced
  point for point, every road over land and lane over water, trips near and far, the round-trip floor and the busy rule after it, the old intervals kept at the Etruscan coast, only the far routes
  changed and every mission route carrying its year, the first trader after its trip, a traveler held on an Insane winter day, battle marches from each site, curve and all, Corduba's 3 months to Italica
  and its briefing saying so, the legions' road, the star and a click beside Capua, raiders and legions drawn beside the province on land, saves);  `tests/demand.test.mjs` (the missions with no demand
  of their own buying from the partners' tables all mission long at their usual pace, a mission's own tiers and a change in its year in a month from Martius to October drawn from the seed, two changes
  of one good taking effect by their months whatever their order in the list, a stopped good no longer bought by caravans and a demanded one asked for, the news in the change's month, once, a save made
  before a change getting it on time, busy routes coming more often in proportion, a land route raised to 6,000 a year carrying more than the usual pace could in a full simulation, and the empire map
  showing a busy route's trader over no more than its shortest interval), `tests/prefectFight.test.mjs` (prefects against raiders and legionaries: a fight within 2 tiles and none at 6, none across water
  nor with a fleeing warband or a halted legion, a blow every cooldown ticks, fires first, the leash and back to his rounds, the enemy striking back and killing him, the prefecture's delay before the
  next, one message for several falling, kills counting for the raid and the legion, ships out of reach, his panel, a save made mid-fight, and a 10-raider raid still doing real damage to a town with
  prefectures and no soldiers), `tests/hostile.test.mjs` (one rule for whom Rome fights: soldiers, watchtowers and prefects take on wild animals always and villagers only while their village attacks; a
  hostile that is no raider dying is no soldier lost), `tests/peoples.test.mjs` (each new kind of warrior and its stats, their order against a legionary the original's, every people's mix and each
  mission's and site's people, the sandbox generic unless asked, the mix rolled in its shares, a warband's size held to the generic band's strength, breaking at the people's losses, Ligurians passing a
  nearer home for a granary, a people's slingers at walkers in a city with few soldiers, an elephant's hide, the people in messages, every land unit drawing at both facings with a look of its own, the
  people kept by a save and an older save's raid kept generic, a named people's raid by sea carrying its own warriors), `tests/revolt.test.mjs` (no school no revolt, gladiators and the entertainers of
  gladiator shows turning and new ones as they set out, rebels breaking buildings and holding up peace, the end month and their flight, a prefect fighting a rebel and letting one in flight go, what
  rebels wreck recorded and counted as theirs, a save), `tests/wildlife.test.mjs` (which maps have wolves, dens deep in the woods far from the entry on a stream of their own, a walker set upon and
  killed in 5, 4 or 3 bites by difficulty, a walker far off left alone and a fed pack resting, a pack growing back while one wolf lives and gone with the last, a deployed legionary clearing a pack
  bitten back, a prefect fighting a wolf, packs moving on together a few days after they gather and away from the city, wolves no enemy in the province, packs kept by a save and none in an older one),,,
  `tests/recall.test.mjs` (no new men while deployed: a deployed fort or one with men away takes no recruits and the barracks says why, a recruit already on his way still joins, recruiting resumes once
  recalled and home, the same for a Naval Station and the Navalia; the recall from a distant battle: the rider's months, the spec's worked example from order to home, a recall before the battle leaving
  the rest too weak and everyone recalled fought as nobody sent, a rider too late, one in the battle's own month in time, men still in the province turning at once and walking home from where they are,
  a station's recall in liburnians, the rider and the recalled troops on the empire map, a fort lost with a rider out, saves with a rider out and from version 16; no clearing, panel demolition or undo
  of a fort or station with men or ships away, on the road out, there or coming home, the refusal at the click when they left after the preview keeping the last undo, and raiders still bringing one
  down), `tests/shore.test.mjs` (waterside buildings out over the water: one row of a 2x2 and two of a 3x3 on the water, facing it in the placement preview, once placed and after a load; refused wholly
  on land at the edge, a row too far out, wholly on the water, on a bend, a bridge or a pond, with no water past the front, over the sea entry, a fishing ground, a boat or another's berth, or closing a
  channel; the water under them closed to merchant ships, warships and fishing boats, the berth just past the front, a ship under way going round a pier built across its course; open water again, with
  no rubble or flames on it, when one is demolished, burned or undone; its road beside its shore row only; a save keeping the water closed; one wholly on land in an older (version 29) save standing,
  facing, berthing and drawn as before), `tests/campaign.test.mjs` also checks every mission has a spot for each waterside building it unlocks, `tests/names.test.mjs` (the buildings' Latin names: every
  building and tool with a Latin and an English name, Clear Land alone in English; no two buildings sharing a Latin name; the type keys unchanged; `fullName` for the panel title and tooltips; a Latin
  plural for every building; a fire's message and its ruins in Latin), `tests/warnings.test.mjs` (the staged warnings before a raid and the legions' reminders: the rumour at 6 months, the scouts at 3
  and a month away at 1, once each and in order, with the real counts, `warn` and drawing nothing but the scouts' stage; the stages naming the side and size the scouts fixed; a raid dated inside a
  stage's lead skipping the stages past (5 months: the rumour says 5; 3: straight to the scouts; 1: the scouts, then the raid); the drift after a rumour and the rumour again; a hamlet told nothing; a
  console raid and raids switched off resetting the stage; by sea the landing found again a month out, corrected when it moved, and no shore saying overland (and coming overland); the legions halfway at
  96 days and a month away at 16 with each difficulty's favor bands, a march whose favor recovers, one found already near telling only the latest; a raid and the legions side by side; a save between
  stages telling nothing again and a version 14 save loading with the stages past counted as told, nothing on load and nothing late; message clicks opening the empire map or gliding),
  `tests/legion.test.mjs` (Caesar's legions: the warning at favor 10 and its countdown, every countdown announced and none while one is pending, the march that cannot be called off, the sizes per attack
  and difficulty, the imperial legionary's numbers and no difficulty scaling, arrival at the entrance in companies, the target order (residence, best homes, anything) and an army breaking the residence,
  the favor bands per difficulty sending it home or halting it (first year only), +10 only for an army destroyed, a retreating army walking out, a raid and the legions at once with their own counts, no
  recall at favor 0, the overrun rule and the population peak, a sandbox never lost, the words and the empire map; from review: a walled-in entrance torn open, a soldier out of reach left alone and the
  two-year backstop, arrows at legionaries outliving a raid's end, the defeat screen's tip), `tests/battle.test.mjs` (distant battles: the threatened cities on land with their ways over land or sea, the
  sandbox drawing only the third century's four, a scheduled request in its year and a month from the seed and the next dropped while one is on, the sandbox's rare requests from year 3, only to a city
  with soldiers (or ships, for a city by the sea), and none without raids, the strength sum with trained men and with liburnians on a sea route but not a land route, sending once with the places kept,
  the march from the spec's late-but-in-time and too-late examples, the losses table, a battle won (+25, an arch, a quarter lost, the rest home), too weak, too late, nobody sent starting Caesar's march,
  the whole way in a running game, the empire map; triumphal arches: free and 3x3 with falling rings, built only across a straight road which runs on under it, turned with a north-south road, one per
  win and the right back when lost, its road left clear when it falls, no plaza or roadblock under it; a lost fort's men away released and unpaid; the service note's reasons; saves: a battle, troops
  away and a legion marching kept, a real version 13 save at favor 0 and a version 11 save upgraded), `tests/governor.test.mjs` (the rank table and one rank per step; the salary paid into savings on its
  own ledger line, never into debt, stopped after victory; the yearly rule from the spec's worked examples, a rate above the rank refused with its reason; a save drawing above the rank brought down on
  load (salaryWithinRank), the excess since New Year back to the treasury and no favor lost, no thanks for a salary the treasury could not pay, a damaged campaign record replaced; the outlook; gifts
  from savings with their prices and diminishing returns, refused when they would please no more, the count reset a year after the last; donations not counted as profit; savings carried and replayed
  across missions; the three residences, their unlocks, one at a time, their servants (desirability as far as they are staffed, and worked out again when the staff changes), their desirability rings and
  the rioters' first target; saves, a real version 11 save included; the words), `tests/training.test.mjs` (the Military Academy, the Portus and large temples: the spec's numbers and the unlocks; a
  recruit training a month at the academy (not trained as he sets out or arrives) with his place in the fort held and both panels saying so, at the academy nearest his fort and only one at full staff,
  paused while it is short of staff and resumed where it stopped, on untrained after waiting too long, untrained if it is demolished on the way or while he trains; untrained men at rest going to train
  one at a time and never the last man, back in the yard trained, none for a trained garrison, an academy short of staff or no road, called back by a raid (fighting the raider at hand), a wolf by the
  fort or a deployment, none during a raid, a month before one, while deployed or with men away, taken along to a distant battle untrained, home untrained when the academy is demolished or keeps them
  waiting, ships at their berths taking turns at the Portus, a trip mid-training surviving a save and a version 27 save sending a soldier's old trip home, a trip timed by the way there on foot, a
  given-up trip and a fort with no way on foot holding off the next for TRIP_RETRY_DAYS, a far Portus given time for the row and a late trip given up, a recruit lost after the academy not counted, a
  blocked legionary not in close order; damage with and without training, holding position and not, and a trained legion fort losing fewer men to the same warband; a trained crew's speed, ram and
  defense; the battle strength helper; the Portus's water rule, a new liburnian rowing past it trained and ships at rest staying at their berths, a new ship moored 8 days at the Portus, paused while it
  is short of staff (not for ever), past the trip's time limit, and called home untrained by a raid; a large temple counting as two and its priest; the panels' words; saves, a recruit mid-training and
  versions 14 and 11 included), `tests/navy.test.mjs` (sea raids and the fleet: about a third by sea, decided by the seed and the raid number alone; never with the switch off or without water from the
  sea; a raid by land drawing exactly what it did; the landing; raider ships sailing in, landing, waiting and leaving; fire pots sinking a boat and hurting a building, never more than a ship's pots and
  never a reason for plunder; the Navalia's materials, its 30 days and its carts; four berths a station; deploying and recalling a squadron; a liburnian beating one raider ship and five beating one
  liburnian; a lost station's ships; a raid broken at sea; the unlocks against the missions' water and raids; saves, version 10 included; the switch, which never brings sea raids to a mission raided
  only by land (Corduba, Narbo Martius); and three found in review: a squadron sent all over a river never rowing onto a bank's corner, a ship from a lost station taking a free berth, a navalia on other
  water taking no materials), `tests/cloth.test.mjs` (the cloth industry: its data and placement, the guards that keep a city without it as before (no market buyer's try spent on clothing nobody stores,
  no request from the Emperor for a cloth good the city cannot make), flax to linen to clothing to a warehouse with no flax or linen stored on the way, a warehouse forwarding linen, the flax farm's
  Insane winter, clothing from the Insula up and nowhere below, an Insula falling back without it, a Tenement moving up only with it, market buyers fetching it and vendors selling it only to homes that
  want it, the missions that unlock it and the partners that trade it, the capacity model planning the chain three steps deep, its art, the demo builder, a version 9 save), `tests/coverage.test.mjs`
  (the Health, Education and Entertainment advisors: the twelve coverage words, reach and the needs each kind of building meets (a hospital serving a home that needs only some care, a library one that
  needs only a school or a library, academy demand counted), Colonia's venue seats behind the base, the venue most in need of performers, each advisor's advice and its order, the Overview's health and
  crime lines, figures that agree with the sim's own counts in a running city, reading changing nothing), `tests/water.test.mjs` (fishing grounds from the terrain: deterministic, no random draws, the
  same after a load, ponds and waters left without a ground taking no shipyard; placement; a boat in 16 days and one spare; the nearest wharf on the same water getting it; the 4-day trip and its 100
  fish; the boat waiting at two catches and never sailing unstaffed; boats sinking with their wharf or yard and with Neptune; fishing in an Insane winter; timber for the boats: 100 a boat used at launch
  and logged, the 200 cap, no progress without a whole lot and none lost, two boats from 200, the walker cap keeping progress and timber, Neptune's boats replaced only as timber comes, carts from a
  warehouse in the workshops' tier up to 200 counting loads on their way, the panel's, wharf's and Production advisor's words with and without a partner selling timber, the placement warning, and a
  version 15 save; the four guards; unlocks; a version 7 save; boats in saves), `tests/hippodrome.test.mjs` (three linked sections, one per city, road access by any section, demolish, undo, fire and
  rebuild of the whole, its risk drawing prefects and engineers past any section, the chariot maker's teams and the first-races message, the charioteer, no races no seats, the base up to 26, 116 at
  most, prosperity +2, saves, fish reaching homes; turned: north-south at turns 1 and 3 and each section where its turn puts it, the preview the same, a road beside any section, a spot that fits only
  along x refused, demolish, undo, fire and Rebuild the same way round, saves, the races' track points on the section that draws them, the ghost drawn back to front at every turn, a hand-edited save
  whose sections disagree lying the main's way, and a team booking races at a north-south one), `tests/turn.test.mjs` (turned art: four quarter turns come back round and turn 1 is clockwise on the
  screen; every building and home level, blocks of four and states, at every turn, drawing the same units as at turn 0 and inside its sprite's box; turn 0 drawn straight, through no recorder; a box
  behind another after the turn painted first, a door turned away drawn under its walls and never lit, a chimney staying on its roof; flags turning with their building and the colosseum's staying; round
  and symmetric buildings the same at every turn; the sort keeping drawing order and breaking cycles; a turned warehouse's crates painted with only the walls that cover them, the walls recorded once; a
  round building's torches staying put), `tests/rotate.test.mjs` (placing turned: the plan's turn on every item and on the building; waterside buildings and the arch at 0 with their reasons, tools not
  turning; R turning the ghost, four presses round again, the turn kept for the next of the kind, R with nothing in hand the Road tool; after R the build panel redrawn first, then the turned plan in it;
  R on a dock and the arch saying why; the sprite key's `:t{turn}` and turn 0 keys unchanged; saves, a version 21 save at turn 0 and a broken turn 0; rubble keeping the turn for Rebuild, also after a
  save, and an undone rebuild leaving it; homes painted turned, and the lots a turned home falls back to; a building held by a road on one side only turned to face it (every side, three sizes) and
  placed so, roads on two sides, none or past a corner leaving the turn in hand, homes, round buildings, the arch and docks never turned to a road, the doors lit at each turn putting every door on the
  front, R taking over a quarter turn on from the ghost until another tool is picked, the Turn button pressed off the map turning on from the last ghost, a clear preview planned again when a fort's men
  come home), `tests/storage.test.mjs` (granary and warehouse orders: defaults and cycling, Refuse and Empty stopping deliveries but not markets, exports or the Emperor, Get still taking deliveries,
  warehouse Get keeping 5 to 8 loads from the best source, granary Get filling up and leaving the last load, no Get between two Get buildings, half staffing, one cart at a time, no load lost on return
  or when the road home is cut, the granary floor checked again on arrival, the walker limit, a caravan passing over an emptying warehouse, Empty skipping a good with nowhere to go, the panel's words, a
  version 6 save), `tests/horses.test.mjs` (horses live at the Horse Ranch: no warehouse place, order or cart for them; a ranch keeping its horses until a barracks needs them and its groom leading them
  straight there; 8 in the stables and no foal into a full ranch or into room an import has claimed; horses bought by sea going to a ranch with room, none without a ranch or into full stables; horses
  sold by a caravan and by a ship taken from the ranches; the city's stock, the Production advisor and the Emperor counting and taking the ranches' horses; a real version 16 save with horses in a
  warehouse moving them to the ranch and the rest following when it has room; from review: a sea import in several lots all landing at a far, empty ranch (a dock worker on his way not counted twice), an
  older save's carts still on the road losing no horses and writing no NaN, the Emperor asking for horses only while a ranch stands and in whole horses its stables can hold, a groom's horses past the
  cap going on to another ranch, the Trade advisor's warning only with horses on Import from an open route, the Dock naming the Equaria for horses stuck on its quay), `tests/dock.test.mjs` (a ship's
  stay at the dock, on a straight road with the clock driven by hand: dock workers by staffing, a full exchange's length at 5 and 10 road tiles, odd lots and a one-worker dock, payment as imports land
  and as exports go aboard at a far partner's own prices (and the crane landing only what the treasury pays at them), claims keeping a good at its export level for one ship and for two at once, a ship
  with nothing to trade sailing at once, the 48-day limit and the trip a worker will not start, a Dock losing its staff or demolished mid-visit with no goods lost, quotas and the per-visit limit (a
  partner that bought its year's worth meanwhile wanting no more), import levels counting what other ships and dock workers are bringing, a wagon still feeding a workshop with room for less, storage
  orders for imports and none for exports, the panels' words, a real version 7 save with a ship moored and wine on the quay, and a version 8 save made mid-visit playing on exactly as the city it came
  from), `tests/gods.test.mjs` (the five gods' temples and unlocks; Mercury's food for the emptiest working granary that takes food, his wrath on the fullest storehouse and its fire when angered again;
  Venus's lift to every home and the city mood and its fading, her capped home moods, and the disease risk of her second wrath where disease is on; the first two missions sparing the harder wraths; a
  real version 6 save with Jupiter and Vesta loading under the new names; no source file naming the old gods), `tests/sim.test.mjs` (core city, loans from Rome, a Cottage town paying its way, the level
  3 demo city's water, the buildings that never burn or collapse, workshops burning and collapsing at one pace), `tests/disease.test.mjs` (the health score and what lowers it, disease risk growing by
  crowding, lever and hospital and a physician resetting it, the outbreak roll, deaths with and without a hospital, spreading once a day per neighbor, sick homes neither moving up nor taking settlers, a
  medicus sending a physician and one on his rounds called over first, no disease below 200 people or in the first two missions, city health, grouped messages, the Health and Problems overlays, the sick
  sprite key, walker talk, saves of versions 6, 5 and 4), `tests/crime.test.mjs` (home mood, the crime chance and the home it picks, protesters, thefts and their cap, a prefect catching and hunting a
  thief (and keeping to his patrol when he cannot reach one), police cover, a fire pulling a prefect off a chase, thefts capped by the treasury, families keeping their record through splits and joins
  and a new family starting afresh, riots with their mob and a target it can reach, rioters giving up on time, peace and what crime costs in it on each difficulty, the crime overlay's words, saves of
  both versions), `tests/production.test.mjs` (the goods book, the Problems overlay and what a mission can give, the Production advisor's bottlenecks, homes with food, a well far from any road raising
  no warning and no risk column, a home's tax line), `tests/walkers.test.mjs` (roamers choosing streets with buildings over empty road; prefects and engineers drawn to the street closest to disaster;
  priests, teachers, barbers and tax collectors drawn to the street whose homes have lost their visit (about 98% of turns, a half-run-down street weighing 21:1) and a priest of another god not; a market
  vendor drawn to low pantries only in what his market has, his need the share of food his visit would hand over; the need seen past the next junction, faded with distance, hidden by a roadblock that
  stops the walker, and none from homes beyond 13 tiles of his building, measured centre to centre; prefects, priests, tax collectors and barbers setting out as the last one heads home and a school
  waiting for its teacher; roadblocks: placing, clearing, saving, who they stop; picking a walker with a click, what walkers say), `tests/branches.test.mjs` (the campaign's branches: two provinces at
  every step from 3 to 10 with one rank, start year and funds, the lookups by id, a military province's raids, forts and call for troops against a peaceful one's none and higher goals at every step
  (more people than its military partner), a favor goal for every province from step 3 that never falls along a track, Firmum's legion-only unlocks and land-locked map, the steps 3 to 5 provinces
  fitting their jobs (Firmum paced by peace, Paestum and Beneventum at 85 to 90% of their ceilings), the late siblings at 80 to 92% of their ceilings, paced by the people and with demand on the
  original's tiers, one rank a step and Caesar after step 10, the spec's worked examples for what a record of wins opens (an old record included), the cards after a win and the choice after a loss,
  savings for both missions of the next step and the sibling fallback, ranks, and a save of each new mission loading back as itself, and a mission in progress taking today's goals and a partner gained
  since), `tests/campaign.test.mjs` (the missions' pace, each step no shorter than the shortest of the step before, goals within reach of each mission's buildings, the Curia from mission 2 on,
  population goals within what a sensibly built city of each mission's buildings employs and its map holds, the capacity model worked through: a town of Huts, the villa quarter (5% of Urbs Magna's 8,000
  in Villas, its plebeians alone counted as workers, missions 1 to 3 with none and their ceilings unchanged), food by the kinds eaten, docks by ship traffic and the demand in force at a mission's pace,
  mission 1 built with its own buildings and sized to its jobs being won, the pace model's settlers against the game's, every mission with a shipyard having the timber yard, woods for one and shore for
  the shipyard, the last step's maps (192 to 256 tiles, 10,000 people or more, fields, woods and rock whose middles lie 70 tiles apart or more, no place within `LABOR_RANGE` tiles of a tenth of all
  three, the road crossing edge to edge, Narbo Martius's land on three edges or more) and the map regions only where a mission asks, with the water unchanged), `tests/housing.test.mjs` (the 20-level
  housing ladder: moving up and falling back, blocks, growing and splitting with people and goods conserved, food and goods, entertainment, wine sources), `tests/military.test.mjs` (supply chains,
  recruiting, raids on defended and undefended cities, a garrison deployed against a raid by `commandGarrison`; a fort at rest holding its ground against raiders and Caesar's men 6 tiles off but
  fighting one at its post, an archer shooting only from his post, the ranks fighting as one, a man answering a slinger and letting him go, a deployed fort still going out; towers, walls and gates,
  saves; the raiders' field crossing a map of forest with a few pushes a tile, its costs rounded as stored) and `tests/trade.test.mjs` drive the real sim through the public construction API;
  `tests/ruins.test.mjs` (rubble remembering what fell, for every cause, across a footprint, cleared tile by tile, back on undo, in saves, and version 6 saves without records), `tests/roads.test.mjs`
  (the edge tiles a road would serve, corners left out; roads and aqueducts crossing only at right angles, straight through; the plan's no-road flag and warning for buildings and homes; the one-time
  message after 8 days, none when a road touches or arrives in time); `tests/save.test.mjs` covers the save packing, refusing saves from before version 4, and an Uber save; `tests/sandbox.test.mjs` the
  difficulty levers (up to Insane, campaign included; Insane farms resting through a real game year, Ceres, the winter notices) and Uber maps with mule-riding settlers; `tests/empire.test.mjs` the
  empire map (a caravan closing in day by day and gliding within the day, a caravan due after its trip, a far route's first trader setting out from its city the day the route opens, ships only where
  ships can come, a scouted warband over its last three months and the raid that follows, a rumoured one at the frontier with no number moving to its side when scouted, the readout's words, what a click
  finds, no state changed by reading it; the geography: the projection, real places on the right side of the water, every city on land and every port by the sea, every road over land and every sea lane
  over water from every province, warbands on land when they come by land and at sea when by sea, all the way in, from every province and every side, a near partner's first trader shown over its week; a
  name with no free side placed where it covers least of the others); `tests/input.test.mjs` edge scrolling (a fresh map holds still until the mouse really moves) and the view keys (Q and ] clockwise,
  Shift+Q and [ back, the hover and a drag's far end following the map under a still cursor, scrolling the screen's); `tests/view.test.mjs` the view turn (map and view coordinates at every turn on a map
  that is not square, turn 1 clockwise on the screen, the tile under a screen point and back, the camera keeping its middle tile and its bounds, the turn in the camera state and none in an older save, a
  game attached unturned; depth: two buildings, a walker and a building, ghosts and a bridge deck each way round at the turns that put one behind the other; road, shore, wall, aqueduct and blend masks
  turned against the same map turned for real; picking a building's tile and a walker at every turn and a building in front hiding a walker; sprite keys with the art turn, the building's own plus the
  view's; units and missiles facing the way they go; the races, the map gate's pillars; turning changing nothing in the sim; the minimap's picture and clicks at every turn); `tests/render.test.mjs`
  covers the camera, sprite cache, the five temples told apart (a large temple in its own god's colors), the new military buildings drawing, and the altar flame on its altar, sky, seasons, weather (snow
  only in winter, spring the rainy season, new weather each season), snow cover and its sprite keys, the prepare-then-swap sprite cache, map gate placement, terrain blending, which water is hinted under
  which tool (fountain water over the pipes while a fountain is placed, an edge that reads over roofs), the meadow hinted under every farm tool, and carts (what a cart holds by its sender, the load as 1
  to 4 items, cargo art for every good, a cheap draw mirrored in both facings); `tests/trade.test.mjs` also checks a caravan leaving with packs of what it bought, and a ship that finds every Emporium
  taken waiting offshore with the notice that says so; `tests/music.test.mjs` the composer and the track library.
* `npm run test:e2e`: about 290 checks (on a browser of its own with SwiftShader WebGL, `?renderer=3d`: the look lab built and its 36 textures, painted on the GPU, each in a real material's range, the
  ground's tiling with their height in the alpha, all painted again the same after a lost context; the demo city drawn with WebGL and the well as a model, a click on the well at every view turn, a
  fountain placed and drawn as a model, picked by a click, its look following its neighbourhood and one on a walker opening their panels, a lost WebGL context handing the drawing to Classic and back,
  Settings switching back to Classic; a Great Arena built from the console and Ludi held from its panel, the cooldown and the mood breakdown's "Games"; the Statue greyed out in the build menu for want
  of marble, refused on the map and placed once marble is given; Shift+1 picking up fort I's standard and twice gliding to it; a sick home's green sign and its panel opening on the outbreak; forts of
  untrained men and a new academy sending one man of a fort at a time to train, its panel saying so; a prefecture held beside a single road laid with the mouse turning its front to it by itself, the
  build panel saying so; a Naval Station held on a coast where land lies in front of part of its water side, red and saying why; a recruit training at the Military Academy, by its corner, clicked for
  his panel; every idle soldier in his fort's yard and one clicked there; on a page of its own, the demo city with a Topiaria (Gardeners' Yard) and a garden placed from the build menu with the mouse,
  the yard's gardener walking out, a garden left untended saying so in its panel, and the Gardens and statues overlay with its legend; a sandbox with native villages: a hut's panel, the mission post in
  the Temples menu, a garden placed on angry land with its warning setting off an attack, and the Native land overlay at every view turn; the victory screen's score and place in the Hall of Fame, the
  hall from the campaign screen with the win listed and stored beside the progress, and from the main menu with the career's score; a low bridge dragged across a river with the Low Bridge tool, its tile
  panel naming it, and the view turned round it without an error, and a ship bridge dragged across it whose ramp lifts a walker set on it (none in the middle of the bank's road, a third of the deck's
  height at the water, the deck a tile on); a sandbox at Narbo Martius set to the province's own people and wolves: the setup naming the Cimbri, their raid and the packs, and a click on a wolf and on a
  warrior opening panels that name the pack and the people; the auto-pause switches in Settings, raiders arriving the only one on and the fire switch stored once ticked; a fire from the console not
  pausing; with the switch on a fire in the running game pausing it with a note that outlasts newer toasts and glides to it, the game staying paused, a second fire pausing again and Space resuming and
  the note leaving, and with it off a fire not pausing; the menu's town running after leaving a paused game; a building's panel going to the previous and next of its kind by its arrows and the comma and
  period keys, and to the next idle one, the view gliding there; I and the Production advisor's button opening idle buildings' panels; Capua's wine switch unticked on its route card, switching it off in
  the game, greying the chip and the Goods row saying "from 2 of 3 sellers", then ticked again; the Imperial advisor recalling a fort's men from the road and the empire map showing the rider; winning
  mission 2 offering Figlina and Firmum as two cards side by side, a card's briefing kept open by Escape and its Back returning to the choice, Firmum begun at the Engineer's rank, and the campaign list
  showing step 3's siblings side by side and ten steps (on a phone too, the siblings stacked within the width); Puteoli begun on its 224 map of regions at the Proconsul's rank, its victory hailing
  Caesar with no next post, and the campaign list saying so; build menu entries found by their key, not their wording: the Latin name with the English under it and both in the tooltip, a building's
  panel title with its English name after the Latin, the last item of a long build list staying under the pointer while its description fills the box below, and on a phone every build list and the
  longest panel titles fitting the width, on two lines at most; Caesar's call for troops answered from the Imperial advisor with the forts switched to Empire service and the confirmation, his legions
  named in the top bar and on the empire map with the troops on their way, and a triumphal arch picked from the build menu and placed across a road, the Governor's House (Praetorium) picked from the
  build menu and placed, the Imperial advisor's rank, savings, salary list and a gift from savings, a wharf and a hippodrome placed with their panels (and the shipyard's timber), and the cloth chain
  (Linarium, Textrinum, Taberna Vestiaria) picked from the build menu and placed with the mouse, among them); the build is opened in headless Chromium and played with real mouse/keyboard input: the
  title gate (menu music on the first click, no click-through on a double-click or a held key, keyboard focus on the menu after a quick Enter, autoplay where allowed, one tap on a phone), the sandbox
  menu (Uber, Insane, the province's six places with the Etruscan coast picked, and the city started there; the Events switch and the six event switches under it all ticked, the master clearing and
  ticking them all, one unticked leaving it half-ticked, and the city started with that event off; a sandbox founded at Puteoli whose Capua card says it is a day off), a fresh map that holds still
  without input, building, a Prefecture placed with no road (the orange ghost, its edge tiles, the warning by the cursor and in the sidebar, then the red sign over it, read back from the canvas),
  advisors (and every housing level's info panel, and the Risks section: odds only for what can burn or collapse), a storage building's orders cycled and Empty switched in its panel (a slow press
  included, and on a phone), the water hints under the Housing, fountain and baths tools, a roadblock placed from the build menu and its permissions, clicking and following a walker, the Problems
  overlay's legend and tooltip, the crime overlay with a protester, a thief and a riot on the streets, the Disease overlay with a home made sick from the console, the Production advisor (with wheat in
  store, so its goods table has a row) and the trend charts, the Health, Education and Entertainment advisors (every kind of building with its figures and staffed counts that match the city, an advice
  line, the Overview's health and crime lines, a building's name going to one of them; on a phone they fit the width and the fourteen tabs take three rows), a garrison standing by its forts until
  deployed, with deploy-by-click, the top bar's unemployment chip (amber once it costs mood), the Empire map (E opens it and it draws, a caravan and a scouted warband listed with their days and months,
  the readout when pointing at the warband, a click on it closing the map and looking at its map edge, the top-bar compass, Escape; on a phone it fits the screen with its panel below), a raid alert, R
  turning the building in hand (the ghost and the Turn button show it, and it is placed turned), the view turned with Q and back with Shift+Q (the middle tile kept, the needle following), a building's
  panel opened by a click at each of the four turns (a picture of each with `--shots`), the turn buttons going round, the minimap's north mark going round and a click on it at turn 1 reaching the spot,
  a road dragged at turn 1 built where it was dragged, the turn kept by a quick save and reload, the hippodrome turned with R and placed north-south with its sections along y, the Trade advisor's empire
  map, smooth zoom, night lights, weather and the season in the top bar (its name gives way when the bar is full), snow cover (swapped in whole, one look per frame even when snow levels arrive a few
  frames apart, kept with reduced motion, cleared with Weather off), settings, music (M key, every mood rendered and measured), autosave on page hide, save + reload + load, a campaign mission started on
  Insane from its briefing (with its winter warning), and a phone layout.
  Audio checks do their gesture before any Playwright query: `evaluate()` and friends count as a user gesture and would hide a missing unlock.
* `tests/military3d.test.mjs` (the forts, the barracks and the academy: each inside its footprint at every turn and level of detail, the stock's and the horses' kits too; levels lighter in turn and
  within budget; no part but the standards hiding more than 0.41 m of a foot soldier or 0.5 m of a trooper at any `FORT_YARD` spot from any of the four corners, the gateway clear; the states from the
  sim's fields; every part's tag shown in a state, the standards only at home, the gate open while manned; a horse a trooper in the stalls, the racks filling with the stock; the forts' water frozen in a
  hard frost; the lanterns lit while manned or staffed, on the front; the pass drawing a fort's states from one kit); the smoke test waits for each to draw as a model under SwiftShader, clicks its
  footprint for its panel, and clicks a soldier at rest in his fort's yard over the model for his.
* `tests/education3d.test.mjs` (the school, the library and the academy: each inside its footprint at every turn and level of detail, standing on the ground; levels lighter in turn and within budget;
  the state from staffing alone; every part's tag shown in a state, people only at work and only at detail 0, the awning, doors, cupboards and gates by the state, letters only close up; what a roof
  shelters taking no snow; the lanterns lit while staffed, on the front; the pass drawing a library's states from one kit); the smoke test builds them from the console, waits for each to draw as a model
  under SwiftShader and clicks its footprint for its panel.
* `tests/government3d.test.mjs` (the senate house and the three residences: each look with every instanced column inside its footprint at every turn and level of detail, standing on the ground; levels
  lighter in turn and within budget; the state from staffing and from trouble, a rioter's target or an enemy within 14 tiles, read once a tick; every part's tag shown in a state, people only at work and
  close up, the household indoors on the alert, the doors, the jets and the standards by the state; a hard frost freezing the pools and stopping the fountains; the columns as kits of their own, warmed
  and built by their key, one list shared; sheltered floors, frescoes and furniture free of snow, letters only close up; the lamps lit while staffed, on the front; a wall leaving a window over a door
  open; the pass drawing a palace's three states from one kit, its columns instanced).
* `tests/religion3d.test.mjs` (the temples, the oracle and the mission post: each look, its own kit and every kit of its `more`, inside its footprint at every turn, level of detail and state, standing
  on the ground; levels lighter in turn and within budget; the state from staffing and the god's festival month, the wrath's smoke for an angry god, none unstaffed, the victim only at a festival, a
  ghost at work without an omen; the oracle always at work, the mission post by its staff; every part's tag shown in a state, the doors, the fire, the people (close up only) and the garlands by the
  state; one body kit for every god's temple of a size and one column kit an order, the god's own the lesser part, the `more` list made once a state; the oracle's spring ice in a hard frost, sheltered
  floors free of snow; the lamps lit while staffed (the oracle's always), on the front; the pass drawing five gods' temples from one body kit, a festival of one shown from the same kit); the smoke test
  lays them out with the console's `temples` in a sandbox with native villages, waits for each of the twelve to draw as a model under SwiftShader and clicks its footprint for its panel.
* CI (`.github/workflows/ci.yml`) runs both, and fails if `dist/colonia.html` is not the output of `npm run build` (the build is byte-for-byte reproducible).
* `npm run sim`: prints monthly stats (population, jobs, mood, fed %, granary/market stock, treasury, house tiers) for a scripted demo city, then a summary: fires, ratings, raids, crime (protesters,
  thieves, thefts, stolen, riots, buildings burned by rioters) and health (city health, outbreaks, those caught from a neighbor, deaths, cured, recovered, sick homes, the highest disease risk); both
  also in `--json` (`crime`, `health`).
