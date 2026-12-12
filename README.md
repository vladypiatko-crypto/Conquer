# CONQUER: the Universe

A pixel-art space conquest game for **Android and iOS** (and any browser).
Pick a homeworld, build cities on your planets, raise fleets, make alliances (and break them),
and conquer the galaxy against friends or CPU empires. The war **keeps going while your phone is off**.

## What's in it

- **Play with friends, no server needed.** Tap PLAY WITH FRIENDS, create a game and share the
  6-letter code. Phones connect directly to each other (WebRTC); a free public matchmaker
  (PeerJS) only introduces them. The phone that opens the game hosts it. If the host leaves,
  another player takes over automatically, and anyone can reopen the game later from their list.
- **Diplomacy:** propose alliances and peace treaties, send gifts, chat (all or team only),
  send reinforcements to allies, or betray them. CPUs answer offers, gang up on whoever is
  leading, sue for peace when losing, and backstab allies who get too strong.
  An alliance wins together, but it needs 10% more of the galaxy per extra member.
- **One-tap attacks:** tap an enemy world, pick a force (25/50/75/100%), see the odds
  (CLEAR / WIN / RISKY / LOSE) and hit ATTACK. The best launch world is picked for you.
- **Capitals:** take an empire's capital and its fleets fall into chaos (a third of every garrison is lost).
  If it was already beaten down, the whole empire surrenders to you in a chain of flips.
- **Population:** marines regrow on their own up to a cap set by towns and barracks.
- **Quick match:** one tap into a small blitz war, first to 60% wins.
- **Career:** earn XP for conquests, surrenders and wins, climb 12 ranks from Recruit to Emperor,
  and unlock 15 medals.
- **Procedural spiral galaxy** of 30 to 72 star systems linked by hyperlanes. Every planet is a
  hand-dithered, rotating pixel sprite (terran, ocean, desert, ice, volcanic, gas giant, barren, toxic).
- **City building on planet surfaces.** Pinch-zoom into a planet (or tap OPEN SURFACE) to land on
  its tile map. Place buildings on exact tiles and draw roads with your finger.
  - Buildings linked to your colony hub (by roads or by touching) earn full income; cut off ones earn 60%.
  - 4+ linked towns become a **CITY**: +12% per extra town, up to +100%.
  - Factories on or next to **ore** make +50% metal; towns on the **coast** make +25% credits.
  - Towns grow from houses to apartment blocks to skyscrapers as you upgrade them. Cars drive your roads, factories smoke.
- **Economy:** Towns (credits), Factories (metal), Shipyards, Barracks, Defense Grids, orbital Space Stations,
  each upgradable to level 8.
- **Military:** Fighters, Corvettes, Transports, Frigates, Cruisers, Dreadnoughts, and Marines.
  Win the space battle, then land more marines than the planet has defenders to take it.
  Ships and marines cost upkeep, so huge armies have a price.
- **Satisfying conquest animations:** ships fly in along the lane, lasers, pixel explosions, marine drop
  pods, a white flash, double shockwave, the territory flips to your color, a big CONQUERED! banner,
  screen shake, a chiptune fanfare and phone vibration.
- **CPU empires** (Easy / Normal / Hard) that expand, build connected cities, raid, and invade.
- **Solo mode** runs fully offline on the phone. When you come back, it fast-forwards everything that
  happened while the app was closed and shows a "while you were away" report.
- **Online mode:** a Node server runs persistent galaxies 24/7 (a real-time one and a 10x blitz one).
  CPUs fill empty seats, newcomers get a short shield, and when someone takes 70% of the galaxy a new season starts.
  When the galaxy is full, a new player takes command of the weakest CPU empire.
- Retro chiptune sound effects synthesized in code (no audio files) and pixel fonts.

## Run it

```bash
npm install
```

Play in the browser with hot reload (solo mode works right away):

```bash
npm run dev
```

Run the multiplayer server. It also serves the built game, so phones on your Wi-Fi can open
`http://<your-computer-ip>:8787`:

```bash
npm start
```

Run the tests (engine rules, combat, surfaces and roads, CPU long-run, offline catch-up):

```bash
npm test
```

## Web version on GitHub Pages (optional)

The workflow in `.github/workflows/pages.yml` publishes the game as a website, which also gives
friends an invite link they can open (`...?join=CODE`). To turn it on: repository
**Settings > Pages > Source: GitHub Actions**, then **Actions > Deploy web version > Run workflow**.
To put that link into the phone app's invites too:

```bash
VITE_WEB_URL=https://<you>.github.io/<repo>/ npm run cap:sync
```

## Phone apps (Android and iOS)

The native projects live in `android/` and `ios/` (Capacitor). After changing the game:

```bash
npm run cap:sync
```

- **Android:** `npm run cap:android` opens Android Studio. Press Run, or Build > Build APK.
  A ready-made debug APK is in `releases/Conquer-debug.apk` (allow installing from unknown sources).
- **iOS:** `npm run cap:ios` opens Xcode (macOS only). Pick your team under Signing, then Run.

You can also install it without an app store: open the game's URL in Chrome (Android) or
Safari (iOS) and choose **Add to Home Screen**. It runs fullscreen and works offline.

## Hosting the multiplayer server

The server needs to run somewhere that stays on (that is what keeps the galaxy alive while
phones are off). Any host that runs Docker with a persistent disk works, for example Fly.io,
Railway, or a small VPS:

```bash
docker build -t conquer .
```

```bash
docker run -p 8787:8787 -v conquer-data:/data conquer
```

Then in the game choose **PLAY ONLINE** and enter your host (for example `my-conquer.fly.dev`,
or `192.168.1.5:8787` on your Wi-Fi). To build the phone app with your server already filled in:

```bash
VITE_SERVER_URL=wss://my-conquer.fly.dev/ws npm run cap:sync
```

 Galaxies are saved to `/data` every 30 seconds and on shutdown, and the server fast-forwards any downtime when it restarts.

## Project layout

```
shared/   game engine used by server, phone and CPUs (rules, galaxy, surfaces, combat, diplomacy, AI, sim)
server/   WebSocket server with persistent galaxies
client/   the game: canvas renderer, pixel art, effects, UI, audio, friend rooms (client/src/game/p2p.js)
tests/    engine tests (node --test)
android/  ios/   Capacitor native projects
```

Balance numbers are all in `shared/rules.js`.

## Friend games: how they work

- The galaxy lives on the players' phones, not on a server. Time only moves while at least one
  player has the game open, and it catches up when someone comes back. For a galaxy that runs 24/7,
  host the server above.
- Very strict networks (some school or office Wi-Fi) can block direct connections; the matchmaker's
  free relay usually still gets through.
- To use your own PeerJS server, run `npx peerjs --port 9000` and set
  `localStorage['conquer.peer'] = '{"host":"my-host","port":9000,"path":"/","secure":false}'`.
