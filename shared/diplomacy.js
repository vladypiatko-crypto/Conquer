// Diplomacy: alliances, peace treaties, gifts and chat.
// Alliances are teams. Members never fight each other, can send each other ships,
// marines and resources, and win together. Leaving an alliance is a betrayal.
import { getFaction, pushEvent, fleetPower } from './world.js';
import { worldRand } from './rng.js';

export const PEACE_TIME = 3600; // game-seconds a peace treaty holds
export const OFFER_TIME = 900; // game-seconds an offer stays open
export const HOSTILE_MEMORY = 1800; // how long an attack keeps two empires "at war"
export const BETRAYAL_MEMORY = 7200; // how long CPUs hold a grudge after a betrayal
export const DECLINE_COOLDOWN = 1200; // game-seconds before the same offer can be made again
export const MAX_CHAT = 40;
export const CHAT_LEN = 80;

const ALLIANCE_NAMES = [
  'Solar Accord', 'Iron Pact', 'Nova Coalition', 'Starfall Union', 'Eclipse League', 'Comet Covenant',
  'Nebula Entente', 'Void Concord', 'Aurora Compact', 'Pulsar Alliance', 'Meteor Brotherhood', 'Orbit Syndicate',
];

export function diplo(world) {
  if (!world.diplo) world.diplo = { alliances: [], peace: [], offers: [], hostile: {}, chat: [], seq: 0 };
  if (!world.diplo.cool) world.diplo.cool = {};
  return world.diplo;
}

const pairKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a);

export function allianceOf(world, fid) {
  if (fid == null) return null;
  for (const al of diplo(world).alliances) if (al.members.includes(fid)) return al;
  return null;
}

export function teamOf(world, fid) {
  const al = allianceOf(world, fid);
  return al ? al.members.slice() : [fid];
}

export function allied(world, a, b) {
  if (a == null || b == null || a === b) return false;
  const al = allianceOf(world, a);
  return !!al && al.members.includes(b);
}

export function peaceBetween(world, a, b) {
  if (a == null || b == null || a === b) return null;
  return diplo(world).peace.find((p) => ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && p.until > world.time) || null;
}

export function hostileSince(world, a, b) {
  if (a == null || b == null) return null;
  const t = diplo(world).hostile[pairKey(a, b)];
  return t != null && world.time - t < HOSTILE_MEMORY ? t : null;
}

// 'self' | 'ally' | 'peace' | 'war' | 'neutral'
export function relation(world, a, b) {
  if (a === b && a != null) return 'self';
  if (a == null || b == null) return 'neutral';
  if (allied(world, a, b)) return 'ally';
  if (peaceBetween(world, a, b)) return 'peace';
  if (hostileSince(world, a, b) != null) return 'war';
  return 'neutral';
}

// May `a` send warships at systems owned by `b`? (Newcomer shields are checked separately.)
export function canAttack(world, a, b) {
  if (b == null) return true;
  if (a === b) return false;
  return !allied(world, a, b) && !peaceBetween(world, a, b);
}

export function markHostile(world, a, b) {
  if (a == null || b == null || a === b) return;
  diplo(world).hostile[pairKey(a, b)] = world.time;
}

export function allianceCap(world) {
  const alive = world.factions.filter((f) => f.alive).length;
  return Math.max(2, Math.floor(alive / 2));
}

export function empirePower(world, fid) {
  let p = 0;
  for (const s of world.systems) if (s.owner === fid) p += fleetPower(s.ships) + s.troops * 0.6 + 12;
  for (const fl of world.fleets) if (fl.owner === fid) p += fleetPower(fl.ships) + fl.troops * 0.6;
  return p;
}

export function systemShare(world, fids) {
  const set = new Set(fids);
  let n = 0;
  for (const s of world.systems) if (set.has(s.owner)) n++;
  return n / world.systems.length;
}

export function chat(world, from, text, channel = 'all') {
  const d = diplo(world);
  const msg = { id: ++d.seq, from, text, ch: channel, t: world.time };
  d.chat.push(msg);
  if (d.chat.length > MAX_CHAT) d.chat.splice(0, d.chat.length - MAX_CHAT);
  return msg;
}

