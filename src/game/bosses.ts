// Signature mechanics for the eight bosses. Every trick is announced a turn ahead and has an answer the player already owns:
// step off marked squares, Defend, Shove, burst damage, or break the object on the field.
import { stream } from "./rng";
import { clamp, condDef, rollDice } from "./engine";
import type { GameState } from "./types";
import {
  addCond, dealDamage, healUnit, living, opponents, spawnSummon,
  type CEvent, type CombatState, type Combatant,
} from "./combat";

/** Squares about to be struck. They land on the start of the owner's next turn and hit everyone but the owner. */
export interface Mark { from: number; to: number; by: string; name: string; dice: string; bonus: number; dtype: string; color: string; cond?: { id: string; dur: number }; leaves?: string }
/** Per-boss memory. Plain data, because battles are saved between actions. */
export interface BossState { t: number; phase: number; wind?: string; guards: string[]; armor: number; air: boolean; verse: number; dmg: number; phyl?: string; cower?: boolean }

const LEN = 9;
const log = (ev: CEvent[], msg: string, cls = "bad") => ev.push({ t: "log", msg, cls });
const shout = (ev: CEvent[], text: string) => ev.push({ t: "boss", text });
const party = (cs: CombatState) => cs.units.filter((u) => u.kind === "companion").length;
const active = (cs: CombatState, c: Combatant) => opponents(cs, c).filter((u) => !u.downed);
const heavy = (c: Combatant, extra = 0) => `${2 + Math.floor(c.level / 2.5) + extra}d6`;
const alive = (cs: CombatState, id?: string) => cs.units.find((u) => u.id === id && !u.dead);
const guardsUp = (cs: CombatState, c: Combatant) => c.sig!.guards.filter((id) => alive(cs, id)).length;
export const newBossState = (): BossState => ({ t: 0, phase: 1, guards: [], armor: 0, air: false, verse: 0, dmg: 0 });
export const marksAt = (cs: CombatState, x: number) => (cs.arena.marks ?? []).filter((m) => x >= m.from && x <= m.to);
const syncMarks = (cs: CombatState, ev: CEvent[]) => ev.push({ t: "marks", marks: (cs.arena.marks ?? []).map((m) => ({ ...m })) });

function windUp(cs: CombatState, ev: CEvent[], c: Combatant, name: string, zones: [number, number][], m: Partial<Mark>, free = false) {
  cs.arena.marks = [...(cs.arena.marks ?? []), ...zones.filter(([a, b]) => a <= b).map(([from, to]) => ({ from, to, by: c.id, name, dice: heavy(c), bonus: c.castMod, dtype: c.wpn.dtype, color: "#ff3b30", ...m }))];
  c.sig!.wind = name;
  if (!free) c.actions--;
  c.reaction = false; // too busy winding up to punish anyone who steps away
  syncMarks(cs, ev);
  shout(ev, `⚠ ${name.toUpperCase()}`);
}
const around = (x: number, r: number): [number, number] => [clamp(x - r, 0, LEN - 1), clamp(x + r, 0, LEN - 1)];
/** The attack never lands: the boss was stunned, frozen, knocked out of the air or killed. */
export function cancelWind(cs: CombatState, ev: CEvent[], c: Combatant, why?: string) {
  if (!c.sig?.wind) return;
  if (why) log(ev, `${c.name} ${why}: ${c.sig.wind} is broken!`, "good");
  c.sig.wind = undefined; c.sig.air = false;
  cs.arena.marks = (cs.arena.marks ?? []).filter((m) => m.by !== c.id);
  syncMarks(cs, ev);
}
function strikeMarks(S: GameState, cs: CombatState, ev: CEvent[], c: Combatant) {
  const mine = (cs.arena.marks ?? []).filter((m) => m.by === c.id);
  const name = c.sig!.wind!;
  cs.arena.marks = (cs.arena.marks ?? []).filter((m) => m.by !== c.id);
  c.sig!.wind = undefined; c.sig!.air = false; c.actions--;
  log(ev, `${c.name} unleashes ${name}!`, "spell-e");
  let hitHeroes = 0;
  for (const m of mine) {
    ev.push({ t: "boom", from: m.from, to: m.to, color: m.color });
    for (const u of cs.units.filter((q) => q !== c && !q.dead && !q.downed && q.x >= m.from && q.x <= m.to)) {
      if (u.team !== c.team) hitHeroes++;
      if (m.dice) {
        const full = rollDice(stream("combat"), m.dice).total + m.bonus;
        const amt = u.defending ? Math.floor(full / 2) : full;
        log(ev, `  ${u.name} is caught in ${name}: ${amt} ${m.dtype}${u.defending ? " (halved by Defend)" : ""}.`, "bad");
        dealDamage(S, cs, ev, c, u, [{ amount: amt, dtype: m.dtype }], {});
      }
      if (m.cond && !u.dead && !u.downed) addCond(cs, ev, u, m.cond.id, m.cond.dur, c.id);
    }
    if (m.leaves) cs.arena.hazards.push({ from: m.from, to: m.to, type: m.leaves, dtype: m.dtype, dice: "1d6", color: "#ff7b00", ttl: 2 });
  }
  syncMarks(cs, ev); ev.push({ t: "hazard" });
  if (!hitHeroes && !c.dead) { addCond(cs, ev, c, "exposed", 1); log(ev, `It hits nothing! ${c.name} is off balance: attacks against it have advantage.`, "good"); }
}
function summon(cs: CombatState, ev: CEvent[], c: Combatant, id: string, n: number, patch: Partial<Combatant> = {}): string[] {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) { const u = spawnSummon(cs, ev, c, id, patch); c.summons--; ids.push(u.id); }
  return ids;
}

