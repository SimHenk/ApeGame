import { Engine } from '@babylonjs/core';
import './style.css';
import { FACTIONS, getFaction } from './data/factions';
import { AIController } from './game/AI';
import { Controls } from './game/Controls';
import { Game } from './game/Game';
import { Hud } from './ui/Hud';
import { jungleMapProvider } from './world/jungleMap';
import type { MapProvider } from './world/mapTypes';
import { placeholderMapProvider } from './world/placeholderMap';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
window.addEventListener('resize', () => engine.resize());

const params = new URLSearchParams(location.search);
const mapProvider: MapProvider = params.get('map') === 'simple' ? placeholderMapProvider : jungleMapProvider;

let session: { game: Game; controls: Controls; hud: Hud; ai: AIController } | null = null;

function showMenu() {
  engine.stopRenderLoop();
  ui.innerHTML = `
    <div class="menu">
      <h1>Survival of the Fittest</h1>
      <p class="sub">Gather, build and fight. Only one tribe survives.</p>
      <div class="factions">
        ${FACTIONS.map(
          (f) => `<button class="faction ${f.playable ? '' : 'soon'}" data-id="${f.id}" ${f.playable ? '' : 'disabled'}>
            <h2>${f.name}</h2><p>${f.tagline}</p>${f.playable ? '<span class="play">Play</span>' : '<span class="soon-tag">Coming soon</span>'}
          </button>`,
        ).join('')}
      </div>
      <p class="sub small">Your opponent: a computer-controlled tribe.</p>
    </div>`;
  for (const btn of ui.querySelectorAll<HTMLButtonElement>('.faction:not(.soon)')) {
    btn.addEventListener('click', () => start(btn.dataset.id!));
  }
}

function start(factionId: string) {
  session?.controls.dispose();
  session?.game.dispose();
  ui.innerHTML = '';
  const seed = Number(params.get('seed') ?? 1) || 1;
  const faction = getFaction(factionId);
  const game = new Game(engine, { seed, playerFaction: faction, enemyFaction: getFaction('humans'), mapProvider });
  const controls = new Controls(game, canvas);
  const hud = new Hud(game, controls, ui);
  const ai = new AIController(game, game.players[1]);
  session = { game, controls, hud, ai };
  (window as unknown as { __game: unknown }).__game = session;

  game.on('gameOver', (won) => {
    const el = document.createElement('div');
    el.className = 'gameover';
    el.innerHTML = `<div class="panel"><h1>${won ? 'Victory!' : 'Defeat'}</h1>
      <p>${won ? 'Your tribe is the fittest. The rival tribe is gone.' : 'Your tribe has been wiped out.'}</p>
      <button class="again">Play again</button></div>`;
    ui.appendChild(el);
    el.querySelector('.again')!.addEventListener('click', () => showMenu());
  });

  hud.toast('Your tribe has no home yet. Pick a good spot and build a Campfire Hall (Q)!');
  // start with the whole tribe selected, ready to build
  controls.select(game.unitsOf(game.human));
  if (!localStorage.getItem('apegame.helpSeen')) {
    hud.showHelp();
    localStorage.setItem('apegame.helpSeen', '1');
  }

  engine.stopRenderLoop();
  engine.runRenderLoop(() => {
    const dt = Math.min(0.1, engine.getDeltaTime() / 1000);
    game.update(dt);
    ai.update(dt);
    controls.update(dt);
    hud.update(dt);
    game.scene.render();
  });
}

showMenu();