export function cleanChat(text) {
  // eslint-disable-next-line no-control-regex
  return String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_LEN);
}

function newAllianceName(world) {
  const used = new Set(diplo(world).alliances.map((a) => a.name));
  const free = ALLIANCE_NAMES.filter((n) => !used.has(n));
  if (!free.length) return 'Alliance ' + (diplo(world).seq + 1);
  return free[Math.floor(worldRand(world) * free.length)];
}

// Can `a` and `b` be in one alliance right now? Returns an error string or null.
export function allianceBlocker(world, a, b) {
  if (allied(world, a, b)) return 'Already allies';
  const A = allianceOf(world, a), B = allianceOf(world, b);
  if (A && B) return 'Both empires are already in alliances';
  const size = (A ? A.members.length : 1) + (B ? B.members.length : 1);
  if (size > allianceCap(world)) return `Alliances are capped at ${allianceCap(world)} empires`;
  return null;
}

function joinAlliance(world, a, b) {
  const d = diplo(world);
  const A = allianceOf(world, a), B = allianceOf(world, b);
  let al;
  if (A) { A.members.push(b); al = A; }
  else if (B) { B.members.push(a); al = B; }
  else {
    al = { id: ++d.seq, name: newAllianceName(world), members: [a, b], founded: world.time };
    d.alliances.push(al);
  }
  // Allies are at peace with each other by definition: clear grudges and stale offers.
  for (const m of al.members) for (const n of al.members) if (m < n) delete d.hostile[pairKey(m, n)];
  d.offers = d.offers.filter((o) => !(al.members.includes(o.from) && al.members.includes(o.to)));
  return al;
}

export function removeFromAlliance(world, fid) {
  const d = diplo(world);
  const al = allianceOf(world, fid);
  if (!al) return null;
  al.members = al.members.filter((m) => m !== fid);
  if (al.members.length < 2) d.alliances = d.alliances.filter((x) => x !== al);
  return al;
}

// ---------- the actions behind player commands ----------
const fail = (error) => ({ ok: false, error });

export function propose(world, from, to, kind) {
  const d = diplo(world);
  const target = getFaction(world, to);
  if (!target || !target.alive || target.retired) return fail('That empire is gone');
  if (to === from) return fail('That is you');
  if (kind === 'alliance') {
    const err = allianceBlocker(world, from, to);
    if (err) return fail(err);
  } else if (kind === 'peace') {
    if (allied(world, from, to)) return fail('You are allies already');
    if (peaceBetween(world, from, to)) return fail('You already have peace');
  } else return fail('Unknown offer');
  if (d.offers.some((o) => o.from === from && o.to === to && o.kind === kind)) return fail('Offer already sent');
  const cool = d.cool[from + ':' + to + ':' + kind];
  if (cool != null && world.time - cool < DECLINE_COOLDOWN) return fail(`${target.name} turned you down. Try again later`);
  // They already offered us the same thing: just accept it.
  const theirs = d.offers.find((o) => o.from === to && o.to === from && o.kind === kind);
  if (theirs) return respond(world, from, theirs.id, true);
  if (d.offers.filter((o) => o.from === from).length >= 4) return fail('Too many open offers');
  const offer = { id: ++d.seq, kind, from, to, t: world.time, expires: world.time + OFFER_TIME };
  d.offers.push(offer);
  pushEvent(world, { type: 'offer', kind, from, to, offer: offer.id });
  return { ok: true, offer: offer.id };
}

export function respond(world, fid, offerId, accept) {
  const d = diplo(world);
  const offer = d.offers.find((o) => o.id === offerId);
  if (!offer || offer.to !== fid) return fail('That offer is no longer open');
  d.offers = d.offers.filter((o) => o !== offer);
  const from = getFaction(world, offer.from);
  if (!from || !from.alive) return fail('That empire is gone');
  if (!accept) {
    d.cool[offer.from + ':' + fid + ':' + offer.kind] = world.time;
    pushEvent(world, { type: 'declined', kind: offer.kind, from: offer.from, to: fid });
    return { ok: true };
  }
  if (offer.kind === 'alliance') {
    const err = allianceBlocker(world, offer.from, fid);
    if (err) return fail(err);
    const al = joinAlliance(world, offer.from, fid);
    pushEvent(world, { type: 'alliance', from: offer.from, to: fid, alliance: al.id, name: al.name });
  } else {
    d.peace = d.peace.filter((p) => !((p.a === offer.from && p.b === fid) || (p.a === fid && p.b === offer.from)));
    d.peace.push({ a: offer.from, b: fid, until: world.time + PEACE_TIME });
    delete d.hostile[pairKey(offer.from, fid)];
    pushEvent(world, { type: 'peace', from: offer.from, to: fid, until: world.time + PEACE_TIME });
  }
  return { ok: true };
}

