# MOUTHCOIN

Eat money. Punch friends. Feed your pig.

**Play:** https://allgutternobarlic.github.io/mouthcoin/

An online party brawler for up to 8 players, no install. Money falls from the sky for 10 minutes.
Eat it, waddle back to **your** piggy bank and barf it in. Only banked money counts.
Punch a friend and they cough up 40% of what they're carrying. Punch their pig and it leaks too.

## Playing with friends

- **CREATE ROOM** gives you a 4-letter code. Share it, or press Esc and **COPY INVITE LINK**.
- **QUICK PLAY** drops you into a public room, or opens one if none exists.
- People can join and leave mid-run. If you leave and come back within 30 seconds you keep your pig.
- There is no game server: the player who opened the room hosts it from their browser tab.
  If the host leaves, another player takes over automatically and the run carries on.

## Controls

| | |
|---|---|
| Move | A / D or arrow keys |
| Jump (double jump) | W, Up or Space |
| Punch | J, X, K, F, Shift or left click |
| Drop through a platform / fast fall | S or Down |
| Room menu, invite link, sound | Esc |

Touch screens get an on-screen pad the first time you touch.

## Rules

- Coins $1, bills $5, gold bars $20, gems $50. Anvils are not money.
- A full belly makes you slow. Bank often.
- Stand on your own pig to deposit. The longer you stand still, the faster it goes.
- Punching someone else's pig shakes out 5% of their bank.
- Random events every ~40 seconds: Money Monsoon, Moon Gravity, Mega Fists, Anvil Season,
  Golden Pig, Tax Day. The final minute rains double.
- When the timer hits zero, anything still in your belly is worthless. 20 seconds later a new run starts.

## Working on it

The site is plain static files served by GitHub Pages from the root of `main`: pushing to `main` updates the live game.
See [CLAUDE.md](CLAUDE.md) for the layout and the release steps. To preview locally: `npm start`, then open http://localhost:3000.
