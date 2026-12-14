# ApeGame: Survival of the Fittest

A 3D real-time strategy game in the browser. Start with a base, gather wood, stone and food,
build up your tribe and destroy the rival tribe's base.

Three tribes are planned: **Apes**, **Neanderthals** and **Homo sapiens**. This first
playable version has Homo sapiens against a computer opponent on the "Jungle River" map.

![Screenshot](docs/screenshot.png)

## Run it locally

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173 in your browser.

`npm run build` makes a production build in `dist/`. Add `?seed=2` to the URL for another map variation,
or `?map=simple` for a flat test map.

## How to play

- **Left click / drag**: select units. **Double click**: all units of that type on screen.
- **Right click**: move, gather (click a tree, rock, bush or animal), help build, attack, or set a rally point for a building.
- **A** then left click: attack-move. **S**: stop. **Esc**: cancel.
- **Q W E R**: the buttons in the command panel (build with gatherers, train units in buildings).
- **Ctrl + 1–9** save a group, **1–9** select it. **Space**: jump to your base.
- Camera: arrow keys, screen edge or middle mouse drag. Mouse wheel zooms. Click the minimap to jump.

### Homo sapiens

| | Cost | What it does |
|---|---|---|
| Campfire Hall | 300 wood, 150 stone | Main base, trains Gatherers, receives resources, +10 population |
| Hut | 60 wood | +6 population |
| Farm | 90 wood | Agriculture: +3 food every 4 seconds |
| War Lodge | 150 wood, 60 stone | Trains Spear Throwers and Bow Hunters, researches Sharpened Flint |
| Gatherer | 50 food | Gathers and builds |
| Spear Thrower | 60 food, 25 wood | Sturdy melee fighter |
| Bow Hunter | 40 food, 50 wood | Ranged fighter |

You win when every building of the red tribe is destroyed. The computer opponent starts
attacking after about five minutes, in growing waves.

## Code layout

- `src/data/` faction definitions (units, buildings, upgrades, costs). Add Apes and Neanderthals here.
- `src/game/` game logic: `Game.ts` (simulation), `Grid.ts` (pathfinding), `AI.ts`, `Controls.ts` (camera and input), `meshes.ts` (placeholder 3D models).
- `src/ui/Hud.ts` resource bar, minimap, selection panel and command buttons.
- `src/map/` the Jungle River map (terrain, river, resources). `src/world/` adapts it to the game.

Built with TypeScript, [Babylon.js](https://www.babylonjs.com/) and [Vite](https://vite.dev/).
