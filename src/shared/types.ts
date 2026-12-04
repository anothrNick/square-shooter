import type { CoverSpot } from './cover';
import type { GunId } from './guns';
import type { OperatorRole } from './operators';
import type { BiomeId, Level, Obstacle, ObstacleKind } from './level';
import type { SpatialGrid, Vec } from './math';
import type { NavGrid } from './nav';
import type { Choice, PassiveId } from './progression';

export type Team = 'player' | 'enemy';
export type Facing = 'lf' | 'lb' | 'rf' | 'rb';

/**
 * Everything a human "wants" to do this tick. Keyboard/mouse and AI both produce this same
 * shape, so the simulation never knows who is driving.
 */
export interface InputState {
  moveX: number;
  moveY: number;
  /** world-space aim point */
  aimX: number;
  aimY: number;
  fire: boolean;
  reload: boolean;
  /** run faster, can't shoot (uses stamina) */
  sprint: boolean;
  /** start a dodge roll this tick (edge-triggered) */
  dodge: boolean;
}

export const emptyInput = (): InputState => ({
  moveX: 0,
  moveY: 0,
  aimX: 0,
  aimY: 0,
  fire: false,
  reload: false,
  sprint: false,
  dodge: false,
});

export interface GunState {
  id: GunId;
  /** 1..MAX_GUN_LEVEL */
  level: number;
  evolved: boolean;
  ammo: number;
  cooldown: number;
  /** >0 while reloading, counts down to 0 */
  reloadTimer: number;
}

/**
 * advance: closing in from far away (flow field) · move: walking to a chosen spot ·
 * hold: in cover that it can shoot from (low cover) · hide: behind tall cover, reloading ·
 * peek: stepped out of tall cover to shoot
 */
export type BrainMode = 'advance' | 'move' | 'hold' | 'hide' | 'peek' | 'rush';

export interface Brain {
  targetId: number;
  mode: BrainMode;
  /** the cover spot it's fighting from */
  goalX: number;
  goalY: number;
  hasGoal: boolean;
  /** where it steps out to when peeking */
  peekX: number;
  peekY: number;
  /** current walking target and the A* path to it */
  path: Vec[];
  pathToX: number;
  pathToY: number;
  repath: number;
  /** counts down in each mode; rethink = when to look for a better spot */
  modeTimer: number;
  rethink: number;
  /** re-check whether the current spot is still safe */
  checkTimer: number;
  /** seconds since a hit landed on it (decays) */
  hurt: number;
  strafeDir: 1 | -1;
  reaction: number;
  /** seconds left holding the trigger (bursts for automatic guns) */
  burst: number;
  /** marksmen aim (with a visible laser) for this long before the shot */
  charge: number;
  aimX: number;
  aimY: number;
  /** can walk straight at the target (re-checked every directTimer seconds) */
  direct: boolean;
  directTimer: number;
  /** position last tick, to notice being stuck against something */
  lastX: number;
  lastY: number;
  stuckTime: number;
  /** seconds left of a sidestep to get unstuck, and its direction */
  unstuck: number;
  unstuckX: number;
  unstuckY: number;
  /** how readily it dodge-rolls (from its role; squads are trained), and when it next looks for a reason */
  agility: number;
  dodgeCheck: number;
  /**
   * Mission guards are leashed to their site: they only react when you come within `aggroR` of it
   * (or shoot them), only fight from inside `leashR`, and return to their `post` once you leave.
   * leashR 0 = a free roamer.
   */
  leashX: number;
  leashY: number;
  leashR: number;
  aggroR: number;
  alert: number;
  postX: number;
  postY: number;
}

/** Level, XP and passive items of a player. */
export interface Progression {
  level: number;
  xp: number;
  /** xp needed to reach the next level */
  xpNext: number;
  passives: Partial<Record<PassiveId, number>>;
  /** level-ups (or chests with nothing to evolve) still waiting for a choice */
  pending: number;
  /** chests opened with an evolution ready: each shows the evolution card(s) to pick from */
  chests: number;
  /** the screen showing right now is a chest's evolution pick (not a level-up) */
  chest: boolean;
  /** the cards on offer while the level-up screen is open */
  choices: Choice[] | null;
  rerolls: number;
  /** banishes left this run, and what's been banished (choiceKey()s, never offered again) */
  banishes: number;
  banished: string[];
  /** Doc the Medic, if he's in your squad (he levels and evolves like the gun operators) */
  medic: { level: number; evolved: boolean } | null;
  /** extra XP from meta progression (Training): 0.04 = +4% */
  xpBonus?: number;
  /** most squad members allowed (co-op keeps squads smaller); default MAX_SQUAD */
  squadCap?: number;
  /** co-op: seconds left to pick a card before one is picked for you */
  pickTimer?: number;
  /** cards taken once everything's maxed: medals banked at the end, stacking damage and health */
  bonus?: { medals: number; damage: number; health: number };
}

