import type { GunId } from './guns';

/** Every gun is carried by a squad member. The leader (you) carries the starting pistol. */
export type OperatorRole = GunId | 'medic';

export interface OperatorInfo {
  callsign: string;
  /** what the card and HUD call them */
  role: string;
  shirt: string;
  pants: string;
  skin: string;
}

export const OPERATORS: Record<OperatorRole, OperatorInfo> = {
  pistol: { callsign: 'Ace', role: 'Gunslinger', shirt: '#9a9a9a', pants: '#333333', skin: '#f7c19b' },
  smg: { callsign: 'Viper', role: 'Runner', shirt: '#7a6a48', pants: '#3a3428', skin: '#c68e5d' },
  shotgun: { callsign: 'Tank', role: 'Breacher', shirt: '#3a3f46', pants: '#22262b', skin: '#e8b48a' },
  rifle: { callsign: 'Hawk', role: 'Marksman', shirt: '#4b5a3a', pants: '#2c3324', skin: '#876127' },
  flamer: { callsign: 'Torch', role: 'Pyro', shirt: '#6a3a22', pants: '#2a1a12', skin: '#f7c19b' },
  launcher: { callsign: 'Boom', role: 'Grenadier', shirt: '#5f5f3c', pants: '#2e2e1e', skin: '#c68e5d' },
  k9: { callsign: 'Rex', role: 'K9 Handler', shirt: '#5c4a3a', pants: '#2e2a26', skin: '#e8b48a' },
  mortar: { callsign: 'Thump', role: 'Mortarman', shirt: '#5a5a3a', pants: '#2f2f22', skin: '#876127' },
  turret: { callsign: 'Wrench', role: 'Engineer', shirt: '#9a6a2a', pants: '#3a3226', skin: '#f7c19b' },
  shield: { callsign: 'Bulwark', role: 'Shield', shirt: '#2f3846', pants: '#1c222b', skin: '#c68e5d' },
  drone: { callsign: 'Ghost', role: 'Drone Pilot', shirt: '#3d4450', pants: '#24282f', skin: '#e8b48a' },
  sniper: { callsign: 'Longshot', role: 'Sniper', shirt: '#55623e', pants: '#2c3322', skin: '#c68e5d' },
  smoke: { callsign: 'Haze', role: 'Smoke', shirt: '#5c6268', pants: '#2b2f33', skin: '#f7c19b' },
  radio: { callsign: 'Sparks', role: 'Radio Operator', shirt: '#6a5a3a', pants: '#302a1e', skin: '#876127' },
  medic: { callsign: 'Doc', role: 'Medic', shirt: '#6f879c', pants: '#2f3640', skin: '#876127' },
  // tank weapons are never carried by your squad
  cannon: { callsign: '-', role: '-', shirt: '#555555', pants: '#333333', skin: '#c68e5d' },
  mg: { callsign: '-', role: '-', shirt: '#555555', pants: '#333333', skin: '#c68e5d' },
};

/**
 * Operators you can start the run as (you carry their kit yourself). The pistol is the classic
 * start; Bulwark and Doc only ever join as squad members.
 */
export const LEADS: GunId[] = ['pistol', 'smg', 'shotgun', 'rifle', 'flamer', 'launcher', 'k9', 'mortar', 'turret', 'drone', 'sniper', 'smoke', 'radio'];

/** Who carries a gun in this player's squad: you for your own (first) kit, else its operator. */
export const carrierName = (h: { guns: { id: GunId }[] }, id: OperatorRole) => (h.guns[0]?.id === id ? 'You' : OPERATORS[id].callsign);