interface Kit {
  /** Shown in the battle bar while the fight is on. */
  how: string;
  at: number[];
  phase: (S: GameState, cs: CombatState, ev: CEvent[], c: Combatant) => void;
  turn: (S: GameState, cs: CombatState, ev: CEvent[], c: Combatant) => void;
  /** Will the boss start its signature on its turn number `t`? */
  next?: (c: Combatant, t: number) => string | null;
}
const every = (n: number, off: number) => (t: number) => t % n === off;
const KITS: Record<string, Kit> = {
  goblin_king: {
    how: "When hurt, the King calls guards and hides behind them, halving all damage to him. Clear the guards first.",
    at: [0.4],
    phase: (_S, cs, ev, c) => {
      shout(ev, "“GUARDS! GUARDS!”");
      log(ev, `${c.name} blows a dented horn and dives behind his guards. While they stand he takes half damage, but he is too busy hiding to attack next turn.`);
      c.sig!.cower = true;
      c.sig!.guards.push(...summon(cs, ev, c, "goblin_guard", party(cs) > 1 ? 2 : 1));
    },
    turn: () => {},
  },
  bandit_chief: {
    how: "Cleaver Drop hits the marked squares on his next turn. Step out and his cleaver sticks in the floor.",
    at: [0.5],
    phase: (_S, cs, ev, c) => {
      shout(ev, "“NOW I'M HUNGRY.”");
      log(ev, `${c.name} smells his own blood. He hits harder but stops guarding himself, and he unhooks a chain from his belt.`);
      addCond(cs, ev, c, "enraged", 99);
    },
    next: (c, t) => (c.sig!.phase > 1 ? every(2, 0) : every(3, 2))(t) ? "Cleaver Drop" : null,
    turn: (_S, cs, ev, c) => {
      const foes = active(cs, c).sort((a, b) => Math.abs(b.x - c.x) - Math.abs(a.x - c.x));
      const t = c.sig!.phase > 1 ? foes[0] : foes[foes.length - 1];
      if (!t) return;
      if (c.sig!.phase > 1 && Math.abs(t.x - c.x) > 1) {
        const from = t.x; t.x = c.x + Math.sign(t.x - c.x);
        ev.push({ t: "move", id: t.id, from, to: t.x, forced: true });
        log(ev, `${c.name}'s meat hook drags ${t.name} across the floor!`);
      }
      windUp(cs, ev, c, "Cleaver Drop", [around(t.x, 1)], {}, true); // he swings with his other hand meanwhile
    },
  },
  spider_queen: {
    how: "Egg sacs hatch into spiderlings. Break them first; they're brittle and burn easily.",
    at: [0.5],
    phase: (_S, cs, ev, c) => {
      shout(ev, "THE CEILING MOVES");
      log(ev, `${c.name} starts to spin. Her web will bind anyone standing on marked squares.`);
      void cs;
    },
    next: (c, t) => every(3, 1)(t) ? "Lay eggs" : c.sig!.phase > 1 && every(3, 2)(t) ? "Web Shroud" : null,
    turn: (_S, cs, ev, c) => {
      if (every(3, 1)(c.sig!.t)) {
        const room = 3 - living(cs, "enemy").filter((u) => u.kind === "summon").length;
        const n = Math.min(room, party(cs) ? 2 : 1);
        if (n <= 0) return;
        c.actions--;
        for (let i = 0; i < n; i++) summon(cs, ev, c, "egg_sac", 1, { object: true, fuse: 2, x: stream("combat").int(2, 8) });
        shout(ev, "EGG SAC");
        log(ev, `${c.name} lays ${n > 1 ? "egg sacs" : "an egg sac"}. Something is already kicking inside.`);
      } else { const t = active(cs, c)[0]; if (t) windUp(cs, ev, c, "Web Shroud", [around(t.x, 1)], { dice: "", color: "#e8e8f0", cond: { id: "restrained", dur: 1 } }); }
    },
  },
  lich: {
    how: "At half health Vorath reveals his phylactery. While it's whole it heals him, and he can't stay dead. Break it.",
    at: [0.5],
    phase: (_S, cs, ev, c) => {
      const hp = Math.round(c.maxHp * (party(cs) ? 0.22 : 0.15) * (cs.know.includes("boss_wounded") ? 0.6 : 1));
      c.sig!.phyl = summon(cs, ev, c, "phylactery", 1, { object: true, hp, maxHp: hp, x: 8 })[0];
      shout(ev, "“DEATH IS A FORMALITY.”");
      log(ev, `${c.name}'s phylactery rises behind him. Until it breaks, it mends him, and killing him won't last.`);
    },
    turn: (_S, cs, ev, c) => { if (alive(cs, c.sig!.phyl)) { log(ev, "Pale light flows out of the phylactery."); healUnit(cs, ev, c, Math.round(c.maxHp * 0.04)); } },
  },
  frostmaw: {
    how: "Avalanche hits every square except the gap. Get into the gap, or Defend. Fire, a critical or a Shove cracks his ice armour.",
    at: [0.5],
    phase: (_S, _cs, ev, c) => {
      c.sig!.armor = 3; shout(ev, "ICE ARMOUR");
      log(ev, `Ice closes over ${c.name}: damage is halved for 3 hits. Fire, a critical hit or a Shove shatters it at once.`);
    },
    next: (_c, t) => every(3, 2)(t) ? "Avalanche" : null,
    turn: (_S, cs, ev, c) => {
      const t = active(cs, c)[0]; if (!t) return;
      const side = t.x < 2 ? 1 : t.x > 6 ? -1 : stream("combat").chance(0.5) ? 1 : -1;
      const a = clamp(side > 0 ? t.x + 2 : t.x - 3, 0, LEN - 2);
      windUp(cs, ev, c, "Avalanche", [[0, a - 1], [a + 2, LEN - 1]], { dtype: "cold", color: "#a5f3fc" });
      if (c.sig!.phase > 1 && c.sig!.armor <= 0 && c.sig!.t % 2 === 0) { c.sig!.armor = 3; log(ev, `New ice forms over ${c.name}.`); }
    },
  },
  high_priest: {
    how: "Veyl's hymn lands on the third verse. Hurt him enough in one round and he loses his place.",
    at: [0.5],
    phase: (_S, cs, ev, c) => {
      shout(ev, "“SING WITH ME.”");
      c.sig!.guards.push(...summon(cs, ev, c, "cultist", 1));
      log(ev, `Choristers take up the hymn. While they sing, ${c.name} is harder to interrupt.`);
    },
    next: (c) => c.sig!.verse === 2 ? "Final Verse" : null,
    turn: (S, cs, ev, c) => {
      const s = c.sig!;
      if (s.verse > 0 && s.dmg >= verseNeed(cs, c)) { s.verse = 0; s.dmg = 0; addCond(cs, ev, c, "exposed", 1); log(ev, `${c.name} loses his place in the hymn!`, "good"); return; }
      s.verse++; s.dmg = 0;
      if (s.verse < 3) { shout(ev, `VERSE ${s.verse} OF 3`); log(ev, `${c.name} sings verse ${s.verse} of 3. Deal ${verseNeed(cs, c)} damage to him before his next turn to break it.`); return; }
      s.verse = 0; c.actions--; shout(ev, "FINAL VERSE");
      ev.push({ t: "boom", from: 0, to: LEN - 1, color: "#d8b0f0" });
      for (const u of active(cs, c)) {
        const full = rollDice(stream("combat"), heavy(c, -2)).total + c.castMod;
        const amt = u.defending ? Math.floor(full / 2) : full;
        log(ev, `  The Final Verse tears at ${u.name}: ${amt} necrotic${u.defending ? " (halved by Defend)" : ""}.`);
        dealDamage(S, cs, ev, c, u, [{ amount: amt, dtype: "necrotic" }], {});
      }
      healUnit(cs, ev, c, Math.round(c.maxHp * 0.04));
    },
  },
  cinderwing: {
    how: "In the air she takes half damage from melee and marks a strafing run. Get clear, or hurt her enough to knock her down.",
    at: [0.5],
    phase: (_S, cs, ev, c) => {
      cs.arena.hazards.push({ from: 0, to: 0, type: "magma", dtype: "fire", dice: "2d6", color: "#ff4d00" }, { from: LEN - 1, to: LEN - 1, type: "magma", dtype: "fire", dice: "2d6", color: "#ff4d00" });
      ev.push({ t: "hazard" }); shout(ev, "THE FORGE FLOODS");
      log(ev, `${c.name} smashes the crucibles. Magma covers both ends of the hall.`);
    },
    next: (c, t) => every(c.sig!.phase > 1 ? 3 : 4, 2)(t) ? "Strafing Run" : null,
    turn: (_S, cs, ev, c) => {
      const t = active(cs, c)[0]; if (!t) return;
      windUp(cs, ev, c, "Strafing Run", [around(t.x, party(cs) ? 2 : 1)], { dtype: "fire", leaves: "burning ground" });
      c.sig!.air = true; c.sig!.dmg = 0;
      log(ev, `${c.name} takes wing. ${airNeed(c)} damage in one round will bring her down.`);
    },
  },
  starless_one: {
    how: "Collapse drags everyone to the middle and crushes the marked squares. Walk out before it lands.",
    at: [0.66, 0.33],
    phase: (_S, cs, ev, c) => {
      const h = cs.units.find((u) => u.id === "hero")!;
      if (c.sig!.phase === 2) {
        const hp = Math.max(8, Math.round(h.maxHp * 0.4));
        summon(cs, ev, c, "reflection", 1, { name: `${h.name}, Unlit`, hp, maxHp: hp, atk: h.atk, ac: h.ac, wpn: { ...h.wpn } });
        shout(ev, "A STAR GOES OUT"); log(ev, `Your shadow stands up without you, holding your ${h.wpn.name || "weapon"}.`);
      } else {
        shout(ev, "THE LAST STAR GOES OUT"); log(ev, "Everything goes dark. Collapse will come twice as often.");
        for (const u of active(cs, c)) addCond(cs, ev, u, "frightened", 1, c.id);
      }
    },
    next: (c, t) => (c.sig!.phase > 2 ? every(2, 0) : every(3, 2))(t) ? "Collapse" : null,
    turn: (_S, cs, ev, c) => {
      for (const u of active(cs, c)) {
        const to = u.x + clamp(4 - u.x, -2, 2);
        if (to !== u.x) { ev.push({ t: "move", id: u.id, from: u.x, to, forced: true }); u.x = to; }
      }
      log(ev, "The floor tilts toward a point that isn't there.");
      windUp(cs, ev, c, "Collapse", [[3, 5]], { color: "#9a40ff" }, party(cs) > 0);
    },
  },
};
export const hasKit = (id?: string) => !!id && !!KITS[id];
const verseNeed = (cs: CombatState, c: Combatant) => Math.round(c.maxHp * (0.08 + 0.015 * party(cs) + 0.03 * guardsUp(cs, c)));
const airNeed = (c: Combatant) => Math.round(c.maxHp * 0.15);