export interface Human {
  id: number;
  team: Team;
  /** enemy type id ('grunt', 'tank'…) or 'player' */
  kind: string;
  name: string;
  /** Anchor = top-left of the torso (head extends up, legs down). */
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  animTime: number;
  aimX: number;
  aimY: number;
  hp: number;
  maxHp: number;
  /** Armor soaks most of each hit until it runs out. */
  armor: number;
  maxArmor: number;
  alive: boolean;
  /** multiplier of MOVE_SPEED */
  speed: number;
  /** melee damage per touch (0 = doesn't bite), and seconds until it can bite again */
  touchDamage: number;
  touchCooldown: number;
  /** XP dropped on death */
  xpValue: number;
  /** knockback velocity, px/s; decays quickly */
  kx: number;
  ky: number;
  /** 0 = full knockback, 1 = immovable */
  knockResist: number;
  /** walks through walls */
  ghost: boolean;
  invulnerable: boolean;
  /** elites drop a chest */
  elite: boolean;
  /** sprint fuel, 0..STAMINA_MAX */
  stamina: number;
  /** ran dry: can't sprint again until stamina recovers a bit */
  winded: boolean;
  /** seconds before stamina starts coming back */
  staminaDelay: number;
  /** sprinting this tick (renderer + AI read it) */
  sprinting: boolean;
  /** seconds left of a dodge roll (0 = not rolling), its direction, and the cooldown before the next */
  dodgeTime: number;
  dodgeX: number;
  dodgeY: number;
  dodgeCooldown: number;
  guns: GunState[];
  /** held in a dog's jaws: can't move (seconds left) */
  pinned: number;
  /** stunned (Pack Hunt bites): can't shoot (seconds left) */
  stunned: number;
  /** pinned down by fire (Suppression): shoots slower and wilder (seconds left) */
  suppressed: number;
  /** seconds standing still (Fortify digs you in) */
  still: number;
  /** in Haze's smoke: can't see to shoot (seconds left) */
  smoked?: number;
  /** choking in Choke smoke: slowed (seconds left) */
  choked?: number;
  /** Longshot lining up a shot (whoever carries the sniper kit): who, and seconds until he fires */
  scopeTargetId?: number;
  scopeCharge?: number;
  /** a bigger body than a person (tanks): footprint for movement, and ground area bullets hit */
  box: { fw: number; fh: number; hw: number; hh: number } | null;
  colors: { shirt: string; pants: string; skin: string };
  input: InputState;
  brain?: Brain;
  prog?: Progression;
  /** whose outfit to wear (a gear key like 'op_smg'), when it isn't `kind` (you, starting as an operator) */
  look?: string;
  /** Rex's sidearm (whoever carries the K9 kit): seconds until the next shot, rounds left, reload time left */
  sidearmCooldown?: number;
  sidearmAmmo?: number;
  sidearmReload?: number;
  /** an elite's modifier (tougher, with a twist: see elites.ts) */
  affix?: Affix;
  /** a mini-boss's state (see bosses.ts) */
  boss?: BossState;
  /** drawn (and hit) this much bigger than a person: mini-bosses */
  size?: number;
  /** co-op: knocked down (not `alive`) until a teammate revives you; seconds of reviving so far */
  downed?: boolean;
  revive?: number;
  /** co-op: player number 0..3 (name tag colour) */
  playerNo?: number;
}

export type Affix = 'armored' | 'swift' | 'regen' | 'volatile' | 'splitter';
export type BossId = 'juggernaut' | 'bombardier' | 'colonel';

export interface BossState {
  id: BossId;
  /** seconds until its next special move */
  cooldown: number;
  /** juggernaut: winding up (stands, glows), then charging in a straight line */
  phase: 'idle' | 'wind' | 'charge';
  /** seconds left in the current phase */
  t: number;
  /** charge direction */
  dx: number;
  dy: number;
  /** the charge already hit you (once per charge) */
  hit: boolean;
}

/**
 * Something about to go off on the ground: a mini-boss's shell coming down, a volatile elite's
 * fuse, a splitter about to burst into two. Shown as a warning ring that fills up.
 */
export interface Hazard {
  id: number;
  kind: 'shell' | 'fuse' | 'split';
  x: number;
  y: number;
  /** blast radius (shell / fuse) */
  r: number;
  /** seconds until it goes off, of `total` */
  t: number;
  total: number;
  damage: number;
  /** split: the enemy type that bursts out */
  enemy?: string;
}

