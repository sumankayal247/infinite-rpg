/* eslint-disable @typescript-eslint/no-explicit-any */
// Room/event resolution: social encounters, obstacles, camps, treasure, lore. Applies validated effects to world state.
import { D } from "./data";
import { getS, ui, notify, pushLog, toast, stage, type EventOpt } from "./state";
import { seeded, stream } from "./rng";
import { node as dNode, revealSecrets, regionDungeons, maybeGenerateProcedural } from "./dungeon";
import { npcFor, adjust, remember, killNpc } from "./npc";
import { chestLoot } from "./encounter";
import { addItem, itemName, rollAffix } from "./economy";
import { resolveFreeform, resolveBribe, previewOdds, interpretLocal, type FreeCtx, type Effect } from "./skills";
import { interpretAction } from "./ai";
import { deriveStats, clamp, makeRoll, rollDice } from "./engine";
import { record, legend, addFact, timeline, checkTitles, today } from "./campaign";
import { bump } from "./reputation";
import { reactToAction, campScene } from "./party";
import { addWanted, lawResponse, payFine, jail, fineAmount } from "./crime";
import { addWound } from "./death";
import { progress as questProgress } from "./quest";
import { preventByClear } from "./events";
import { onDungeonCleared, noteSignature, signature } from "./director";
import { sfx } from "./audio";
import { sanitizeInput } from "./security";
import { checkInvariants } from "./engine";
import {
  startFight, rollModal, passTime, giveXp, rewardAchievements, narrateAsync, codex, autosave, goTown, updateMapHint, sceneName, handleNews, pendingNow,
} from "./controller";
import { openShop } from "./town";
import type { DNode, Dungeon, GameState } from "./types";
import { narrate } from "./ai";

interface Room { d: Dungeon; n: DNode }
let room: Room | null = null;
let handlers: Record<string, () => Promise<void> | void> = {};
let evCtx: FreeCtx & { level: number; lootMult: number; npcId?: string } | null = null;
let pendingCombat = false;
let attackedNpc = false;
let onEventDone: (() => void) | null = null;
let hpChange = 0;

export const afterRoom = () => completeNode();

// ---------- event modal plumbing ----------
interface OptDef extends EventOpt { run: () => Promise<void> | void }
function openEvent(o: { title: string; desc: string; icon: string; options: OptDef[]; freeform?: boolean; npc?: string; onDone?: () => void }) {
  handlers = {};
  for (const op of o.options) handlers[op.id] = op.run;
  onEventDone = o.onDone ?? null;
  ui.event = { title: o.title, desc: o.desc, icon: o.icon, options: o.options.map(({ run, ...rest }) => { void run; return rest; }), stage: "choose", result: [], narrative: "", freeform: !!o.freeform, thinking: false, npc: o.npc };
  ui.modal = "event";
  notify();
}
export async function eventOption(id: string) {
  if (ui.busy) return;
  if (!ui.event || ui.event.stage !== "choose") return;
  const h = handlers[id];
  if (!h) return;
  sfx("click");
  ui.busy = true; notify();
  try { await h(); } catch (e) { toast("Something went wrong."); console.error(e); }
  ui.busy = false; notify();
}
export async function eventContinue() {
  if (!ui.event || ui.event.stage !== "result") return;
  sfx("click");
  const cb = onEventDone;
  ui.event = null; ui.modal = null; onEventDone = null; handlers = {};
  notify();
  if (pendingCombat) {
    pendingCombat = false;
    ui.busy = true;
    const S = getS();
    const inTown = S.loc.kind === "town";
    const foe = attackedNpc && evCtx?.npcId ? S.npcs[evCtx.npcId] : null;
    attackedNpc = false;
    const res = await startFight(room?.d ?? regionDungeons(S, S.loc.region)[0], room?.n ?? null, inTown ? "guards" : "combat", foe ? foe.name : inTown ? "Town Guard" : "Ambush", foe ? { name: foe.name, template: foe.template } : undefined);
    ui.busy = false;
    if (res === "victory") {
      // Only someone you chose to fight can die by your hand.
      if (foe?.alive) { killNpc(S, foe.id); addFact(S, { type: "death", subject: foe.id, object: foe.id, text: `${foe.name} was killed by the player.`, priority: "MAJOR" }); legend(S, `Killed ${foe.name}.`); }
      cb?.(); completeNode();
    }
    return;
  }
  cb?.();
  if (room && !ui.modal && ui.screen === "dungeon") completeNode();
}
function showResult(lines: string[], success?: boolean) {
  if (!ui.event) return;
  ui.event.stage = "result"; ui.event.result = lines; ui.event.success = success; ui.event.options = []; ui.event.freeform = false; ui.event.hint = "";
  // The outcome is final: quitting now must not let you collect it twice.
  if (room && !pendingCombat) { room.n.done = true; autosave(); }
  notify();
}
async function narrateResult(kind: string, engine: string, vars: Record<string, string>, fb: string, intent?: string) {
  if (!ui.event) return;
  ui.event.thinking = true; notify();
  const S = getS();
  const t = await narrate(S, kind, { engine, scene: { kind, location: sceneName(), npcId: evCtx?.npcId, participants: evCtx?.npcId ? [S.npcs[evCtx.npcId]?.name] : [] }, vars, fallbackKind: fb, intent });
  if (ui.event) { ui.event.narrative = t; ui.event.thinking = false; }
  pushLog(t, "gm", true);
  notify();
}

