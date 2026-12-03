import type { GunId } from './guns';

/** Every gun is carried by a squad member. The leader (you) carries the starting pistol. */
export type OperatorRole = GunId | 'medic';

export interface OperatorInfo {
  callsign: string;
  /** what the card and HUD call them */
  role: string;
  shirt: string;
  pants: string;
}

export const OPERATORS: Record<OperatorRole, OperatorInfo> = {
  pistol: { callsign: 'You', role: 'Lead', shirt: '#9a9a9a', pants: '#333333' },
  smg: { callsign: 'Viper', role: 'Runner', shirt: '#7a6a48', pants: '#3a3428' },
  shotgun: { callsign: 'Tank', role: 'Breacher', shirt: '#3a3f46', pants: '#22262b' },
  rifle: { callsign: 'Hawk', role: 'Marksman', shirt: '#4b5a3a', pants: '#2c3324' },
  flamer: { callsign: 'Torch', role: 'Pyro', shirt: '#6a3a22', pants: '#2a1a12' },
  launcher: { callsign: 'Boom', role: 'Grenadier', shirt: '#5f5f3c', pants: '#2e2e1e' },
  k9: { callsign: 'Rex', role: 'K9 Handler', shirt: '#5c4a3a', pants: '#2e2a26' },
  mortar: { callsign: 'Thump', role: 'Mortarman', shirt: '#5a5a3a', pants: '#2f2f22' },
  turret: { callsign: 'Wrench', role: 'Engineer', shirt: '#9a6a2a', pants: '#3a3226' },
  shield: { callsign: 'Bulwark', role: 'Shield', shirt: '#2f3846', pants: '#1c222b' },
  drone: { callsign: 'Ghost', role: 'Drone Pilot', shirt: '#3d4450', pants: '#24282f' },
  medic: { callsign: 'Doc', role: 'Medic', shirt: '#6f879c', pants: '#2f3640' },
  // tank weapons are never carried by your squad
  cannon: { callsign: '-', role: '-', shirt: '#555555', pants: '#333333' },
  mg: { callsign: '-', role: '-', shirt: '#555555', pants: '#333333' },
};