export function betray(world, fid) {
  const al = allianceOf(world, fid);
  if (!al) return fail('You are not in an alliance');
  const victims = al.members.filter((m) => m !== fid);
  removeFromAlliance(world, fid);
  for (const v of victims) markHostile(world, fid, v);
  const f = getFaction(world, fid);
  f.betrayedAt = world.time;
  pushEvent(world, { type: 'betrayal', owner: fid, victims, name: al.name });
  return { ok: true };
}

export function gift(world, from, to, c, m) {
  const f = getFaction(world, from), t = getFaction(world, to);
  if (!t || !t.alive || to === from) return fail('Pick another empire');
  c = Math.floor(Number(c) || 0);
  m = Math.floor(Number(m) || 0);
  if (c < 0 || m < 0 || c + m <= 0) return fail('Pick an amount');
  if (c > f.credits || m > f.metal) return fail('Not enough resources');
  f.credits -= c; f.metal -= m;
  t.credits += c; t.metal += m;
  pushEvent(world, { type: 'gift', from, to, c, m });
  if (t.isBot) {
    t.favor = t.favor || {};
    t.favor[from] = (t.favor[from] || 0) + c + m * 1.5;
    if (c + m >= 100) botSay(world, t, 'thanks');
  }
  return { ok: true };
}

// ---------- housekeeping + CPU diplomacy, called every sim step ----------
const BOT_LINES = {
  allianceYes: ['Our fleets fly together now.', 'Together we rule the stars.', 'An alliance it is, commander.', 'Agreed. Watch our backs.'],
  allianceNo: ['We walk alone.', 'Never!', 'You are not worthy of us.', 'Ask again when you are stronger.'],
  peaceYes: ['Peace. For now.', 'Very well, we will hold fire.', 'A truce suits us.'],
  peaceNo: ['Your worlds will be ours.', 'No peace for the weak!', 'We smell fear.'],
  betray: ['Nothing personal. Just conquest.', 'Our alliance has run its course.', 'You grew too strong, old friend.'],
  thanks: ['Your gift is noted.', 'Generous. We will remember.'],
};

function botSay(world, f, kind) {
  const lines = BOT_LINES[kind];
  chat(world, f.id, lines[Math.floor(worldRand(world) * lines.length)]);
}

function botLikes(world, bot, other) {
  // Positive means the CPU is inclined to say yes.
  const favor = (bot.favor && bot.favor[other.id]) || 0;
  let score = Math.min(1.2, favor / 600);
  if (other.betrayedAt != null && world.time - other.betrayedAt < BETRAYAL_MEMORY) score -= 1.2;
  const h = hostileSince(world, bot.id, other.id);
  if (h != null) score -= 0.6;
  return score;
}

function botDecide(world, bot, offer) {
  const other = getFaction(world, offer.from);
  if (!other) return false;
  const like = botLikes(world, bot, other);
  const mine = empirePower(world, bot.id), theirs = empirePower(world, other.id);
  const r = worldRand(world) * 0.5;
  if (offer.kind === 'peace') {
    // Weaker CPUs like peace; strong ones want your worlds, unless busy on another front.
    const fear = theirs / Math.max(1, mine);
    const busy = world.factions.some((f) => f.alive && f.id !== other.id && f.id !== bot.id
      && hostileSince(world, bot.id, f.id) != null && empirePower(world, f.id) > theirs) ? 0.45 : 0;
    return like + busy + (fear > 1.1 ? 0.6 : fear > 0.7 ? 0.1 : -0.5) + r > 0.3;
  }
  if (allianceBlocker(world, offer.from, bot.id)) return false;
  // Alliances: worth it against a common threat, or to rule a weaker partner.
  const leader = world.factions.filter((f) => f.alive && f.id !== bot.id && f.id !== other.id)
    .reduce((best, f) => Math.max(best, empirePower(world, f.id)), 0);
  const threat = leader > mine * 1.2 ? 0.5 : 0;
  const balance = theirs < mine * 1.4 ? 0.2 : -0.3;
  return like + threat + balance + r > 0.45;
}