// ---------- effects ----------
async function applyFx(fx: Effect[], ctx: { level: number; lootMult: number; npcId?: string }): Promise<string[]> {
  const S = getS();
  const out: string[] = [];
  const r = stream("loot");
  const npc = ctx.npcId ? S.npcs[ctx.npcId] : undefined;
  for (const e of fx) {
    switch (e.k) {
      case "xp": giveXp(e.n * Math.max(1, Math.round(ctx.level / 2))); out.push(`+${e.n * Math.max(1, Math.round(ctx.level / 2))} XP`); break;
      case "counter": (S.stats as any)[e.key]++; break;
      case "npc": {
        const n = e.id ? S.npcs[e.id] : npc;
        if (n) { adjust(n, e.rel ?? {}); if (e.mem) remember(n, e.mem); out.push(`${n.name}: ${Object.entries(e.rel ?? {}).map(([k, v]) => `${k} ${(v as number) > 0 ? "+" : ""}${v}`).join(", ") || "remembers this"}`); }
        break;
      }
      case "cost": S.player.gold = Math.max(0, S.player.gold - e.n); out.push(`−${e.n} gold`); break;
      case "repair": { for (const i of S.player.inventory) if (D.items[i.id].durability) i.dur = D.items[i.id].durability; out.push("Your gear is made good as new"); break; }
      case "item": addItem(S, e.id, e.n ?? 1); out.push(`+${D.items[e.id].name}`); break;
      case "loot": {
        const m = (e.mult ?? 1) * ctx.lootMult;
        const loot = chestLoot(S, ctx.level, r);
        const gold = Math.round(loot.gold * m);
        S.player.gold += gold;
        if (gold) out.push(`+${gold} gold`);
        for (const it of loot.items) if (r.chance(Math.min(1, m))) { const inst = addItem(S, it.id, it.qty); rollAffix(inst, Math.ceil(ctx.level / 3), r); out.push(`+${inst ? itemName(inst) : D.items[it.id].name}${it.qty > 1 ? " ×" + it.qty : ""}`); }
        if (gold) sfx("coin");
        break;
      }
      case "rep": bump(S, { axis: e.axis, n: e.n, region: S.loc.region, regionN: e.axis === "criminal" ? -Math.abs(e.n) : e.n }); break;
      case "tag": for (const m of reactToAction(S, e.tag)) out.push(m); break;
      case "reveal": if (room && stream("social").chance(e.chance ?? 1) && revealSecrets(room.d)) { out.push("You notice a hidden passage!"); stage.refresh(); } break;
      case "alert": if (room) { room.n.data.alert = true; out.push("The area is now alert."); } break;
      case "trapdmg": {
        const dmg = Math.max(1, Math.round(rollDice(stream("combat"), `1d6+${ctx.level}`).total * (e.mult ?? 1)));
        const mx = deriveStats(S.player).maxHp;
        const was = S.player.hp;
        S.player.hp = Math.max(1, S.player.hp - dmg);
        hpChange = was - S.player.hp;
        out.push(`−${was - S.player.hp} HP`); sfx("hurt"); stage.shake(3);
        if (was - S.player.hp >= mx * 0.4) { const w = addWound(S); if (w) out.push("Wound: " + w); }
        break;
      }
      case "heal": { const mx = deriveStats(S.player).maxHp; const h = Math.min(mx - S.player.hp, Math.round(mx * e.frac)); S.player.hp += h; out.push(`+${h} HP`); sfx("heal"); break; }
      case "wound": { const w = addWound(S); if (w) out.push("Cursed — " + w); break; }
      case "clue": { S.clues.push(e.text); if (S.clues.length > 30) S.clues.shift(); out.push("Clue: " + e.text); break; }
      case "knowledge": if (room) { const k = room.d.knowledge.find((x) => !x.found); if (k) { k.found = true; out.push("Knowledge: " + k.text); S.clues.push(k.text); } } break;
      case "quest": for (const m of questProgress(S, e.type, { dungeon: room?.d.id, room: e.room })) out.push(m); break;
      case "time": if (e.hours) passTime(e.hours); break;
      case "combat": pendingCombat = true; out.push("A fight breaks out!"); break;
      case "caught": {
        if (S.loc.kind !== "town") { pendingCombat = true; out.push("You're caught! The inhabitants attack!"); break; }
        addWanted(S, S.loc.region, e.severe ? 2 : 1, "was caught stealing");
        const resp = lawResponse(S, S.loc.region);
        if (resp === "fine") { const f = fineAmount(S, S.loc.region); const p = payFine(S, S.loc.region); out.push(`The guards fine you ${f}g (paid ${p.paid}g).`); }
        else if (resp === "combat") { pendingCombat = true; out.push("Guards rush you! Combat!"); }
        else { const j = jail(S, S.loc.region); passTime(j.days * 24); out.push(`Jailed for ${j.days} days; ${j.lost}g confiscated.`); }
        break;
      }
    }
  }
  checkInvariants(S);
  return out;
}

