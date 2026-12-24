/* eslint-disable @typescript-eslint/no-explicit-any */
// Lasting advantages: boss relics, gifts, the homestead, legacy boons, oaths and faction standing. Pure state, no UI.
import { D } from "./data";
import { clamp, deriveStats } from "./engine";
import { stream } from "./rng";
import { today } from "./campaign";
import { addItem, rollAffix } from "./economy";
import type { Character, GameState, Meta } from "./types";

// ---------- relics ----------
export const relicSlots = (S: GameState) => 2 + ((S.home.trophy ?? 0) >= 2 ? 1 : 0);
export function relicChoices(S: GameState, boss: string): string[] {
  return Object.keys(D.adv.relics).filter((r) => D.adv.relics[r].boss === boss && !S.player.relics.includes(r));
}
export function gainRelic(S: GameState, id: string) {
  const p = S.player;
  if (!D.adv.relics[id] || p.relics.includes(id)) return;
  p.relics.push(id);
  if (p.worn.length < relicSlots(S)) p.worn.push(id);
}
/** A boss whose relics you already own pays in gold and dust instead. */
export function spareRelic(S: GameState): string | null {
  if (!S.flags.relicBoss || relicChoices(S, S.flags.relicBoss).length) return null;
  const g = 60 + 30 * S.player.level;
  S.player.gold = clamp(S.player.gold + g, 0, D.rules.gold_cap); addItem(S, "mystic_dust", 3); S.flags.relicBoss = undefined;
  return `You already own what this one was guarding. You sell the rest: ${g} gold and 3 Mystic Dust.`;
}
export function toggleRelic(S: GameState, id: string): string {
  const p = S.player;
  if (p.worn.includes(id)) p.worn = p.worn.filter((r) => r !== id);
  else if (!p.relics.includes(id)) return "";
  else if (p.worn.length >= relicSlots(S)) return `You can wear ${relicSlots(S)} relics. Take one off first.`;
  else p.worn.push(id);
  p.hp = Math.min(p.hp, deriveStats(p).maxHp);
  return "";
}

// ---------- gifts and temporary boons ----------
export function addBoon(S: GameState, b: { id: string; name: string; fx: string[]; source: string }) {
  S.player.boons = [...S.player.boons.filter((x) => x.id !== b.id), b];
}
/** Boons marked "until:<day>" end when that day arrives. */
export function pruneBoons(S: GameState) {
  const d = today(S);
  S.player.boons = S.player.boons.filter((b) => !b.source.startsWith("until:") || +b.source.slice(6) > d);
  S.player.hp = Math.min(S.player.hp, deriveStats(S.player).maxHp);
}
export function boonText(fx: string[]): string {
  const say: Record<string, (n: string) => string> = {
    vigor: (n) => `+${n} max HP`, hpp: (n) => `+${n}% max HP`, hpm: (n) => `−${n}% max HP`, regen: (n) => `regain ${n} HP each turn`, save: (n) => `+${n} saving throws`, check: (n) => `+${n} skill checks`, atk: (n) => `+${n} to hit`,
    ac: (n) => `+${n} AC`, power: (n) => `+${n} damage`, crit: (n) => `crit on ${n}–20`, speed: (n) => `+${n} speed`, lifesteal: (n) => `heal ${n}% of damage dealt`, thorns: (n) => `melee attackers take ${n}`,
  };
  return fx.map((e) => {
    const [k, n] = e.split("_");
    if (say[k]) return say[k](n);
    if (k === "res") return `resist ${n}`;
    if (e === "tag_guildprice") return "10% off in shops";
    if (e === "tag_opener") return "your first weapon hit each battle deals extra damage";
    return "";
  }).filter(Boolean).join(", ");
}

// ---------- standing with factions ----------
export const standing = (S: GameState, faction: string) => { const p = D.adv.standing.find((x: any) => x.faction === faction); return !!p && (S.rep.faction[faction] ?? 0) >= p.at; };

