# MouthCoin: notes for Claude

Curt (GitHub `AllGutterNoBarlic`) builds this by talking to Claude; Claude does the git and GitHub work.

- Live game: https://allgutternobarlic.github.io/mouthcoin/
- Repo: https://github.com/AllGutterNoBarlic/mouthcoin
- GitHub Pages serves the **root of `main`**. There is no build step and no server: pushing to `main` is the release.

## Releasing a change

1. `git pull` first.
2. Edit the source (see the file map below).
3. **Bump `BUILD` in `index.html`** on every release. It cache-busts the scripts and shows in the menu corner ("BUILD N").
4. If you changed network messages, the snapshot format or anything in `js/shared.js` that changes physics, **also bump `PROTO` in `js/net.js`**. Hosts and guests on different builds would otherwise desync; a new `PROTO` puts them in different rooms.
5. Check it: `node --check` each changed file, then preview (`.claude/launch.json` runs `dev-server.js` on port 3000) and play it in two tabs: CREATE ROOM in one, open `?room=CODE` in the other.
6. Commit and push to `main`. Pages redeploys in about a minute. Tell Curt the build number to look for; a hard refresh (Ctrl+Shift+R) picks it up.

## How it works

- **Host-authoritative, peer to peer.** One player's browser hosts the room and runs `Sim.Room` at 60 Hz (clocked from a Web Worker so a background tab doesn't freeze the game). Everyone else connects straight to the host over WebRTC through PeerJS's free cloud, sends inputs, and gets snapshots 30 times a second. The host's own client talks to the room through a local connection with the same messages.
- **Room code = PeerJS id** (`mouthcoin-p<PROTO>-<CODE>`). Creating a room claims the id; joining connects to it. Quick Play walks the fixed public codes `PUB1`..`PUB6`: host the first free one, otherwise join it.
- **Host takeover.** When the host disappears, the remaining humans rank themselves by slot. Rank 0 reopens the same code from its last snapshot (timer, banks, bots); the others rejoin and ask for their old slot. A slot and its bank stay reserved for 30 seconds after anyone leaves.
- **Client prediction.** `js/shared.js` holds the player and item physics and runs identically on host and guests. Each input is exactly one simulation step, so a guest replays its unacknowledged inputs on top of the host's state. Items are deterministic from their spawn values: the host only sends spawn and remove events.
- All art is drawn in code on a 640x360 canvas; sound is synthesised. There are no asset files.

## File map

| File | What's in it |
|---|---|
| `index.html` | page, menus, CSS, `BUILD`, script loader |
| `js/shared.js` | constants, level layout, player and item physics (host and guests must agree) |
| `js/sim.js` | `Sim.Room`: the host simulation. Rain rate, punches, pigs, bots, events, run flow, join/leave, snapshots |
| `js/net.js` | PeerJS hosting/joining, Quick Play, host takeover, `PROTO`, ICE servers |
| `js/game.js` | client: prediction, rendering, sprites, HUD, input, menus |
| `js/audio.js` | sound effects and music |
| `js/font.js` | the 3x5 bitmap font |
| `js/peerjs.min.js` | PeerJS 1.5.4 (MIT), vendored. Don't edit |
| `dev-server.js` | static file server for local preview only |

## Testing helpers

- `?run=75` on the host's URL makes runs 75 seconds long (events, final minute and results come quickly).
- `MC()` in the browser console prints the client's state (room, host, roster and banks, time left).
- Two tabs on one machine can play each other; it still needs internet for the PeerJS introduction.

## The 3D version (`3d/`)

Live at https://allgutternobarlic.github.io/mouthcoin/3d/ . Same no-server design, reusing `js/net.js` (via `Net.setup({id: 'mouthcoin3d', ...})`), `js/audio.js` and PeerJS.

| File | What's in it |
|---|---|
| `3d/index.html` | page, HUD, menus, CSS, `BUILD`, loader (imports Three.js as a module, then loads the classic scripts) |
| `3d/js/shared3.js` | arena layout, the three levels, player and item physics (host and guests must agree) |
| `3d/js/sim3.js` | `Sim3.Room`: match flow (3 levels x 2 min, stars, bonus star), banking, siphoning, punches, spit, mystery boxes, bots, events |
| `3d/js/view3.js` | all Three.js: arenas, mouths, pigs, instanced items, particles, camera |
| `3d/js/game3.js` | client: prediction, input, HUD, effects, menus |
| `3d/js/three.*.js` | Three.js r187 (MIT), vendored. Don't edit |

Bump `BUILD` in `3d/index.html` on every 3D release; bump `proto` in the `Net.setup` call in `game3.js` when 3D messages change. `?run=40` shortens levels; `View3.debugCam([x,y,z,lx,ly,lz])` gives a close-up camera; `Net.room()` returns the hosted room.

### 3D gameplay reference (build 6)

- Controls: WASD move, Space jump, J punch (hold to charge), K chomp (parry / grab, hold to carry, release to throw), I spit, L/Shift suck, 1-3 pig upgrades at your pig, T taunt, Esc menu.
- Match: 3 random levels out of 8 (`LEVELS` in `shared3.js`, arena builders in `view3.js` `level()`), 2 minutes each, Star Scramble minigame between levels (`startMinigame` in `sim3.js`). Optional 2v2 teams (`Sim3.setTeams`, `Room.mate`).
- Pig Stampede's roaming pigs read the current level from `Shared3.setLevel(lv)`, which host and guests call at the start of every level.
- Headless tests used during development drove `Sim3.Room` directly in Node (vm context with `shared3.js` + `sim3.js`); `Net.room()` in the browser console gives the hosted room for poking at state.