// ---------- node completion ----------
export function completeNode() {
  const S = getS();
  if (!room) return;
  const { d, n } = room;
  n.done = true;
  S.stats.rooms++;
  noteSignature(S, signature({ room: n.type, biome: d.biome }));
  passTime(1);
  // passive perception for secrets
  const dm = deriveStats(S.player);
  const pr = makeRoll(stream("social"), "Passive", dm.mods.INT + dm.prof, 15, "normal", "DC", { auto: false });
  if (pr.success && d.nodes.some((x) => x.hidden) && revealSecrets(d)) pushLog("✦ Your keen eyes spot a hidden passage!", "good");
  const t = checkTitles(S); for (const x of t) { toast(`Title: ${x}`, "good"); pushLog(`★ You are now known as "${x}".`, "news"); }
  rewardAchievements();
  S.fight = undefined;
  if (n.type === "boss") { clearDungeon(d); return; }
  ui.screen = "dungeon"; ui.modal = null; ui.event = null; ui.victory = null;
  if (ui.pendingLevel && pendingNow().length) ui.modal = "levelup";
  stage.refresh(); updateMapHint(); autosave(); notify();
}
/** Re-attach a room after loading a save made mid-fight. */
export function resumeRoom(d: Dungeon, n: DNode) { room = { d, n }; evCtx = null; pendingCombat = false; }
function clearDungeon(d: Dungeon) {
  const S = getS();
  d.cleared = true; d.clearedDay = today(S);
  S.stats.cleared++; S.stats.bossKills++;
  const lines: string[] = [`${d.name} falls silent.`];
  lines.push(...questProgress(S, "clear", { dungeon: d.id }));
  lines.push(...preventByClear(S, d.faction));
  lines.push(...onDungeonCleared(S, d.id, d.faction));
  bump(S, { axis: "heroic", n: 8, region: d.region, regionN: 12, faction: "wardens", factionN: ["bandits", "goblins", "cult"].includes(d.faction) ? 8 : 2 });
  bump(S, { faction: d.faction, factionN: -15 });
  const f = S.factions[d.faction]; if (f) { f.military = clamp(f.military - 12, 5, 100); f.known = true; }
  if (S.world[d.region]) { S.world[d.region].danger = clamp(S.world[d.region].danger - 10, 0, 100); S.world[d.region].prosperity = clamp(S.world[d.region].prosperity + 5, 0, 100); S.world[d.region].changes.push(`${d.name} was cleared by the player.`); }
  record(S, "cleared_dungeon", { location: d.id, targets: [d.boss], tags: ["dungeon", "boss_" + d.boss, "cleared"], direct: [`${d.name} cleared`], future: ["Another faction may move in", "Rumors spread"], fact: { text: `The player cleared ${d.name} (${d.faction}).`, priority: "MAJOR" } });
  legend(S, `Cleared ${d.name}.`);
  timeline(S, `${d.name} was cleared.`, "legend");
  stream("social");
  const nd = maybeGenerateProcedural(S, d.region);
  if (nd) lines.push(`Scouts speak of a new danger nearby: ${nd.name}.`);
  rewardAchievements();
  checkTitles(S);
  sfx("levelup");
  stage.refresh();
  ui.event = null;
  openEvent({ title: "Dungeon Cleared!", desc: lines.join(" "), icon: "👑", options: [], onDone: () => { room = null; goTown(); } });
  showResult(lines, true);
  autosave();
}

// ---------- room dispatcher ----------
/** Pick by room seed, skipping anything seen in the last few rooms so scenes don't repeat back to back. */
const pick = (arr: any[], seed: number): any => {
  const S = getS();
  const seen: string[] = S.flags.seenRooms ?? [];
  const fresh = arr.filter((t) => !seen.includes(t.id));
  const t = seeded(seed).pick(fresh.length ? fresh : arr);
  S.flags.seenRooms = [...seen.filter((x) => x !== t.id), t.id].slice(-14);
  return t;
};
export async function resolveNode(d: Dungeon, n: DNode) {
  const S = getS();
  room = { d, n };
  evCtx = null; pendingCombat = false; attackedNpc = false;
  const lvl = d.level;
  pushLog(`➤ ${D.roomTypes[n.type].label}`, "sys");
  if (n.type !== "entrance") narrateAsync("room", `Entering a ${D.roomTypes[n.type].label} in ${d.name}`, {}, "room." + (n.type === "event" ? "event" : n.type));
  if (S.flags.hallucination > 0) pushLog("The walls breathe. A choir of color hums from the floor.", "gm", true);
  switch (n.type) {
    case "entrance": completeNode(); return;
    case "combat": case "elite": case "boss": {
      const res = await startFight(d, n, n.type as any);
      if (res === "victory") completeNode();
      return;
    }
    case "event": {
      const r = seeded(n.seed);
      const cat = n.data.cat ?? r.weighted(["social", "obstacle", "choice"], (c) => (c === "social" ? 4 : c === "obstacle" ? 3 : 2));
      n.data.cat = cat;
      const t = n.data.tpl ?? pick(D.encounters[cat], n.seed).id;
      n.data.tpl = t;
      return openTemplate(d, n, cat, D.encounters[cat].find((x: any) => x.id === t), lvl);
    }
    case "social": { n.data.tpl = n.data.tpl ?? pick(D.encounters.social, n.seed).id; return openTemplate(d, n, "social", D.encounters.social.find((x: any) => x.id === n.data.tpl), lvl); }
    case "treasure": return openObstacle(d, n, { id: "chest", title: "Treasure Cache", desc: "A heavy chest sits in an alcove, bound in iron.", skill: "lock" }, lvl, 1.6);
    case "trap": return openObstacle(d, n, pick(D.encounters.trap, n.seed), lvl, 0.15, "trap");
    case "puzzle": return openObstacle(d, n, pick(D.encounters.puzzle, n.seed), lvl, 1.1, "riddle");
    case "lore": return openLore(d, n, lvl);
    case "prisoner": return openPrisoner(d, n, lvl);
    case "secret": return openSecret(d, n, lvl);
    case "merchant": openShop("wander", d.region); ui.busy = false; return waitModalClose(() => completeNode());
    case "smith": openShop("smith", d.region); return waitModalClose(() => completeNode());
    case "rest": return openCamp(d, n);
  }
  completeNode();
}
function waitModalClose(cb: () => void) { onShopClose = cb; }
let onShopClose: (() => void) | null = null;
export function shopClosed() { const cb = onShopClose; onShopClose = null; if (cb && room && getS().loc.kind === "dungeon") cb(); }