// ---------- homestead ----------
export const homeLevel = (S: GameState, id: string) => S.home[id] ?? 0;
export const homeCost = (S: GameState, id: string): number | null => D.adv.homeCosts[homeLevel(S, id)] ?? null;
export function buildHome(S: GameState, id: string): boolean {
  const c = homeCost(S, id);
  if (!D.adv.home[id] || c === null || S.player.gold < c) return false;
  S.player.gold -= c;
  S.home[id] = homeLevel(S, id) + 1;
  if (id === "garden" && S.home[id] === 1) S.flags.garden = today(S);
  return true;
}
/** Potions the garden has grown since the last visit. It stops at three harvests, so nobody farms it by sleeping. */
export function harvest(S: GameState): string | null {
  const l = homeLevel(S, "garden");
  if (!l) return null;
  const n = Math.min(3, Math.floor((today(S) - (S.flags.garden ?? today(S))) / 3));
  if (n <= 0) return null;
  S.flags.garden = today(S);
  const id = l >= 3 ? "greater_health" : "health_potion", q = n * (l >= 2 ? 2 : 1);
  addItem(S, id, q);
  return `Your garden gave you ${q} ${D.items[id].name}${q > 1 ? "s" : ""}.`;
}
export function hearthRest(S: GameState) {
  const l = homeLevel(S, "hearth");
  if (l >= 2) addBoon(S, { id: "hearth", name: "Well rested", fx: [l >= 3 ? "hpp_15" : "hpp_8"], source: `until:${today(S) + 5}` });
}
export const goldBonus = (S: GameState) => [0, 0.05, 0.05, 0.15][homeLevel(S, "trophy")];

// ---------- legacy boons and oaths ----------
export function applyStart(S: GameState, m: Meta, oaths: string[]) {
  const p: Character = S.player, b = m.boons ?? {}, r = stream("loot");
  p.gold += 40 * (b.purse ?? 0);
  if (b.satchel) addItem(S, "health_potion", b.satchel);
  if (b.hardy) addBoon(S, { id: "hardy", name: "Hardy Stock", fx: [`vigor_${4 * b.hardy}`], source: "legacy" });
  if (b.scholar) addBoon(S, { id: "scholar", name: "Well Read", fx: ["check_1"], source: "legacy" });
  if (b.heirloom) rollAffix(p.inventory.find((i) => i.uid === p.equip.weapon) ?? null, 1, r, 1);
  if (b.friend) S.flags.freeRecruit = true;
  if (b.spark) gainRelic(S, r.pick(Object.keys(D.adv.relics)));
  S.oaths = oaths.filter((o) => D.adv.oaths[o]);
  if (S.oaths.includes("frail")) addBoon(S, { id: "oath_frail", name: "Oath of Glass", fx: ["hpm_25"], source: "oath" });
  p.hp = deriveStats(p).maxHp;
}
export function buyLegacy(m: Meta, id: string): boolean {
  const d = D.adv.legacy[id], n = m.boons[id] ?? 0, c = d?.costs[n];
  if (c === undefined || m.shards < c) return false;
  m.shards -= c; m.boons[id] = n + 1;
  return true;
}

// ---------- tavern dice ----------
/** Push your luck: every roll of 2–6 adds to the pot, a 1 loses it. Three games a day. */
export interface DiceGame { day: number; played: number; on: boolean; stake: number; pot: number; last: number }
export const diceStake = (S: GameState) => 9 + 9 * Math.floor(S.player.level / 2);
export function diceGame(S: GameState): DiceGame {
  const g: DiceGame = S.flags.dice ?? { day: 0, played: 0, on: false, stake: 0, pot: 0, last: 0 };
  if (g.day !== today(S) && !g.on) { g.day = today(S); g.played = 0; g.last = 0; }
  S.flags.dice = g;
  return g;
}
export function diceStart(S: GameState): boolean {
  const g = diceGame(S), st = diceStake(S);
  if (g.on || g.played >= 3 || S.player.gold < st) return false;
  S.player.gold -= st; Object.assign(g, { on: true, stake: st, pot: 0, last: 0, played: g.played + 1 });
  return true;
}
export function diceRoll(S: GameState): number {
  const g = diceGame(S);
  if (!g.on) return 0;
  g.last = stream("social").int(1, 6);
  if (g.last === 1) { g.on = false; g.pot = 0; } else g.pot += Math.round((g.last * g.stake) / 9);
  return g.last;
}
export function diceTake(S: GameState): number {
  const g = diceGame(S);
  if (!g.on) return 0;
  const n = g.pot; g.on = false; g.pot = 0;
  S.player.gold = clamp(S.player.gold + n, 0, D.rules.gold_cap);
  return n;
}