export function tickDiplomacy(world) {
  const d = diplo(world);
  const t = world.time;
  if (d.offers.length) {
    for (const o of d.offers.slice()) {
      if (o.expires <= t) { d.offers = d.offers.filter((x) => x !== o); continue; }
      const to = getFaction(world, o.to);
      if (!to || !to.alive) { d.offers = d.offers.filter((x) => x !== o); continue; }
      if (to.isBot && t - o.t >= 4) {
        const yes = botDecide(world, to, o);
        const r = respond(world, to.id, o.id, yes);
        // CPUs talk to humans; between themselves only alliances are worth announcing.
        const human = !getFaction(world, o.from)?.isBot;
        if (r.ok && (human || (yes && o.kind === 'alliance'))) {
          botSay(world, to, o.kind === 'alliance' ? (yes ? 'allianceYes' : 'allianceNo') : (yes ? 'peaceYes' : 'peaceNo'));
        }
      }
    }
  }
  if (d.peace.length && d.peace.some((p) => p.until <= t)) d.peace = d.peace.filter((p) => p.until > t);
  for (const k in d.cool) if (t - d.cool[k] > DECLINE_COOLDOWN) delete d.cool[k];
  for (const k in d.hostile) if (t - d.hostile[k] > HOSTILE_MEMORY * 2) delete d.hostile[k];
  // Dead empires leave their alliances.
  for (const al of d.alliances.slice()) {
    for (const m of al.members.slice()) {
      const f = getFaction(world, m);
      if (!f || !f.alive) removeFromAlliance(world, m);
    }
  }
}

// Called on a CPU's think: offer peace when losing, look for allies against the leader,
// and sometimes stab an ally in the back when it gets too big.
export function botDiplomacy(world, bot) {
  if (worldRand(world) > 0.25) return;
  const d = diplo(world);
  const alive = world.factions.filter((f) => f.alive && f.id !== bot.id && !f.retired);
  if (!alive.length) return;
  const mine = empirePower(world, bot.id);
  const al = allianceOf(world, bot.id);
  // Betrayal: our ally is close to winning without us.
  if (al && world.time - al.founded > PEACE_TIME) {
    for (const m of al.members) {
      if (m === bot.id) continue;
      const share = systemShare(world, [m]);
      if (share > 0.42 && worldRand(world) < (bot.difficulty === 'hard' ? 0.35 : 0.15)) {
        betray(world, bot.id);
        botSay(world, bot, 'betray');
        return;
      }
    }
  }
  const pending = (to, kind) => d.offers.some((o) => o.from === bot.id && o.to === to && o.kind === kind);
  // Losing a war: sue for peace.
  for (const f of alive) {
    if (hostileSince(world, bot.id, f.id) == null || peaceBetween(world, bot.id, f.id) || allied(world, bot.id, f.id)) continue;
    if (empirePower(world, f.id) > mine * 1.6 && !pending(f.id, 'peace')) {
      propose(world, bot.id, f.id, 'peace');
      return;
    }
  }
  // Someone is running away with the galaxy: team up with another non-leader.
  const ranked = alive.slice().sort((a, b) => empirePower(world, b.id) - empirePower(world, a.id));
  const leader = ranked[0];
  if (!al && empirePower(world, leader.id) > mine * 1.3 && systemShare(world, [leader.id]) > 0.22) {
    const partner = ranked.find((f) => f.id !== leader.id && !allianceBlocker(world, bot.id, f.id)
      && hostileSince(world, bot.id, f.id) == null && !pending(f.id, 'alliance'));
    if (partner) propose(world, bot.id, partner.id, 'alliance');
  }
}