/** Who did what this run, for the end-of-run report. Damage sources are kit ids (or 'sidearm', 'demolitions'). */
export interface RunStats {
  dealt: Record<string, number>;
  kills: Record<string, number>;
  /** damage you took (after armor: health and armor lost) */
  taken: number;
  /** health Doc patched back */
  healed: number;
  elites: number;
  bosses: number;
  missions: number;
  /** co-op: the same, per player id (so each player's report shows their own squad) */
  byPlayer?: Record<number, PlayerStats>;
}

export interface PlayerStats {
  dealt: Record<string, number>;
  kills: Record<string, number>;
  taken: number;
  healed: number;
}

/**
 * A squad member following the leader. Each carries one of the leader's guns (the same GunState
 * object, so levels and evolutions apply), or is the Medic. Operators aren't in `World.humans`:
 * enemies don't target them and bullets pass through them.
 */
export interface Operator extends Human {
  ownerId: number;
  role: OperatorRole;
  /** formation slot behind the leader */
  slot: number;
  /** smoothed direction of travel the formation is laid out from */
  heading: number;
  /** per-operator randomness (drift, lag) */
  seed: number;
  /** the Medic has evolved (gold patch) */
  supportEvolved: boolean;
  /** several of one role (shield bearers): which one this is, 0.. */
  index: number;
}

/**
 * Something a specialist puts on the field: Rex's dogs, Wrench's turrets, Ghost's drone. Not a
 * Human: enemies ignore them and bullets pass by. Positions are on the ground (feet / base).
 */
export interface Ally {
  id: number;
  kind: 'dog' | 'turret' | 'drone' | 'smoke' | 'strike';
  /** the player whose squad it belongs to */
  ownerId: number;
  x: number;
  y: number;
  /** height off the ground (the drone flies) */
  z: number;
  /** enemy it's after (0 = none) */
  targetId: number;
  /** seconds until it can bite / shoot again */
  cooldown: number;
  /** turrets: seconds left before it packs up */
  life: number;
  /** which way it faces / aims, radians */
  angle: number;
  moving: boolean;
  animTime: number;
  /** dog: biting right now (renderer) */
  biting: boolean;
  /** per-ally randomness */
  seed: number;
  /** dog number (0, 1) so two dogs pick different targets and spots */
  index: number;
  /** dog: which side of its target it bites from (-1 left, 1 right), chosen once per target */
  side: number;
  /** dog: which way it faces (1 right, -1 left); only turns on a clear change of direction */
  face: number;
  /** smoke: cloud radius; strike: each bomb's blast radius */
  radius?: number;
  /** smoke (Choke): damage per second to those inside; strike: each bomb's damage */
  power?: number;
  /** strike: bombs per line, and how many lines (Carpet Bomb flies two) */
  total?: number;
  lines?: number;
}

/** Bullet positions are on the ground plane (see BULLET_Z). */
export interface Bullet {
  id: number;
  ownerId: number;
  team: Team;
  gun: GunId;
  x: number;
  y: number;
  /** where it was fired from (for shooting over low cover) */
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  /** px left before it expires, of maxRange */
  range: number;
  maxRange: number;
  damage: number;
  size: number;
  color: string;
  /** enemies it can still pass through */
  pierce: number;
  /** ids already hit (a piercing round hits each enemy once) */
  hits: number[];
  /** mortar shell: arcs over everything and bursts where it lands (range runs out) */
  lob?: boolean;
  /** fired from above (drone): flies over cover, still hits people */
  noWalls?: boolean;
  /** Penetration: extra chance to pass low cover */
  pen?: number;
  /** damage-report source when it isn't `gun` (Rex's sidearm, rounds a Siege Wall sent back) */
  src?: string;
  /** a smoke canister: where it lands it leaves a cloud */
  cloud?: { life: number; radius: number; dps: number };
  /** low cover it already sailed over */
  passed: number[];
  blast: number;
  knockback: number;
}

export type PickupKind = 'xp' | 'heart' | 'shield' | 'magnet' | 'chest';

/** Things on the ground you walk over: XP gems, hearts, shields, magnets, chests. */
export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  value: number;
  /** being pulled toward the player */
  pull: boolean;
  speed: number;
}

export type DeathCause = 'shot' | 'blast' | 'fire' | 'melee';

