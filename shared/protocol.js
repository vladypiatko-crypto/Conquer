// What goes over the wire. Static galaxy data is sent once; after that only what changes.
const DYN_KEYS = ['owner', 'buildings', 'roads', 'rev', 'station', 'bq', 'uq', 'ships', 'troops', 'stHp', 'defHp', 'popAcc'];

export function dynamicState(world) {
  return {
    time: world.time,
    speed: world.speed,
    rng: world.rng,
    nextId: world.nextId,
    eventSeq: world.eventSeq,
    ended: world.ended,
    victory: world.victory,
    diplo: world.diplo,
    factions: world.factions,
    fleets: world.fleets,
    events: world.events.slice(-40),
    systems: world.systems.map((s) => {
      const o = { id: s.id };
      for (const k of DYN_KEYS) o[k] = s[k];
      return o;
    }),
  };
}

export function applyDynamic(world, dyn) {
  for (const k of ['time', 'speed', 'rng', 'nextId', 'eventSeq', 'ended', 'victory', 'diplo', 'factions', 'fleets']) {
    if (dyn[k] !== undefined) world[k] = dyn[k];
  }
  const seen = new Set(world.events.map((e) => e.id));
  for (const e of dyn.events) if (!seen.has(e.id)) world.events.push(e);
  if (world.events.length > 160) world.events.splice(0, world.events.length - 160);
  for (const d of dyn.systems) {
    const s = world.systems[d.id];
    if (!s) continue;
    for (const k of DYN_KEYS) s[k] = d[k];
  }
}
