// All game balance numbers live here. Times are in game-seconds.
// A world's `speed` multiplies how fast game time passes (1 = real time).

export const MAX_LEVEL = 8;
export const MAX_QUEUE = 5;
export const MAX_ROUNDS = 8;
export const VICTORY_SHARE = 0.7;

export const SPEEDS = {
  chill: { name: 'Chill', mult: 1, desc: 'Real time. A war that lasts days.' },
  fast: { name: 'Fast', mult: 4, desc: '4x speed. Good for a few sessions.' },
  blitz: { name: 'Blitz', mult: 15, desc: '15x speed. Conquer in one sitting.' },
};

export const DIFFICULTY = {
  easy: { name: 'Easy', income: 0.75, think: 35, margin: 2.2, econ: 0.65 },
  normal: { name: 'Normal', income: 1.0, think: 18, margin: 1.6, econ: 0.55 },
  hard: { name: 'Hard', income: 1.3, think: 9, margin: 1.25, econ: 0.5 },
};

export const PLANET_TYPES = {
  terran: { name: 'Terran', credits: 1.3, metal: 1.0, ground: 1.1, weight: 3 },
  ocean: { name: 'Ocean', credits: 1.25, metal: 0.8, ground: 1.2, weight: 2 },
  desert: { name: 'Desert', credits: 0.95, metal: 1.2, ground: 1.0, weight: 3 },
  ice: { name: 'Ice', credits: 0.85, metal: 1.15, ground: 1.15, weight: 2 },
  lava: { name: 'Volcanic', credits: 0.7, metal: 1.6, ground: 0.9, weight: 2 },
  gas: { name: 'Gas Giant', credits: 1.15, metal: 0.7, ground: 1.0, weight: 2 },
  barren: { name: 'Barren', credits: 0.6, metal: 1.45, ground: 0.95, weight: 3 },
  toxic: { name: 'Toxic', credits: 0.85, metal: 1.3, ground: 1.3, weight: 2 },
};

export const SIZE_NAMES = ['', 'Small', 'Medium', 'Large'];
export const SIZE_SLOTS = [0, 3, 4, 5];

export const BUILDINGS = {
  town: {
    name: 'Town',
    cost: { c: 150, m: 50 },
    time: 45,
    desc: 'Pays taxes. More credits every second.',
  },
  factory: {
    name: 'Factory',
    cost: { c: 120, m: 80 },
    time: 45,
    desc: 'Smelts metal for ships and upgrades.',
  },
  shipyard: {
    name: 'Shipyard',
    cost: { c: 250, m: 150 },
    time: 90,
    desc: 'Builds warships. Levels unlock bigger hulls and faster builds.',
  },
  barracks: {
    name: 'Barracks',
    cost: { c: 180, m: 100 },
    time: 60,
    desc: 'Trains marines. Marines invade planets and hold them.',
  },
  defense: {
    name: 'Defense Grid',
    cost: { c: 200, m: 200 },
    time: 75,
    desc: 'Ground cannons that blast fleets in orbit.',
  },
  station: {
    name: 'Space Station',
    cost: { c: 400, m: 300 },
    time: 120,
    orbital: true,
    desc: 'Orbital fortress. Fights invaders, speeds shipbuilding, unlocks Dreadnoughts.',
  },
};

export const SHIP_TYPES = ['fighter', 'corvette', 'transport', 'frigate', 'cruiser', 'dreadnought'];

export const UNITS = {
  fighter: {
    name: 'Fighter', cost: { c: 40, m: 15 }, time: 12, atk: 4, hp: 12, speed: 2.4, cap: 0, upkeep: 0.015,
    req: { shipyard: 1 }, desc: 'Fast and cheap. Great for swarming.',
  },
  corvette: {
    name: 'Corvette', cost: { c: 90, m: 45 }, time: 25, atk: 9, hp: 30, speed: 2.0, cap: 2, upkeep: 0.03,
    req: { shipyard: 1 }, desc: 'Solid escort. Carries 2 marines.',
  },
  transport: {
    name: 'Transport', cost: { c: 80, m: 60 }, time: 25, atk: 0, hp: 45, speed: 1.8, cap: 20, upkeep: 0.02,
    req: { shipyard: 1 }, desc: 'Unarmed. Carries 20 marines for invasions.',
  },
  frigate: {
    name: 'Frigate', cost: { c: 220, m: 130 }, time: 50, atk: 22, hp: 80, speed: 1.6, cap: 4, upkeep: 0.07,
    req: { shipyard: 2 }, desc: 'Heavy guns. Needs Shipyard L2.',
  },
  cruiser: {
    name: 'Cruiser', cost: { c: 550, m: 350 }, time: 110, atk: 55, hp: 220, speed: 1.3, cap: 10, upkeep: 0.18,
    req: { shipyard: 3 }, desc: 'Line-of-battle ship. Needs Shipyard L3.',
  },
  dreadnought: {
    name: 'Dreadnought', cost: { c: 1600, m: 1100 }, time: 300, atk: 160, hp: 700, speed: 0.9, cap: 30, upkeep: 0.5,
    req: { shipyard: 4, station: 1 }, desc: 'Planet-breaker. Needs Shipyard L4 + Station.',
  },
  marine: {
    name: 'Marine', cost: { c: 15, m: 5 }, time: 4, atk: 0, hp: 0, speed: 0, cap: 0, upkeep: 0.004,
    req: { barracks: 1 }, desc: 'Ground troops. Ride in ships to invade.',
  },
};

export function levelCurve(level) {
  return level * (1 + 0.12 * (level - 1));
}

// Cost to build (level 1) or upgrade to `level`.
export function buildingCost(type, level) {
  const base = BUILDINGS[type].cost;
  const mult = Math.pow(1.7, level - 1);
  return { c: Math.round(base.c * mult), m: Math.round(base.m * mult) };
}

export function buildingTime(type, level) {
  return Math.round(BUILDINGS[type].time * Math.pow(1.55, level - 1));
}

export function stationStats(level) {
  return { atk: 30 * level, hp: 400 * level };
}

export function defenseStats(level) {
  return { atk: 15 * level, hp: 150 * level };
}

export const START = {
  credits: 600,
  metal: 400,
  ships: { fighter: 6, corvette: 2, transport: 2 },
  troops: 30,
  buildings: ['town', 'factory', 'shipyard', 'barracks'],
};

export const FACTION_COLORS = [
  '#ff4d5e', '#3fa9ff', '#52e36a', '#ffd23f', '#b56bff',
  '#ff8c2e', '#33f0e0', '#ff5ec4', '#c4ff3a', '#f4f4f4',
];

export const BOT_NAMES = [
  'Krell Dominion', 'Vexar Hive', 'Solari Union', 'Iron Syndicate', 'Nova Collective',
  'Zyth Swarm', 'Aurora Pact', 'Obsidian Order', 'Crimson Armada', 'Void Reavers',
  'Helix Republic', 'Quasar League', 'Ember Throne', 'Cobalt Fleet',
];