/** Runs at the start of a boss's turn, before its ordinary attacks. */
export function bossTurn(S: GameState, cs: CombatState, ev: CEvent[], c: Combatant) {
  const s = c.sig, kit = KITS[c.defId ?? ""];
  if (!s || !kit) return;
  s.t++;
  if (s.cower) { s.cower = false; c.actions = 0; log(ev, `${c.name} peeks out from behind a shield and thinks better of it.`, "sys"); return; }
  if (s.wind) { strikeMarks(S, cs, ev, c); return; }
  if (!kit.next || c.defId === "high_priest" || kit.next(c, s.t)) kit.turn(S, cs, ev, c);
}
/** Egg sacs count down on their own turn. */
export function objectTurn(cs: CombatState, ev: CEvent[], c: Combatant) {
  if (c.fuse === undefined) return;
  if (--c.fuse > 0) return;
  c.dead = true; c.hp = 0; ev.push({ t: "dead", id: c.id });
  const owner = living(cs, "enemy").find((u) => u.boss);
  if (owner) { log(ev, `The ${c.name.toLowerCase()} splits open!`); summon(cs, ev, owner, "spiderling", 1, { x: c.x }); }
}
/** Shields, guards and wings. Returns the damage that actually gets through. */
export function bossSoak(cs: CombatState, ev: CEvent[], c: Combatant, total: number, o: { crit?: boolean; melee?: boolean }, dtypes: string[]): number {
  const s = c.sig;
  if (!s || total <= 0) return total;
  if (guardsUp(cs, c) && c.defId === "goblin_king") { log(ev, "  The King's guards take the worst of it (half damage).", "sys"); return Math.ceil(total / 2); }
  if (s.armor > 0) {
    if (o.crit || dtypes.includes("fire")) { crackArmor(ev, c); return total; }
    s.armor--; log(ev, s.armor ? `  Ice armour halves the blow (${s.armor} left).` : "  The last of the ice armour falls away.", "sys");
    return Math.ceil(total / 2);
  }
  if (s.air && o.melee) { log(ev, "  You can barely reach her up there (half damage).", "sys"); return Math.ceil(total / 2); }
  return total;
}
export function crackArmor(ev: CEvent[], c: Combatant) {
  if (!c.sig?.armor) return;
  c.sig.armor = 0; log(ev, `${c.name}'s ice armour shatters!`, "good");
}
/** Called after a boss loses HP and survives. */
export function bossHurt(S: GameState, cs: CombatState, ev: CEvent[], c: Combatant, total: number) {
  const s = c.sig, kit = KITS[c.defId ?? ""];
  if (!s || !kit) return;
  s.dmg += total;
  if (s.air && s.dmg >= airNeed(c)) { cancelWind(cs, ev, c, "is knocked out of the air"); addCond(cs, ev, c, "exposed", 2); }
  while (s.phase <= kit.at.length && c.hp / c.maxHp <= kit.at[s.phase - 1]) { s.phase++; kit.phase(S, cs, ev, c); }
}
/** True if the boss refuses to die. */
export function cheatDeath(S: GameState, cs: CombatState, ev: CEvent[], c: Combatant): boolean {
  if (c.defId !== "lich" || !c.sig) return false;
  if (c.sig.phase === 1) { c.sig.phase = 2; KITS.lich.phase(S, cs, ev, c); } // one huge hit must not skip the fight
  const p = alive(cs, c.sig.phyl);
  if (!p) return false;
  p.dead = true; p.hp = 0; ev.push({ t: "dead", id: p.id });
  c.hp = 0; healUnit(cs, ev, c, Math.round(c.maxHp * 0.25), true);
  shout(ev, "HE GETS BACK UP"); log(ev, `${c.name} falls, and the phylactery burns itself out to stand him up again. It won't happen twice.`);
  return true;
}
/** When a phylactery breaks its owner reels; when a boss dies, what it called goes with it. */
export function afterKill(cs: CombatState, ev: CEvent[], dead: Combatant) {
  if (dead.sig) {
    cancelWind(cs, ev, dead);
    for (const u of living(cs, "enemy").filter((q) => q.kind === "summon")) { u.dead = true; u.hp = 0; ev.push({ t: "dead", id: u.id }); }
    return;
  }
  const lich = cs.units.find((u) => !u.dead && u.sig?.phyl === dead.id);
  if (lich) { log(ev, `The phylactery breaks, and ${lich.name} is mortal again. He reels.`, "good"); addCond(cs, ev, lich, "stunned", 1); }
}
/** Telegraph for the target chips; empty when the boss will just attack. */
export function bossIntent(c: Combatant): string {
  const s = c.sig, kit = KITS[c.defId ?? ""];
  if (!s || !kit) return "";
  if (s.wind) return `⚠ ${s.wind}!`;
  if (s.cower) return "cowering";
  const n = kit.next?.(c, s.t + 1);
  return n ? (n === "Final Verse" ? "⚠ Final Verse!" : `Preparing ${n}`) : s.verse ? `Verse ${s.verse}/3` : "";
}
/** The one thing worth knowing about this boss right now. */
export function bossTip(cs: CombatState, hero: Combatant): string {
  const c = living(cs, "enemy").find((u) => hasKit(u.defId) && u.sig);
  if (!c) return "";
  const s = c.sig!;
  const m = marksAt(cs, hero.x)[0];
  if (m) return `⚠ You're standing in ${m.name}. ${hero.moveLeft > 0 && !hero.conds.some((k) => condDef(k.id).nomove) ? "Step off the marked squares before you end your turn." : "You can't get clear, so Defend to halve it."}`;
  if (s.wind) return `You're clear of ${s.wind}. If it hits nobody, ${c.name} is left open.`;
  if (s.verse) { const need = verseNeed(cs, c) - s.dmg; return need > 0 ? `Verse ${s.verse} of 3. ${need} more damage this round breaks the hymn${s.verse === 2 ? ", or Defend against the Final Verse" : ""}.` : "Enough! He'll lose his place in the hymn."; }
  return KITS[c.defId!].how;
}