// ---------- templates ----------
const PRESET: Record<string, { intent: string; risk: string; skill: string; label: string }> = {
  persuade: { intent: "persuade", risk: "medium", skill: "CHA", label: "Persuade" },
  intimidate: { intent: "intimidate", risk: "medium", skill: "CHA", label: "Intimidate" },
  deceive: { intent: "deceive", risk: "high", skill: "CHA", label: "Lie convincingly" },
  steal: { intent: "steal", risk: "high", skill: "AGI", label: "Pickpocket" },
};
async function runPreset(label: string, intent: string, skill: string, risk: string, successText: string, failText: string, extraFx: Effect[] = []) {
  if (!evCtx) return;
  const S = getS();
  const ctx = evCtx;
  const raw = { intent, suggested_skill: skill, risk_level: risk, approach: label, narrative_context: label, modifiers: [] };
  const res = resolveFreeform(S, label, raw, ctx);
  if (res.cls === "IMPOSSIBLE" || !res.roll) { showResult([res.reason], false); return; }
  await rollModal(res.roll);
  const lines = [`${res.roll.label}: d20 [${res.roll.d20.join(",")}] ${res.roll.mod >= 0 ? "+" : ""}${res.roll.mod} = ${res.roll.total} vs DC ${res.dc} → ${res.success ? (res.roll.crit ? "CRITICAL SUCCESS" : "SUCCESS") : res.roll.fumble ? "FUMBLE" : "FAILURE"}`];
  const eff = [...res.effects, ...(res.success ? extraFx : [])];
  const fxLines = await applyFx(eff, ctx);
  lines.push(...fxLines);
  record(S, `${intent}${res.success ? "_success" : "_failure"}`, { targets: ctx.npcId ? [ctx.npcId] : [], tags: [intent, res.success ? "success" : "failure"], direct: fxLines.slice(0, 3) });
  pushLog(`${label}: ${res.success ? "success" : "failure"} (${res.roll.total} vs ${res.dc})`, "roll");
  showResult(lines, res.success);
  await narrateResult("skill_check", `${label}: rolled ${res.roll.total} vs DC ${res.dc}: ${res.success ? "SUCCESS" : "FAILURE"}. ${fxLines.join("; ")}`, { actor: ctx.npcId ? S.npcs[ctx.npcId]?.name ?? "" : "" }, res.roll.crit ? "crit_success" : res.roll.fumble ? "crit_failure" : res.success ? "success" : "failure", label);
  void successText; void failText;
}
async function openTemplate(d: Dungeon, n: DNode, cat: string, t: any, lvl: number) {
  if (cat === "obstacle") return openObstacle(d, n, t, lvl, 1);
  if (cat === "choice") return openChoice(d, n, t, lvl);
  return openSocial(d, n, t, lvl);
}
function freeformCtx(extra: any = {}): FreeCtx & { level: number; lootMult: number; npcId?: string } {
  return { inCombat: false, allowed: ["clever"], level: room?.d.level ?? 1, lootMult: 1, ...extra };
}
async function openSocial(d: Dungeon, n: DNode, t: any, lvl: number) {
  const S = getS();
  const npc = npcFor(S, t.npc, d.region);
  npc.known = true; codex("npc_" + npc.id, npc.name);
  n.data.npc = npc.id;
  evCtx = freeformCtx({ npc, level: lvl, npcId: npc.id, dcBonus: Math.floor(lvl / 3) });
  const mem = npc.memories.length ? ` ${npc.name} remembers: "${npc.memories[npc.memories.length - 1]}".` : "";
  const sp = deriveStats(S.player);
  const intSkill = sp.mods.STR > sp.mods.CHA ? "STR" : "CHA";
  const thr = Math.round((15 + npc.greed * 0.5) * (1 + S.player.level * 0.35));
  const scene = SCENES[t.id] ?? SCENES.default;
  evCtx.reward = scene.reward;
  const ctx = evCtx;
  const odds = (intent: string, skill: string, risk: string) => previewOdds(S, { intent, suggested_skill: skill, risk_level: risk }, ctx).text;
  const all: Record<string, () => OptDef[]> = {
    persuade: () => [{ id: "persuade", label: scene.persuade ?? "💬 Persuade", sub: odds("persuade", "CHA", "medium"), run: () => runPreset("Persuade", "persuade", "CHA", "medium", "", "") }],
    intimidate: () => [{ id: "intimidate", label: scene.intimidate ?? "😠 Intimidate", sub: odds("intimidate", intSkill, "medium"), run: () => runPreset("Intimidate", "intimidate", intSkill, "medium", "", "") }],
    deceive: () => [{ id: "deceive", label: scene.deceive ?? "🎭 Lie", sub: odds("deceive", "CHA", "high"), run: () => runPreset("Deceive", "deceive", "CHA", "high", "", "") }],
    steal: () => [{ id: "steal", label: "🤏 Pickpocket", sub: odds("steal", "AGI", "high"), run: () => runPreset("Pickpocket", "steal", "AGI", "high", "", "") }],
    aid: () => scene.aid ? [{ id: "aid", label: scene.aid.label, sub: odds("aid", scene.aid.skill, "low"), run: () => runPreset(scene.aid!.label.replace(/^\S+\s/, ""), "aid", scene.aid!.skill, "low", "", "") }] : [],
    give: () => scene.give ? [{ id: "give", label: `${scene.give.label} (${giveCost}g)`, sub: "No check", disabled: S.player.gold < giveCost, run: async () => {
      const fx = await applyFx([{ k: "cost", n: giveCost }, { k: "npc", id: npc.id, rel: { trust: 18, affection: 12, debt: 10 }, mem: "was given aid by the player" }, ...scene.reward, { k: "rep", axis: "heroic", n: 5 }, { k: "tag", tag: "charity" }, { k: "xp", n: 6 }], ctx);
      record(S, "gave_aid", { targets: [npc.id], tags: ["mercy", "charity"], direct: [`Gave ${giveCost}g`] });
      showResult([`${npc.name} takes it with both hands.`, ...fx], true);
      await narrateResult("aid", `Player gave ${giveCost} gold to ${npc.name}`, { actor: npc.name }, "success");
    } }] : [],
    bribe: () => [{ id: "bribe", label: `🪙 ${scene.bribe ?? "Bribe"} (${thr}g)`, sub: `greed ${npc.greed > 70 ? "high" : npc.greed > 40 ? "moderate" : "low"}`, disabled: S.player.gold < thr,
      run: async () => {
        const b = resolveBribe(S, npc, thr);
        if (b.roll) await rollModal(b.roll);
        const lines = [b.msg];
        if (b.ok) {
          lines.push(...(await applyFx([{ k: "cost", n: thr }, ...scene.reward, { k: "npc", id: npc.id, rel: { trust: 6, debt: -6 }, mem: "was bribed by the player" }, { k: "tag", tag: "bribery" }, { k: "rep", axis: "criminal", n: 1 }, { k: "xp", n: 4 }], ctx)));
          record(S, "bribed_npc", { targets: [npc.id], tags: ["bribery", "success"], direct: [`Paid ${thr}`] });
        } else await applyFx([{ k: "npc", id: npc.id, rel: { trust: -2 }, mem: "refused the player's bribe" }], ctx);
        showResult(lines, b.ok);
        await narrateResult("bribe", `Bribe of ${thr} gold ${b.ok ? "accepted" : "refused"}`, { actor: npc.name }, b.ok ? "success" : "failure");
      } }],
  };
  const giveCost = 8 + 4 * S.player.level;
  const build = (): OptDef[] => [
    ...scene.opts.flatMap((k) => all[k]?.() ?? []),
    ...(S.player.noncombat.includes("charm_person") && S.player.res >= 3 && !S.flags.charm ? [{ id: "charm", label: "✨ Charm Person (3 mana)", sub: "Advantage on your next social check", run: () => {
      S.player.res -= 3; S.flags.charm = true; pushLog("Charm Person: your next social check has advantage.", "spell"); sfx("spell"); show();
      if (ui.event) ui.event.hint = "Honeyed magic wraps your words. Your next social check has advantage.";
    } }] : []),
    { id: "attack", label: "⚔ Attack", sub: "Starts a fight to the death", run: async () => { attackedNpc = true; await applyFx([{ k: "combat" }, { k: "tag", tag: "violence" }, { k: "rep", axis: "heroic", n: -3 }], ctx); showResult([`You draw steel on ${npc.name}!`], false); } },
    { id: "leave", label: "🚪 Leave", run: () => showResult(["You move on."], true) },
  ];
  const show = () => openEvent({ title: t.title, desc: `${t.desc} ${npc.name}, a ${npc.race} ${npc.occupation.toLowerCase()}, seems ${npc.traits[0]}.${mem} At stake: ${t.stake}.`, icon: "💬", options: build(), freeform: true, npc: npc.id });
  show();
}
interface Scene { opts: string[]; reward: Effect[]; persuade?: string; intimidate?: string; deceive?: string; bribe?: string; aid?: { label: string; skill: string }; give?: { label: string } }
/** Each encounter offers its own choices and pays out its own stake. */
const SCENES: Record<string, Scene> = {
  default: { opts: ["persuade", "intimidate", "deceive", "bribe", "steal"], reward: [{ k: "loot", mult: 0.6 }] },
  stranded_merchant: { opts: ["aid", "persuade", "intimidate", "steal"], persuade: "💬 Offer an escort for a cut", intimidate: "😠 Demand the strongbox", aid: { label: "🔧 Fix the broken wheel", skill: "STR" }, reward: [{ k: "loot", mult: 0.8 }, { k: "rep", axis: "merchant", n: 4 }] },
  suspicious_guard: { opts: ["persuade", "deceive", "bribe", "intimidate"], persuade: "💬 Explain your business here", deceive: "🎭 Claim you're expected", bribe: "Slip them some coin", reward: [{ k: "reveal", chance: 1 }, { k: "knowledge" }] },
  wounded_scout: { opts: ["aid", "persuade", "deceive", "steal"], aid: { label: "🩹 Bind their wounds", skill: "INT" }, persuade: "💬 Promise to deliver the report", deceive: "🎭 Pose as their contact", reward: [{ k: "knowledge" }, { k: "clue", text: "The scout's report marks where the enemy captain is weakest." }] },
  drunk_noble: { opts: ["persuade", "deceive", "steal", "intimidate"], persuade: "💬 Flatter them shamelessly", deceive: "🎭 Pretend to be old friends", reward: [{ k: "loot", mult: 0.7 }, { k: "rep", axis: "political", n: 5 }] },
  bandit_toll: { opts: ["intimidate", "bribe", "deceive", "persuade"], intimidate: "😠 Ask if today's worth dying for", bribe: "Pay the toll", deceive: "🎭 Say the Wardens are right behind you", persuade: "💬 Appeal to thieves' honour", reward: [{ k: "reveal", chance: 0.5 }, { k: "clue", text: "The toll collectors grumble about a captain who hoards everything below." }] },
  cult_recruiter: { opts: ["deceive", "persuade", "intimidate"], deceive: "🎭 Feign interest in the hymn", persuade: "💬 Ask what they truly believe", reward: [{ k: "knowledge" }, { k: "clue", text: "The hymn's last verse names what the Choir fears: holy light." }] },
  lost_scholar: { opts: ["aid", "persuade", "deceive"], aid: { label: "🗺 Help read the map", skill: "INT" }, persuade: "💬 Trade stories", reward: [{ k: "knowledge" }, { k: "reveal", chance: 0.6 }] },
  refugee_family: { opts: ["give", "aid", "persuade"], give: { label: "🍞 Buy them food and blankets" }, aid: { label: "🔥 Build up their fire", skill: "VIT" }, persuade: "💬 Point them to safety", reward: [{ k: "clue", text: "The refugees describe who drove them out, and which way the raiders went." }, { k: "rep", axis: "heroic", n: 3 }] },
  traveling_priest: { opts: ["aid", "give", "persuade"], aid: { label: "🩹 Tend the wounded together", skill: "INT" }, give: { label: "🙏 Donate to the caravan" }, persuade: "💬 Ask for a blessing", reward: [{ k: "heal", frac: 0.5 }, { k: "rep", axis: "religious", n: 4 }] },
  grumpy_smith: { opts: ["aid", "persuade", "bribe"], aid: { label: "🔨 Work the bellows", skill: "VIT" }, persuade: "💬 Praise the craft", bribe: "Pay for rush work", reward: [{ k: "repair" }, { k: "item", id: "iron_ore", n: 2 }] },
};
const OBST: Record<string, { id: string; label: string; intent: string; skill: string; risk: string; sub: string }[]> = {
  lock: [{ id: "pick", label: "🔓 Pick the lock", intent: "lockpick", skill: "AGI", risk: "medium", sub: "AGI" }, { id: "force", label: "🔨 Break it open", intent: "force", skill: "STR", risk: "high", sub: "STR" }, { id: "search", label: "🔍 Search for a key", intent: "search", skill: "INT", risk: "low", sub: "INT" }],
  force: [{ id: "force", label: "💪 Heave the rubble", intent: "force", skill: "STR", risk: "medium", sub: "STR" }, { id: "search", label: "🔍 Find another way", intent: "search", skill: "INT", risk: "low", sub: "INT" }, { id: "arcane", label: "✨ Use magic", intent: "arcane", skill: "INT", risk: "high", sub: "INT" }],
  arcane: [{ id: "arcane", label: "✨ Study the runes", intent: "arcane", skill: "INT", risk: "medium", sub: "INT" }, { id: "force", label: "🔨 Smash the seal", intent: "force", skill: "STR", risk: "extreme", sub: "STR (very hard)" }, { id: "search", label: "🔍 Seek a mundane way", intent: "search", skill: "INT", risk: "medium", sub: "INT" }],
  agility: [{ id: "climb", label: "🧗 Cross carefully", intent: "climb", skill: "AGI", risk: "medium", sub: "AGI" }, { id: "force", label: "🪢 Cut and swing", intent: "force", skill: "STR", risk: "high", sub: "STR" }, { id: "search", label: "🔍 Look for a ford", intent: "search", skill: "INT", risk: "low", sub: "INT" }],
  trap: [{ id: "search", label: "🔍 Study the floor", intent: "search", skill: "INT", risk: "low", sub: "INT" }, { id: "pick", label: "🛠 Disarm it", intent: "lockpick", skill: "AGI", risk: "medium", sub: "AGI" }, { id: "climb", label: "💨 Dash through", intent: "climb", skill: "AGI", risk: "high", sub: "AGI, risky" }],
  riddle: [{ id: "riddle", label: "🧠 Solve it", intent: "riddle", skill: "INT", risk: "medium", sub: "INT" }, { id: "search", label: "🔍 Examine inscriptions", intent: "search", skill: "INT", risk: "low", sub: "INT" }, { id: "guess", label: "🎲 Wild guess", intent: "other", skill: "CHA", risk: "high", sub: "CHA, risky" }],
};
async function openObstacle(d: Dungeon, n: DNode, t: any, lvl: number, lootMult: number, forced?: string) {
  const S = getS();
  const skill = forced ?? t.skill;
  evCtx = freeformCtx({ obstacle: true, level: lvl, lootMult, dcBonus: Math.floor(lvl / 3) });
  const opts: OptDef[] = (OBST[skill] ?? OBST.lock).map((o) => ({
    id: o.id, label: o.label, sub: previewOdds(S, { intent: o.intent, suggested_skill: o.skill, risk_level: o.risk }, evCtx!).text, run: () => runPreset(o.label.replace(/^\S+\s/, ""), o.intent, o.skill, o.risk, "", "", o.intent === "search" ? [{ k: "knowledge" }] : []),
  }));
  const known = S.player.noncombat;
  if (known.includes("knock") && S.player.res >= 4 && ["lock", "arcane"].includes(skill)) opts.unshift({ id: "knock", label: "🗝 Cast Knock (4)", sub: "No check", run: async () => { S.player.res -= 4; const fx = await applyFx([{ k: "loot", mult: lootMult }, { k: "xp", n: 4 }], evCtx!); showResult(["Knock: the way opens with a click.", ...fx], true); } });
  if (known.includes("detect_magic") && S.player.res >= 2) opts.push({ id: "detect", label: "🔮 Detect Magic (2)", sub: "Reveal secrets", run: async () => { S.player.res -= 2; const fx = await applyFx([{ k: "reveal", chance: 1 }, { k: "knowledge" }], evCtx!); showResult(["Detect Magic: hidden threads of power glow.", ...fx], true); } });
  opts.push({ id: "leave", label: "🚪 Leave it", run: () => showResult(["You leave it be."], true) });
  openEvent({ title: t.title, desc: `${t.desc}${t.stake ? " Stakes: " + t.stake + "." : ""}`, icon: "🧩", options: opts, freeform: true });
}
async function openChoice(d: Dungeon, n: DNode, t: any, lvl: number) {
  const S = getS();
  evCtx = freeformCtx({ obstacle: true, creature: ["dying_foe", "gambler"].includes(t.id), level: lvl, dcBonus: Math.floor(lvl / 3) });
  const opts: OptDef[] = [];
  if (t.options) {
    const ctx = evCtx;
    for (const c of t.options) opts.push({
      id: c.id, label: c.label, disabled: S.player.gold < (c.cost ?? 0),
      sub: c.intent ? previewOdds(S, { intent: c.intent, suggested_skill: c.skill, risk_level: c.risk }, ctx).text : c.sub,
      run: async () => {
        if (c.cost) S.player.gold -= c.cost;
        if (c.intent) return runPreset(c.label.replace(/^\S+\s/, ""), c.intent, c.skill, c.risk, "", "", c.fx);
        showResult([c.text, ...(await applyFx(c.fx, ctx))], true);
      },
    });
    opts.push({ id: "leave", label: "🚪 Leave", run: () => showResult(["You leave it be."], true) });
  } else if (t.id === "shrine_choice") {
    opts.push({ id: "pray", label: "🙏 Offer a prayer (20g)", sub: previewOdds(S, { intent: "pray", suggested_skill: "CHA", risk_level: "low" }, evCtx).text + " · healing", disabled: S.player.gold < 20, run: async () => { S.player.gold -= 20; await runPreset("Offer a prayer", "pray", "CHA", "low", "", "", [{ k: "heal", frac: 0.4 }, { k: "clue", text: "The shrine's blessing speaks of a hidden vault below." }]); } });
    opts.push({ id: "rob", label: "🤏 Take the offerings", sub: previewOdds(S, { intent: "desecrate", suggested_skill: "AGI", risk_level: "high" }, evCtx).text + " · fail: cursed", run: () => runPreset("Take the offerings", "desecrate", "AGI", "high", "", "", [{ k: "loot", mult: 1.5 }]) });
    opts.push({ id: "leave", label: "🚪 Leave", run: () => showResult(["You leave the shrine in peace."], true) });
  } else {
    opts.push({ id: "search", label: "🔍 Search the camp", sub: previewOdds(S, { intent: "search", suggested_skill: "INT", risk_level: "low" }, evCtx).text, run: () => runPreset("Search the camp", "search", "INT", "low", "", "", [{ k: "clue", text: "A diary mentions a weakness the dungeon's master hides." }, { k: "knowledge" }]) });
    opts.push({ id: "rest", label: "🔥 Rest a while", sub: "Heal 25%", run: async () => { const fx = await applyFx([{ k: "heal", frac: 0.25 }, { k: "time", hours: 3 }], evCtx!); showResult(["You rest by the cold ashes.", ...fx], true); } });
    opts.push({ id: "leave", label: "🚪 Leave", run: () => showResult(["You move on."], true) });
  }
  openEvent({ title: t.title, desc: `${t.desc} Stakes: ${t.stake}.`, icon: "⛩", options: opts, freeform: true });
}
async function openLore(d: Dungeon, n: DNode, lvl: number) {
  const S = getS();
  const t = pick(D.encounters.lore, n.seed);
  evCtx = freeformCtx({ obstacle: true, level: lvl });
  for (const m of questProgress(S, "visit", { dungeon: d.id, room: "lore" })) pushLog(m, "good");
  codex("lore_" + t.id + d.id, t.title);
  openEvent({
    title: t.title, desc: t.desc, icon: "📜", freeform: true,
    options: [
      { id: "study", label: "🧠 Study carefully", sub: previewOdds(S, { intent: "riddle", suggested_skill: "INT", risk_level: "low" }, evCtx).text + " · secrets", run: () => runPreset("Study the lore", "riddle", "INT", "low", "", "", [{ k: "knowledge" }, { k: "clue", text: `Lore of ${d.name}: the ${D.factionMap[d.faction]?.name} are not alone here.` }]) },
      { id: "copy", label: "✍ Copy what you can", sub: "No check — a small clue", run: async () => { const fx = await applyFx([{ k: "clue", text: `You sketch the markings found in ${d.name}.` }, { k: "xp", n: 2 }], evCtx!); showResult(["You copy the inscriptions hurriedly.", ...fx], true); } },
      { id: "leave", label: "🚪 Leave", run: () => showResult(["You leave the chamber."], true) },
    ],
  });
}
async function openPrisoner(d: Dungeon, n: DNode, lvl: number) {
  const S = getS();
  const npc = npcFor(S, "villager", d.region);
  npc.known = true; codex("npc_" + npc.id, npc.name);
  evCtx = freeformCtx({ obstacle: true, level: lvl, npcId: npc.id, dcBonus: Math.floor(lvl / 3) });
  const free = async (label: string, intent: string, skill: string, risk: string) => {
    await runPreset(label, intent, skill, risk, "", "", [
      { k: "npc", id: npc.id, rel: { trust: 25, affection: 10, debt: 30 }, mem: "was rescued by the player" }, { k: "rep", axis: "heroic", n: 5 }, { k: "tag", tag: "mercy" }, { k: "quest", type: "visit", room: "prisoner" }, { k: "clue", text: `${npc.name} tells you where the ${D.factionMap[d.faction]?.name} keep their loot.` }, { k: "knowledge" },
    ]);
  };
  openEvent({
    title: "Caged Prisoner", desc: `${npc.name}, a ${npc.race} ${npc.occupation.toLowerCase()}, rattles the cage: "Please. They'll be back."`, icon: "⛓", freeform: true, npc: npc.id,
    options: [
      { id: "pick", label: "🔓 Pick the lock", sub: previewOdds(S, { intent: "lockpick", suggested_skill: "AGI", risk_level: "medium" }, evCtx).text, run: () => free("Pick the cage lock", "lockpick", "AGI", "medium") },
      { id: "force", label: "🔨 Break the bars", sub: previewOdds(S, { intent: "force", suggested_skill: "STR", risk_level: "medium" }, evCtx).text, run: () => free("Break the bars", "force", "STR", "medium") },
      { id: "search", label: "🔍 Find the key", sub: previewOdds(S, { intent: "search", suggested_skill: "INT", risk_level: "low" }, evCtx).text, run: () => free("Search for the key", "search", "INT", "low") },
      { id: "leave", label: "🚪 Leave them", run: async () => { await applyFx([{ k: "npc", id: npc.id, rel: { trust: -20, hostility: 15 }, mem: "was abandoned in a cage by the player" }, { k: "tag", tag: "cruelty" }], evCtx!); S.decisions.push(`Abandoned ${npc.name} in ${d.name}.`); showResult([`You walk away. ${npc.name} watches you go.`], false); } },
    ],
  });
}
async function openSecret(d: Dungeon, n: DNode, lvl: number) {
  const S = getS();
  evCtx = freeformCtx({ level: lvl, lootMult: 1.8 });
  const fx = await applyFx([{ k: "loot", mult: 1.8 }, { k: "knowledge" }, { k: "clue", text: `A hidden vault in ${d.name} hid forgotten history.` }, { k: "xp", n: 8 }], evCtx);
  codex("sec_" + d.id, `Secret of ${d.name}`);
  record(S, "found_secret", { location: d.id, tags: ["secret", "discovery"], direct: fx.slice(0, 2) });
  openEvent({ title: "Secret Vault", desc: "Behind the false wall: a vault untouched by time.", icon: "✦", options: [] });
  showResult(["You found a secret chamber!", ...fx], true);
}
function openCamp(d: Dungeon, n: DNode) {
  const S = getS();
  const dm = () => deriveStats(S.player);
  const doRest = async () => {
    const m = dm();
    S.player.hp = m.maxHp; S.player.res = m.maxRes;
    for (const p of S.party) p.hp = 9999;
    S.player.wounds = S.player.wounds.filter((w) => w === "scarred");
    passTime(8);
    const lines = ["You rest by the fire. HP and resources restored. Some wounds mend."];
    lines.push(...campScene(S));
    if (S.world[d.region].danger > 50 && stream("encounter").chance(0.2)) { lines.push("Your rest is interrupted by an ambush!"); pendingCombat = true; }
    showResult(lines, true); sfx("heal");
  };
  openEvent({
    title: "Campfire", desc: "A sheltered nook. A rare moment of calm.", icon: "🔥",
    options: [
      { id: "rest", label: "🛏 Rest (8h)", sub: "Restore HP & resources, companions talk", run: doRest },
      { id: "cook", label: "🍲 Cook a meal (2h)", sub: "Heal 30%", run: async () => { const fx = await applyFx([{ k: "heal", frac: 0.3 }, { k: "time", hours: 2 }], freeformCtx()); showResult(["A hearty meal, shared.", ...fx], true); } },
      { id: "train", label: "🥋 Train (4h)", sub: "Small XP", run: async () => { passTime(4); const l = giveXp(Math.round(6 * S.player.level)); showResult(["You drill your technique until your muscles sing.", ...l], true); } },
      { id: "talk", label: "💬 Talk with companions", sub: "Build trust", disabled: !S.party.length, run: () => { const l = campScene(S); showResult(l.length ? l : ["Quiet company."], true); } },
      { id: "investigate", label: "🔍 Investigate the area (INT)", sub: "Find clues", run: async () => { evCtx = freeformCtx({ obstacle: true, level: d.level }); await runPreset("Investigate the surroundings", "search", "INT", "medium", "", "", [{ k: "knowledge" }]); } },
      { id: "leave", label: "🚶 Move on", run: () => showResult(["You douse the embers and continue."], true) },
    ],
  });
}

