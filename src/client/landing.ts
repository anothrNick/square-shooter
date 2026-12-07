import { operatorAvatar } from './render/human';
import { RUN_LENGTH } from '../shared/director';

export type GameId = 'shooter' | 'golf' | 'disc';

/**
 * The front door: pick a game. Square Shooter, golf and disc golf now; a hangout space (a shared music
 * queue, then games from there) is the plan.
 */
export class Landing {
  private root: HTMLDivElement;

  constructor(pick: (id: GameId) => void) {
    const r = document.createElement('div');
    r.id = 'landing';
    r.hidden = true;
    r.innerHTML = `
      <div class="l-wrap">
        <h1>What are we playing?</h1>
        <p class="l-tag">Games for you and your friends, right in the browser.</p>
        <div class="l-cards">
          <button class="l-card shooter" data-game="shooter">
            <div class="l-art"><img src="${operatorAvatar('smg', 6)}" alt="" draggable="false"><img src="${operatorAvatar('shotgun', 6)}" alt="" draggable="false"><img src="${operatorAvatar('rifle', 6)}" alt="" draggable="false"></div>
            <h2>Square Shooter</h2>
            <p>Lead a squad through ${RUN_LENGTH / 60} minutes of firefights, then hold out against the final assault. Solo or co-op with up to four.</p>
            <span class="l-go">Play</span>
          </button>
          <button class="l-card golf" data-game="golf">
            <div class="l-art">${GOLF_ART}</div>
            <h2>Hollow Pines Golf</h2>
            <p>Nine holes, par 36. Walk or drive the cart anywhere, find your ball and play it where it lies. Wind, slopes, sand and water.</p>
            <span class="l-go">Tee off</span>
          </button>
          <button class="l-card disc" data-game="disc">
            <div class="l-art">${DISC_ART}</div>
            <h2>Crookbark Woods Disc Golf</h2>
            <p>Nine holes, par 30, through thick woods. A bag of discs with real flight numbers: hyzer, anhyzer, chains, and far too many trees.</p>
            <span class="l-go">Throw</span>
          </button>
          <div class="l-card soon">
            <div class="l-art"><span class="l-note">♪</span></div>
            <h2>Hangout</h2>
            <p>Coming later: a place to hang out with friends, queue up music together and jump into a game.</p>
            <span class="l-go">Soon</span>
          </div>
        </div>
      </div>`;
    r.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-game]');
      if (!b) return;
      b.classList.add('loading');
      // (let the press show before golf builds its course)
      setTimeout(() => {
        b.classList.remove('loading');
        pick(b.dataset.game as GameId);
      }, 30);
    });
    document.body.appendChild(r);
    this.root = r;
  }

  show(on: boolean) {
    this.root.hidden = !on;
  }
}

const GOLF_ART = `<svg viewBox="0 0 120 64" width="180" height="96" aria-hidden="true">
  <ellipse cx="60" cy="50" rx="52" ry="12" fill="#72c556"/>
  <ellipse cx="60" cy="50" rx="52" ry="12" fill="none" stroke="#5bab3f" stroke-width="3"/>
  <ellipse cx="74" cy="50" rx="4" ry="2.2" fill="#1b2414"/>
  <line x1="74" y1="50" x2="74" y2="10" stroke="#eee" stroke-width="2"/>
  <path d="M74 10 Q86 13 96 17 L74 22 Z" fill="#f4d03f"/>
  <circle cx="40" cy="52" r="2.6" fill="#fff" stroke="#0004"/>
  <ellipse cx="18" cy="44" rx="10" ry="4" fill="#e6d5a1"/>
</svg>`;

const DISC_ART = `<svg viewBox="0 0 120 64" width="180" height="96" aria-hidden="true">
  <ellipse cx="60" cy="54" rx="52" ry="9" fill="#72c556"/>
  <rect x="58.5" y="14" width="3" height="40" fill="#8e959c"/>
  <rect x="45" y="36" width="30" height="8" fill="#d5dadf"/>
  <rect x="44" y="35" width="32" height="2.5" fill="#eef1f3"/>
  <g stroke="#c3c9ce" stroke-width="1.2" fill="none">
    <path d="M46 15 Q50 26 56 35"/><path d="M52 15 Q54 26 58 35"/><path d="M68 15 Q66 26 62 35"/><path d="M74 15 Q70 26 64 35"/><path d="M60 15 L60 35"/>
  </g>
  <rect x="44" y="11" width="32" height="5" fill="#f4d03f"/>
  <ellipse cx="22" cy="30" rx="10" ry="4" fill="#b37ff0" stroke="#5b3d82" stroke-width="1.2"/>
  <path d="M33 30 Q42 24 46 22" stroke="#fff8" stroke-width="1.5" stroke-dasharray="3 3" fill="none"/>
</svg>`;
