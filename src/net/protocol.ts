import type { GunId } from '../shared/guns';
import type { Obstacle } from '../shared/level';
import type { UpgradeId } from '../shared/meta';
import type { GameEvent, GunState, InputState, Mission, Phase, Progression, RunStats } from '../shared/types';
import { Reader, Writer } from './codec';
import type { Meta } from './snapshot';

/**
 * Co-op messages. The host runs the game; guests send inputs and card picks, and get back
 * snapshots (unreliable, see snapshot.ts) plus everything that must arrive (reliable, JSON here).
 */

/** guest → host, reliable */
export type GuestMsg =
  /** `key`: private to this guest for the session, so a reconnect gets the same player back */
  | { t: 'hello'; name: string; lead: GunId; upgrades: Partial<Record<UpgradeId, number>>; key?: string; game?: 'shooter' | 'golf' }
  | { t: 'act'; a: 'choose' | 'reroll' | 'skip' | 'banish'; i?: number }
  | { t: 'chat'; text: string }
  /** the successor has the game and is ready to take over */
  | { t: 'taken' }
  /** golf (its own messages: see src/golf/client/net.ts) */
  | { t: 'golf'; m: unknown };

/** A chat line as everyone sees it (the host relays every message, so all see the same order). */
export interface ChatLine {
  from: string;
  text: string;
  /** player number for the name colour (-1: a system notice) */
  color: number;
}

export const CHAT_MAX = 140;
/** what a chat message may contain: trimmed, one line, not too long */
export const cleanChat = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, CHAT_MAX)
    : '';
export const NAME_MAX = 16;
/** A player name: one line, no control characters, spaces squeezed, at most NAME_MAX characters. */
export const cleanName = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NAME_MAX)
        .trim()
    : '';
/** quick phrases (number keys while the chat box is open; buttons on touch) */
export const QUICK_CHAT = ['Revive me!', 'On my way', 'Boss here!', 'Need help!', 'Nice!'];

/** What a guest sees on the lobby list. */
export interface LobbyPlayer {
  name: string;
  lead: GunId;
  host?: boolean;
}

/** Slow-changing run state. */
export interface RunState {
  phase: Phase;
  runTime: number;
  kills: number;
  assault: boolean;
  stats: RunStats;
  missions: Mission[];
}

/** One guest's own build: their level-up screen and HUD. */
export interface PrivateState {
  prog: Progression;
  guns: GunState[];
  stamina: number;
  winded: boolean;
}

export interface ObstacleDiff {
  add: Obstacle[];
  del: number[];
  /** damaged cover: [id, hp] */
  hp: [number, number][];
}

/** host → guest, reliable */
export type HostMsg =
  | { t: 'golf'; m: unknown }
  | { t: 'lobby'; players: LobbyPlayer[] }
  | { t: 'start'; seed: number; area: number; you: number }
  | {
      t: 'tick';
      /** game events since the last tick message (shots, hits, deaths, banners…) */
      ev: GameEvent[];
      meta?: Meta[];
      /** new palette entries [index, colour] */
      pal?: [number, string][];
      obs?: ObstacleDiff;
      st?: RunState;
      me?: PrivateState;
    }
  /** the host went back to the title: the run's over, stay in the room */
  | { t: 'stop' }
  | ({ t: 'chat' } & ChatLine)
  /** the host is leaving; `to` is taking over (link drops until then are expected) */
  | { t: 'migrating'; to: string }
  /**
   * To the successor: the whole game (saveWorld, gzipped, base64), which player is yours, which
   * player the leaving host had, who's playing which player, who's a bot, and each guest's rejoin key.
   */
  | { t: 'handoff'; state: string; you: number; oldHost: number; roster: { peer: number; playerId: number }[]; bots: number[]; keys?: [string, number][] }
  | { t: 'end'; reason: string };

// --- inputs (guest → host, unreliable, binary) -------------------------------------------------

/**
 * A dodge press is an edge, and an unreliable packet can be lost, so the guest counts presses and
 * the host rolls whenever the count changes.
 */
export interface NetInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  fire: boolean;
  reload: boolean;
  sprint: boolean;
  dodges: number;
}

export const INPUT_TAG = 0x49;

export function encodeInput(i: NetInput): ArrayBuffer {
  const o = new Writer();
  o.u8(INPUT_TAG);
  o.u32(i.seq);
  o.i8(i.moveX * 127);
  o.i8(i.moveY * 127);
  o.f32(i.aimX);
  o.f32(i.aimY);
  o.u8((i.fire ? 1 : 0) | (i.reload ? 2 : 0) | (i.sprint ? 4 : 0));
  o.u8(i.dodges & 255);
  return o.done();
}

export function decodeInput(buf: ArrayBuffer): NetInput | null {
  if (buf.byteLength < 17) return null;
  const r = new Reader(buf);
  if (r.u8() !== INPUT_TAG) return null;
  const seq = r.u32();
  const moveX = r.i8() / 127;
  const moveY = r.i8() / 127;
  const aimX = r.f32();
  const aimY = r.f32();
  const f = r.u8();
  return { seq, moveX, moveY, aimX, aimY, fire: !!(f & 1), reload: !!(f & 2), sprint: !!(f & 4), dodges: r.u8() };
}

/** Turns the latest net input into this tick's InputState (rolling once per new dodge press). */
export function toInputState(i: NetInput, lastDodges: number): { input: InputState; dodges: number } {
  const ml = Math.hypot(i.moveX, i.moveY);
  const k = ml > 1 ? 1 / ml : 1;
  return {
    input: { moveX: i.moveX * k, moveY: i.moveY * k, aimX: i.aimX, aimY: i.aimY, fire: i.fire, reload: i.reload, sprint: i.sprint, dodge: i.dodges !== lastDodges },
    dodges: i.dodges,
  };
}