// ---------- freeform from event modal ----------
/** Live reading of what the player is typing, so nobody is surprised by how it was interpreted. */
export function previewFreeform(text: string): string {
  const clean = sanitizeInput(text);
  if (!evCtx || clean.length < 3 || !ui.event) return "";
  const o = previewOdds(getS(), interpretLocal(clean, evCtx), evCtx, clean);
  return o.impossible ? `✖ ${o.impossible}` : `Reads as: ${o.intent === "other" ? "improvise" : o.intent} · ${o.text}`;
}
export async function freeformSubmit(text: string) {
  const S = getS();
  if (!ui.event || ui.event.stage !== "choose" || !evCtx || ui.busy) return;
  const clean = sanitizeInput(text);
  if (clean.length < 3) { toast("Describe what you do."); return; }
  ui.busy = true; ui.event.thinking = true; notify();
  const raw = await interpretAction(S, clean, { kind: "freeform", location: sceneName(), npcId: evCtx.npcId, participants: [] }).catch(() => null);
  ui.event && (ui.event.thinking = false);
  const ctx = evCtx;
  const prop = raw ?? interpretLocal(clean, ctx);
  const res = resolveFreeform(S, clean, prop, ctx);
  if (res.cls === "IMPOSSIBLE" || !res.roll) {
    pushLog(`✖ ${res.reason}`, "bad");
    ui.event.hint = `${res.reason} Try something else; nothing was lost.`;
    ui.busy = false; notify(); return;
  }
  if (res.proposal.intent === "attack") attackedNpc = true;
  await rollModal(res.roll);
  const lines = [`Interpreted: ${res.proposal.intent} (${res.proposal.suggested_skill}) — ${res.cls}`, `d20 [${res.roll.d20.join(",")}] ${res.roll.mod >= 0 ? "+" : ""}${res.roll.mod} = ${res.roll.total} vs DC ${res.dc}${res.mods.length ? " [" + res.mods.join(", ") + "]" : ""} → ${res.success ? "SUCCESS" : "FAILURE"}`];
  const fx = await applyFx(res.effects, ctx);
  lines.push(...fx);
  record(S, `freeform_${res.proposal.intent}`, { targets: ctx.npcId ? [ctx.npcId] : [], tags: ["freeform", res.proposal.intent, res.success ? "success" : "failure"], direct: fx.slice(0, 3) });
  S.decisions.push(`Day ${today(S)}: ${clean.slice(0, 60)} (${res.success ? "worked" : "failed"})`);
  if (S.decisions.length > 20) S.decisions.shift();
  showResult(lines, res.success);
  await narrateResult("freeform", `Player tried: ${res.proposal.intent}. Roll ${res.roll.total} vs DC ${res.dc}: ${res.success ? "SUCCESS" : "FAILURE"}. ${fx.join("; ")}`, { actor: ctx.npcId ? S.npcs[ctx.npcId]?.name ?? "" : "" }, res.success ? "success" : "failure", clean);
  ui.busy = false; notify();
}
export { handleNews, hpChange };