export type GameEvent =
  | { type: 'deploy'; ownerId: number; kind: 'turret' | 'smoke'; x: number; y: number }
  | { type: 'airstrike'; ownerId: number; phase: 'flare' | 'run'; x: number; y: number; angle: number }
  | { type: 'shot'; ownerId: number; /** who actually pulled the trigger (an operator, or the owner) */ by: number; x: number; y: number; gun: GunId }
  | { type: 'hit'; targetId: number; ownerId: number; x: number; y: number; damage: number }
  | {
      type: 'death';
      id: number;
      killerId: number;
      x: number;
      y: number;
      kind: string;
      /** what the body looked like, and which way it falls (for the corpse) */
      colors: Human['colors'];
      facing: Facing;
      fall: 1 | -1;
      footX: number;
      footY: number;
      /** what killed them, and the push of the killing hit (px/s), so the body can fall to match */
      cause: DeathCause;
      knockX: number;
      knockY: number;
    }
  | { type: 'impact'; x: number; y: number; kind: ObstacleKind | 'shield' }
  | { type: 'destroy'; x: number; y: number; w: number; h: number; kind: ObstacleKind }
  | { type: 'explosion'; x: number; y: number; r: number }
  | { type: 'pickup'; id: number; kind: PickupKind; x: number; y: number; value: number }
  | { type: 'levelup'; id: number; level: number }
  | { type: 'evolve'; id: number; /** undefined = the Medic */ gun?: GunId; name: string }
  | { type: 'elite'; x: number; y: number }
  | { type: 'squad'; x: number; y: number }
  | { type: 'operator'; ownerId: number; id: number; role: OperatorRole }
  | { type: 'assault' }
  | { type: 'mission'; phase: 'start' | 'complete' | 'failed'; id: number; kind: MissionKind; x: number; y: number }
  | { type: 'dodge'; id: number; x: number; y: number }
  | { type: 'down'; id: number; x: number; y: number }
  | { type: 'revive'; id: number; by: number; x: number; y: number }
  | { type: 'tank'; x: number; y: number }
  | { type: 'boss'; phase: 'arrive' | 'down'; id: BossId; name: string; x: number; y: number }
  | { type: 'bossMove'; id: BossId; move: 'wind' | 'charge' | 'barrage' | 'rally'; x: number; y: number }
  | { type: 'area'; area: number; name: string; biome: BiomeId };

export type MissionKind = 'hvt' | 'cargo' | 'nest' | 'rescue';

/** A side objective out on the map (see missions.ts). */
export interface Mission {
  id: number;
  kind: MissionKind;
  /** the site's centre (feet coordinates) */
  x: number;
  y: number;
  startedAt: number;
  expiresAt: number;
  state: 'active' | 'complete' | 'failed';
  /** runTime when it ended (the client shows the result for a moment) */
  endedAt: number;
  /** everyone spawned for it, and the ones that must die (Warlord, MG gunners) */
  enemyIds: number[];
  targetIds: number[];
  /** cargo obstacle ids still to destroy, and how many there were */
  cargoIds: number[];
  cargoTotal: number;
  /** rescue: the hostage, and seconds of you standing next to them */
  vip: { x: number; y: number; progress: number } | null;
}

/** playing ⇄ levelup (choosing a card) … → gameover */
export type Phase = 'playing' | 'levelup' | 'gameover';

/** Spawning schedule state (see director.ts). */
export interface DirectorState {
  spawnAcc: number;
  nextElite: number;
  nextSwarm: number;
  nextTank: number;
  /** mini-bosses already sent (one at each of BOSS_TIMES) */
  bosses: number;
  /** the final assault has begun (after RUN_LENGTH) */
  assault: boolean;
}

export interface World {
  tick: number;
  /** seconds since creation (keeps running while the level-up screen is open) */
  time: number;
  /** seconds actually played: drives the spawn schedule and the final assault */
  runTime: number;
  width: number;
  height: number;
  humans: Human[];
  /** the player's squad members */
  squad: Operator[];
  /** dogs, turrets and drones the specialists field */
  allies: Ally[];
  bullets: Bullet[];
  pickups: Pickup[];
  hazards: Hazard[];
  stats: RunStats;
  nextId: number;
  rng: { seed: number };
  levelSeed: number;
  /** Events produced during the last step; consumers read then the next step clears them. */
  events: GameEvent[];
  /** events raised between steps, delivered with the next step */
  queued: GameEvent[];
  kills: number;
  phase: Phase;
  /** off in tests that want a quiet arena */
  spawning: boolean;
  director: DirectorState;
  missions: Mission[];
  nextMissionAt: number;
  area: number;
  level: Level;
  // --- derived from `level` / positions (rebuild, don't serialize) ---
  nav: NavGrid;
  /** cells connected to the player spawn */
  reach: Uint8Array;
  spawnPoints: Vec[];
  /** distance-to-player field over the nav grid that the horde follows */
  flow: Int32Array;
  flowTimer: number;
  obsGrid: SpatialGrid<Obstacle>;
  cover: CoverSpot[];
  coverGrid: SpatialGrid<CoverSpot>;
  humanGrid: SpatialGrid<Human>;
}
