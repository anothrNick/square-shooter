import { DISCS, FLAT, simThrow, type Release } from '../src/golf/disc';

// For each disc: launch speed, then flat / hyzer / anhyzer / soft / headwind throws:
// distance where it stops, how far right it got at most, where it ended up sideways (+ right), apex, time.
const fmt = (n: number, w = 6) => n.toFixed(1).padStart(w);
function row(label: string, d: (typeof DISCS)[number], r: Release, wind = { x: 0, y: 0 }) {
  const { s, path } = simThrow(d, r, { wind }, 1);
  let maxR = 0;
  let ang = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    maxR = Math.max(maxR, p.y);
    const n = path[i + 1];
    // the angle it comes down at, over its last step in the air
    if (n && p.mode === 'flight' && n.mode !== 'flight') ang = (Math.atan2(p.z - n.z, Math.hypot(n.x - p.x, n.y - p.y)) * 180) / Math.PI;
  }
  const landSide = s.landY ?? 0;
  return `${label.padEnd(9)} land ${fmt(s.landX ?? 0)} stop ${fmt(s.x)}  maxR ${fmt(maxR, 5)}  landSide ${fmt(landSide, 6)} endSide ${fmt(s.y, 6)}  apex ${fmt(s.apex, 5)}  t ${fmt(s.t, 4)}  descent ${ang.toFixed(0)}°`;
}
for (const d of DISCS) {
  console.log(`\n${d.name} ${d.speed}/${d.glide}/${d.turn}/${d.fade}  v=${d.v.toFixed(1)} m/s  target ${d.target}`);
  console.log(row('flat', d, FLAT));
  console.log(row('hyzer20', d, { ...FLAT, hyzer: 20 }));
  console.log(row('anhyz20', d, { ...FLAT, hyzer: -20 }));
  console.log(row('soft70', d, { ...FLAT, power: 0.7 }));
  console.log(row('hard115', d, { ...FLAT, power: 1.15 }));
  console.log(row('head5', d, FLAT, { x: -5, y: 0 }));
  console.log(row('tail5', d, FLAT, { x: 5, y: 0 }));
  console.log(row('nose+6', d, { ...FLAT, nose: 6 }));
}
