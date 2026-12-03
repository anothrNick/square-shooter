# square-shooter

A top-down browser shooter where everything — people, guns, blood — is drawn from plain rectangles.

```bash
npm install
npm run dev          # http://localhost:5173 (or the next free port)
npm test             # simulation tests
npm run sim          # a kiting bot (no cover use, so a pessimistic floor) plays every biome: survival, levels, damage by enemy type, tick cost
npm run sim -- god   # same, invincible: checks the whole 15 minutes scales and stays fast
npm run build        # typecheck + production bundle in dist/
npm run deploy       # test, build and publish to the gh-pages branch
```

Play it at https://sjostrom.io/square-shooter/ (the original version lives on at https://sjostrom.io/square-shooter/legacy/).

**On a phone or tablet:** drag on the left half of the screen to move (push past the ring to sprint) and on the right half to aim (a quick tap there dodge-rolls); your squad always fires, and auto-aims at the nearest visible enemy when your aim thumb is off the screen. Aim defaults to **Auto** on every device (switch to **Manual** on the title screen or in the pause menu for twin-stick / mouse aiming). In Auto, a thumb anywhere (left or right) is the move stick, a quick tap rolls, and your squad aims for you (a bracket marks its target; with nothing in sight they face where you're heading). Auto aim works with a keyboard too. **Fullscreen** is a button in the same places on Android and desktop; on iPhone use Share → Add to Home Screen. Tap ❚❚ to pause. Small screens zoom out to show a similar amount of the map; landscape is best. The run pauses if you switch apps.

**Controls:** WASD / arrows move · Space, right-click or Alt dodge-rolls (a quick burst you're invulnerable for most of: bullets, blasts and bites pass through; costs stamina, short cooldown, no shooting mid-roll; your squad rolls with you) · Shift sprints (uses stamina; you can't shoot while sprinting) · mouse aims · auto-fire is on (F toggles it; when off, hold click) · R reloads · Esc / P pauses · M toggles music, N toggles sound (also in the pause menu) · 1–4 pick a level-up card, R rerolls, X skips.

## How a run works

A survivors-style loop with a cover shooter's enemies. Pick a stage, then survive 15 minutes against armed squads that keep getting better.

- **XP:** enemies drop gems. Walk near them to pull them in (Magnet widens the radius). Gems are blue, green, red and purple as they get more valuable; if too many pile up they merge.
- **Level up:** the run pauses and you pick one of 3 cards (sometimes 4 with Luck): a new gun, a level for a gun you own, a new passive, or a passive level. You get 3 rerolls per run. **Skip** passes on the cards but refunds 40% of the XP that level cost, so you're partway to the next one. **Banish** (3 per run) removes a card's new operator or passive from the pool for the rest of the run and replaces the card on the spot (tap its ✕, or press B and then its number).
- **Choices follow your build.** Cards for things you already own are much likelier than new ones, an item's evolution partner gets a boost once you own the other half, and a ready evolution is the most likely card of all.
- **Pick who you start as.** On the title screen, under the stages, choose your operator (avatars drawn by the game's own renderer; your pick is remembered): the classic start with a pistol, or any gunner (Viper, Tank, Hawk, Torch, Boom) or specialist (Rex, Thump, Wrench, Ghost, Longshot, Haze, Sparks). You carry their kit and wear their outfit; the pistol then joins later like any other weapon, carried by **Ace the Gunslinger**. Bulwark and Doc only join as squad members.
- **Your guns are your squad.** You carry your starting weapon; every new gun is a new **operator** who joins your squad carrying it, follows you in a loose formation (each with their own lag and drift, walking around walls to keep up) and fires at your aim point. That gun's levels and evolution are that operator's. Everyone wears your red headband, with a build per role: Viper the Runner (SMG), Tank the Breacher (shotgun), Hawk the Marksman (rifle), Torch the Pyro (flamethrower), Boom the Grenadier (grenade launcher). **Doc the Medic** is an operator too: he carries a med kit instead of a gun, takes a squad slot, and heals you over time. His 8 levels add healing, then armor repair, then emergency aid (triple healing under 30% health); max him while holding **Vitality** and he evolves into the **Combat Surgeon** (double healing and armor repair, four-times emergency aid). **Specialists** fight their own way instead of shooting at your aim: **Rex the K9 Handler**'s dog runs down the nearest enemy, pins it in its jaws (it can't move), while Rex backs it up with a plain pistol (12 rounds, then a reload) that never levels up; **Thump the Mortarman** lobs volleys over any cover onto the thickest crowd; **Wrench the Engineer** drops sentry turrets where he stands (they last a while, then he redeploys) and patches up nearby cover; **Bulwark** carries a riot shield and walks a step in front of you toward your aim, stopping enemy bullets and shoving back anyone who gets close (levels 3 and 6 each add another shield bearer, up to three spaced evenly around you, all facing out); **Ghost the Drone Pilot**'s drone circles over enemies and shoots down at them, cover or not; **Longshot the Sniper** picks the most dangerous enemy on screen (elites, machine gunners, a marksman lining up on you) and, after a moment's gold laser, takes one huge shot; **Haze** throws smoke onto enemy groups, and enemies inside a cloud, or looking through one, can't see to shoot; **Sparks the Radio Operator** calls an airstrike every 14 seconds or so: a red flare marks the thickest crowd, then a plane lays a line of bombs across it, with heavier bombs the longer the run goes on. Operators can't be hurt and don't block shots: your health bar is the squad's. 14 operator kits × 8 levels and the Medic, 15 passives × 5 levels, with 5 squad slots (you + 4 operators, gun carriers and Doc alike) and 5 passive slots.
- **Evolutions:** max a gun (Lv 8) while holding its partner passive and it can evolve: Pistol + Haste → Twin Fang, SMG + Quick Hands → Hailstorm (no reloads), Shotgun + Might → Thunderclap, Rifle + Luck → Railgun (pierces everything), Flamethrower + Plating → Dragon's Breath, Grenade Launcher + Magnet → Cluster Bomb, K9 + Swiftness → Pack Hunt (two dogs, bites stun), Mortar + Demolitions → Creeping Barrage (a walking line of shells), Sentry Turret + Fortify → Twin Sentries, Riot Shield + Suppression → Siege Wall (reflects shots back), Drone + Growth → Hunter-Killer (mini-missiles), Sniper Rifle + Penetration → Overwatch (through walls and every enemy in the line), Smoke Grenades + Fortify → Choke (the smoke hurts and slows), Airstrike Radio + Demolitions → Carpet Bomb (two lines of bombs).
- **Passives:** Might, Haste, Quick Hands, Vitality, Plating, Swiftness, Magnet, Growth, Luck, plus **Suppression** (your hits pin enemies down: they shoot slower and wilder), **Fortify** (hold still to dig in: less damage taken, armor regenerates), **Penetration** (shots punch through low cover), **Adrenaline** (faster guns and feet under 40% health), **Scavenger** (kills sometimes drop armor shards) and **Demolitions** (bigger, harder explosions; cover you break bursts).
- **Your build at a glance** (level-up and pause screens): 4 squad slots and 5 passive slots, empty ones shown, so you know how many picks are left. An operator and its partner passive line up on one row joined by a link: green when paired, pulsing gold when ready to evolve, a gold star once evolved. Unpaired slots name their partner (↔ Haste). Hover a slot (tap on touch) for what it does: a gun's stats and what it evolves into, or an evolved gun's bonuses.
- **Patching up:** when you're hurt, level-ups may offer **Field Dressing** (restore 30% of max health) or **Spare Plates** (restore 50% of max armor). They take no slot, can repeat, and get likelier the worse off you are.
- **Hit indicators:** a subtle blood smear on a ring around you points toward whatever just hit you, even off screen.
- **Pickups:** hearts (+30 HP) and shields (+35 armor, which soaks 60% of each hit) drop from kills and from breaking crates/hay/cacti/snow walls; magnets vacuum every gem on the map. Elites (every 3 minutes) drop a chest. If an evolution is ready, the chest pauses on a card showing it (all of them, if several are ready) so you can read what you get and pick; otherwise it is a free level-up. Picks are ignored for the first half second a card screen is up, so a stray tap mid-fight never picks for you.
- **The enemies are soldiers, not a horde.** About 3 on the field at the start, growing to ~22 by the end. Everyone carries a gun, and enemy guns level up every 3 minutes just like yours:

  | From | Enemy | Gun | Plays like |
  | --- | --- | --- | --- |
  | 0:00 | Grunt | pistol | mid-range, finds cover, sloppy aim |
  | 2:30 | Scout | SMG | fast flanker, comes at you from the side you're not aiming at |
  | 3:00 | Shotgunner | shotgun | pushes in close, hopping from cover to cover |
  | 5:00 | Marksman | rifle | hangs back; a red laser shows where it's aiming before it fires |
  | 7:00 | Heavy | SMG | tanky, long suppressing bursts |
  | 9:00 | Grenadier | grenade launcher | lobs grenades at where you stand; they fly over low cover |
  | 11:00 | Pyro | flamethrower | rushes you |
  | every 3 min | Commander (elite) | high-level rifle | tough, drops a chest |

  A squad arrives together from one direction every 2.5 minutes. Enemy shots fly at half speed, so you can see and sidestep them.
- **How they fight:** each enemy picks a cover spot that hides it from you, sits in its preferred range, stays away from its friends and (for flankers) comes from a side you aren't facing. Behind low cover it shoots over the top; behind tall cover it hides, reloads, then leans out to fire. Flank it or hurt it and it relocates. Enemies sprint between cover (they can't shoot while sprinting, same as you), aggressive types keep leapfrogging closer, and shotgunners and pyros rush you when you're reloading or low on health. Agile enemies dodge-roll too, by your rules (bullets pass through mid-roll, stamina, cooldown): scouts often; shotgunners, pyros and commanders sometimes; marksmen and grenadiers rarely; grunts, heavies and tanks never. Anyone who arrives in a **squad** is trained to roll. They roll out of your line of fire, away from a spot where they just got hit, or in to close a rush. From far away they close in along a shared flow field.
- **Tanks** roll in from 6:00, then every 2.5 minutes: a huge health pool, a turret that's slow to turn (so you can see where the next shell is headed), an explosive cannon whose shells fly over low cover, and a machine gun in bursts. They crush crates, hay, fences and cacti, you can't walk through them, and they leave a burning wreck and a chest.
- **Elites** (from 4:00): now and then a regular enemy arrives with a modifier, marked by a coloured ring and an icon over its head. They have 2.2× health, give 4× XP and usually drop a heart or shield. **Armored** (⛨) carries heavy armor; **Swift** (») is fast and rolls a lot; **Regenerating** (✚) heals back once you stop hitting it; **Volatile** (✸) blows up a moment after it dies (a warning ring shows the blast); **Splitting** (⁂) bursts into two weaker copies. Their chance grows through the run, with a cap on how many are alive at once.
- **Mini-bosses** at 5:00 and 10:00 (which two depends on the stage), with a big health bar under the timer. **Juggernaut:** a machine gunner in a bomb suit. Every few seconds it plants its feet, glows and shows its lane, then charges through light cover, so roll out of the way. **Bombardier:** hangs back and calls in shells around you; red rings fill up where they'll land. **The Colonel:** troops inside his blue ring take 30% less damage, and he keeps calling up reinforcements. Each drops a chest, two hearts, a shield and a magnet.
- **Missions** pop up every 50–100 seconds from 1:00 (up to two at once), 750–1200px away: a gold marker sits over the site and an edge arrow with distance points to it; the list under your kill count shows progress and time left (2 minutes each). **High-value target:** kill the Warlord. **Supply raid:** destroy three cargo crates. **MG nest:** take out two dug-in machine gunners behind sandbags. **Rescue:** stand by the hostage for 2 seconds to free them. Mission guards are leashed: they hold their posts until you come within ~400px of the site (or shoot them), fight only from inside it, and settle back down when you leave. Pull it off for a chest, a pile of XP, a heart and a shield; run out of time and the guards come loose.
- **At 15:00 the final assault begins.** About 40 enemies on the field, growing by 15 every minute (up to 90), squads every 30 seconds and a tank every minute. Supplies dry up: health, armor and magnet drops fall to 30% and keep thinning to 10%, and kills give under half the XP. It's built to overrun you eventually; the score is how long you hold out.
- **Co-op (in progress).** The simulation supports up to 4 players; online play (WebRTC with a small Cloudflare Worker for room codes) comes next. Each player has their own squad, capped at 3 in co-op. XP is shared, so everyone levels together; the world pauses until everyone has picked a card, with a 15-second clock that picks the first card for anyone who hasn't. At 0 health you're **downed**, not dead: a teammate standing by you for 3 seconds gets you back up at 35% health, and the run ends when everyone is down. Enemies go after whoever is nearest. With more players there are more enemies (+50% each extra player, capped at 130), each a little tougher (+15%), mini-bosses much tougher (+60%), and elites, tanks, bosses and missions drop a chest for each player. For testing, `__game.addBot('smg')` in the console adds a computer-played teammate.
- **Online co-op (in progress).** On the title screen, **Host co-op** opens a room with a 4-letter code; friends type it under **Join**. When their names show up, the host presses Start. **Friends can join a run that's already going** (the host's pause menu shows the room code): they drop in next to a teammate at the party's level, with a card picked for them for each level they missed, and see the stage exactly as it is (broken cover, missions, the run's stats). Someone who drops out and rejoins takes their old player back from the bot that was covering for them. The host's browser runs the game; each guest sends inputs and card picks over WebRTC and gets back snapshots 20 times a second (smoothed between them) plus every game event, so effects and sound play the same everywhere. Online, pausing only opens your own menu. A guest who leaves is taken over by a bot. **A guest whose connection drops reconnects by themselves**: Wi-Fi blips, a phone switching networks, or a tab put to sleep show *Connection lost · Reconnecting…*, and the guest tries the room again for up to about a minute. Each guest has a private rejoin key for the session, so the room swaps out their old connection and the host hands back the same player (by key, not by name, so two players with the same operator can't swap). A WebRTC connection that sits *disconnected* for 5 seconds counts as dropped. If the room is gone, the guest goes back to the title screen with *The host left*. **A host who leaves mid-run hands the game over**: their pause menu offers *Leave · (name) hosts* or *End run for all*. Leaving packs up the whole game (`src/shared/save.ts`, ~20KB gzipped) and sends it to the first connected guest; once they confirm, the room promotes them to host under the same code, the other guests reconnect to them and get their own players back, and a bot carries on as the old host's character. It only works for a deliberate leave: if the host's tab closes or their connection drops, the run ends. The host's tab needs to stay in front (browsers throttle background tabs). A small Cloudflare Worker (`worker/`) hands out room codes and relays the WebRTC handshake; the game traffic goes browser to browser. Relay (TURN) credentials only come over a room connection, as its first message, never from a plain HTTP request; they last 3 hours. Room connections must come from the game's own pages and are rate limited per IP address (30 per 10 minutes), and a connection that floods the room with messages is closed. In the game, incoming WebRTC messages are size-capped by direction (guests can only send the host small messages), and a handed-off game must unpack to under 2 MB. Run it locally with `npm run rooms` (the dev build connects to `ws://localhost:8787`); `npm run rooms:deploy` publishes it, and production builds need `VITE_ROOMS_URL` set to its `wss://` address. **Chat:** in the lobby the chat box sits bottom-left; in a run, press **Enter** to type (or tap 💬 on touch), Enter sends, Esc closes. Number keys 1–5 on an empty line (or the buttons above the box) send quick phrases: Revive me!, On my way, Boss here!, Need help!, Nice!. Joins and leaves show as notices. The host relays every message so everyone sees the same order; messages are one line, up to 140 characters, and shown as plain text. Typing never moves your character. Not yet: predicting your own movement as a guest, so it lags by your ping.
- **Damage report** (pause and game over screens): every source's share of the damage you dealt, with its kills: your gun, each operator's kit (Rex's sidearm and Demolitions bursts listed separately), plus damage taken, Doc's healing and missions done.
- **Medals and field upgrades.** Every run earns medals: 1 per minute survived, 1 per 50 kills, 1 per elite, 4 per mini-boss, 2 per mission, 5 for reaching the final assault and 2 per minute held there. The game over screen lists what you earned and flags a new best time for the stage. On the title screen, spend medals on starting operators (Classic, Viper, Tank and Hawk are free; the rest cost 8–18) and on **field upgrades** that apply from the start of every run: Toughness (+8 max health, 5 ranks), Plating (+10 armor, 3), Training (+5% XP, 5), Logistics (+1 reroll, 3) and Intel (+1 banish, 2). Players from before medals existed start with 25, and keep the operator they were last playing.

### Stages

| Stage | Cover |
| --- | --- |
| Green Meadow | barns you can walk into, ponds, trees, fences, hay bales, crates |
| Dust Bowl | adobe houses, sandbag nests, rock clusters, cacti, crates |
| Frostbite Pass | log cabins, frozen ponds, snow walls, pines, rocks |
| Suburbia | streets of houses with driveways and parked cars, bushes, picket and wood fences, backyard pools, little parks |
| Storm Beach | a landing beach: the sea and landing craft at the bottom, steel hedgehogs, stakes, barbed wire and craters, a sea wall with gaps, bunkers on the bluff |
| The Eastern Line | two zigzag trench lines with sandbag parapets and wire out front, a shelled village between them (cottages, ruins, a church, wells, hay, an orchard) |

Each arena (3600×2400) is generated from the run's seed. Walls, rocks, cars and trees block movement and bullets. **Low cover** (sandbags, barriers, fences, hay, snow walls, bushes, hedgehogs, the sea wall) stops about half the bullets fired from afar but none fired from right behind it, for you and for them. Grenades fly over it. Destructible cover can be shot (or blown) apart and sometimes hides supplies. Water, pools and barbed wire block walking but not bullets.

The original version is kept untouched in [`legacy/`](legacy/) (open `legacy/index.html` directly).

## Sound

Everything is synthesized live with the Web Audio API (no audio files). Gunshots are filtered noise plus a low thump, shaped per gun; enemy shots are quieter, muffled with distance and panned to where they are. Pickups chime (XP gems climb in pitch when you grab several in a row), level-ups arpeggiate, elites and squads get a low horn, tanks rumble in with a diesel growl and go up with a long boom, and the final assault opens with an alarm sting. Every sound type has a minimum gap between plays and the total voice count is capped, so rapid fire stays a rhythm instead of a wall of clicks, and it all runs through a compressor.

Each stage has its own driving theme with drums from the first beat: Green Meadow (E minor, 128 BPM, galloping octave bass), Dust Bowl (D Phrygian dominant, 120 BPM, tresillo bass and hand drums), Frostbite Pass (A minor, 124 BPM, icy bell arpeggios) and Downtown (C minor, 136 BPM, relentless 16th-note bass). The bass runs through a gentle overdrive. The run builds the music: snare and arpeggio at 1:30, a lead riff at 4:00, double-time hats, crashes and a tempo push at 8:00, and everything flat out from 12:00. The final assault switches to its own theme: E minor at 150 BPM with double kicks and everything at once. Music dips under the pause and level-up screens.

## Layout

```
src/
  shared/          pure game logic, no DOM, deterministic
    world.ts       World state, fixed 60Hz step(), firing (each gun from its carrier), bullets/pierce/explosions, damage, pickups, crowd separation
    squad.ts       your operators: recruiting one per gun (+ the Medic), formation following, walking around walls
    operators.ts   operator roles, callsigns and colors
    director.ts    the spawn schedule: enemy roster and roles, gun tiers by minute, squads, elites, tanks, the final assault
    missions.ts    side missions: picking a site, building each type, leashed guards, completion, rewards
    progression.ts XP curve, passives, gun stats, level-up card weighting, evolutions, chests
    allies.ts      specialists: dogs, mortar volleys, sentry turrets, riot shield, drone
    ai.ts          enemy brain: cover-spot scoring, hide/peek/hold, flanking, marksman wind-up; writes the same InputState a keyboard does
    cover.ts       cover spots generated around every obstacle that stops bullets
    nav.ts         walkability grid, flow field (one search shared by all enemies), A*, reachability
    level.ts       biomes, obstacle types, seeded level generator
    guns.ts        weapon stats, level tables, evolutions + rectangle sprites
    types.ts       World / Human / Bullet / Pickup / InputState / GameEvent
    math.ts        rects, swept segment test, seeded RNG, spatial grid
  client/
    main.ts        loop (fixed timestep + render), camera, HUD, pause
    ui.ts          DOM overlays: stage select, level-up cards, pause, game over
    input.ts       keyboard/mouse -> InputState
    effects.ts     particles, hit flash, explosions, popups, banners (driven by sim events)
    audio.ts       synthesized sound effects and per-stage music (driven by the same events)
    render/human.ts    the rectangle people: jointed limbs (2-bone IK), walk cycle, recoil, per-role gear for enemies and operators, corpses
    render/tank.ts     the tank (rolling treads, turning turret) and its burnt-out wreck
    render/level.ts    biome palettes, ground decor, obstacles extruded in 3/4 view, tree canopies
    render/pickups.ts  gems, hearts, shields, magnets, chests
test/              vitest specs: simulation, progression/run, levels/cover/navigation
scripts/simulate.ts  headless bot runs used by npm run sim
```

Design rules:

- **Everyone is driven by an `InputState`.** Local keyboard and AI produce the same struct; `step()` doesn't know the difference.
- **The simulation is deterministic and serializable.** Plain-data state, fixed timestep, seeded RNG kept in the world. No `Math.random()` or DOM in `src/shared`. (Spatial grids, the nav grid and the flow field are derived caches, rebuilt rather than saved.)
- **Effects are events.** `step()` emits `shot` / `hit` / `death` / `pickup` / `levelup` / `tank` / `assault`…; the client decides how they look.

## Tuning knobs

Most balance lives in a few places: `ENEMIES` (each with a `role`: range band, aggression, flanking, peek/hide timing, accuracy, fire rate), `hpScale`, `targetAlive`, `enemyGunLevel` and `RUN_LENGTH` in `director.ts`; `ENEMY_DAMAGE_SCALE`, `ENEMY_BULLET_SPEED` and `LOW_COVER_PASS` in `world.ts`; `xpForLevel`, `PASSIVES` and the card weights in `progression.ts`; `GUN_LEVELS` and `EVOLUTIONS` in `guns.ts`. Run `npm run sim` after changing them.
