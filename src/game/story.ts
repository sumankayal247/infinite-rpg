/* eslint-disable @typescript-eslint/no-explicit-any */
// Written scenes: town crises, road events, companion quests, consequences and endings. Content lives in adventures.json.
import { D } from "./data";
import { getS, pushLog, notify, ui } from "./state";
import { stream } from "./rng";
import { today, record } from "./campaign";
import { countItem, removeById } from "./economy";
import { previewOdds } from "./skills";
import { regionDungeons } from "./dungeon";
import { applyFx, clearRoom, freeformCtx, here, openEvent, runCheck, showResult, type OptDef } from "./rooms";
import { autosave, codex, giveXp, goTown, narrateAsync, startFight } from "./controller";
import { homeLevel } from "./perks";
import { sfx } from "./audio";
import type { EnemySpec } from "./combat";
import type { Dungeon, FightSpec, GameState, WorldEvent } from "./types";

export const scene = (id: string): any => D.adv.scenes[id];
const wordless = (l: string) => l.replace(/^[^\p{L}“"]+/u, "");

// ---------- fights with a story attached ----------
/** A battlefield that isn't a dungeon room. */
export function arenaFor(S: GameState, level: number): Dungeon {
  const base = regionDungeons(S, S.loc.region)[0] ?? Object.values(S.dungeons)[0];
  return { ...base, level: Math.max(1, level), biome: D.regionMap[S.loc.region].biome, knowledge: [], omen: undefined } as Dungeon;
}
export function composeFoes(S: GameState, f: FightSpec, level: number): EnemySpec[] {
  if (f.nemesisId) {
    const n = S.nemeses.find((x) => x.id === f.nemesisId);
    if (n) return [{ id: n.enemyId, level: n.level + 1, name: n.name, elite: true, nemesisId: n.id }];
  }
  if (f.ids) return f.ids.map((id) => ({ id, level }));
  const r = stream("encounter"), fams = f.families ?? ["bandit"];
  const all = Object.values<any>(D.enemies).filter((e) => !e.boss && !e.ally && e.cost > 0 && fams.includes(e.family));
  let pool = all.filter((e) => e.lvl <= level + 1);
  if (!pool.length) pool = [...all].sort((a, b) => a.lvl - b.lvl).slice(0, 1);
  const allies = S.party.filter((p) => p.status === "active").length;
  const early = level < 3 && !allies;
  const elite = f.kind === "elite";
  if (level >= 4) level += (level >= 8 ? 2 : 1) + (S.party.some((p) => p.status === "active") ? 1 : 0); // a party with its gear in order needs a real fight
  // Foes a hero has outgrown stay out of it, so late fights aren't against first-day wolves.
  const strong = pool.filter((e) => e.lvl >= Math.min(level, 8) - 4);
  if (strong.length) pool = strong;
  const lead = early ? [...pool].sort((a, b) => a.cost - b.cost)[0] : r.pick(pool);
  const out: EnemySpec[] = [{ id: lead.id, level, elite, name: f.lead, mod: elite && level >= 2 ? f.mod : undefined }];
  if (!f.solo) {
    const n = (elite ? 0 : 1) + (allies ? 1 : 0) + (level >= 6 ? 1 : 0) + (level >= 10 ? 1 : 0) - (early ? 1 : 0);
    const cheap = pool.filter((e) => e.cost <= Math.max(2, level / 2));
    for (let i = 0; i < Math.min(3, n) && cheap.length; i++) out.push({ id: r.pick(cheap).id, level });
  }
  return out;
}

// ---------- scenes ----------
const cost = (o: any, lvl: number) => (o.cost ? Math.round(o.cost[0] + o.cost[1] * lvl) : 0);
export interface SceneOpts { level?: number; /** options already used, for scenes with several goes */ used?: string[]; onPick?: (id: string, ok: boolean) => void; onDone?: () => void; stay?: boolean; leave?: boolean }
export function openScene(id: string, o: SceneOpts = {}) {
  const S = getS(), sc = scene(id);
  if (!sc) return;
  const inRoom = here();
  if (!inRoom) clearRoom();
  const level = o.level ?? S.player.level;
  const local = inRoom ? 0 : homeLevel(S, "tower");
  const ctx = freeformCtx({ level, obstacle: true, creature: true, dcBonus: Math.floor(level / 3) - local });
  codex("tale_" + id, sc.title);
  const opts: OptDef[] = sc.options.map((op: any) => {
    const price = cost(op, level), used = o.used?.includes(op.id);
    const need = op.needItem && countItem(S, op.needItem[0]) < op.needItem[1];
    const sub = [price ? `${price}g` : "", op.needItem ? `uses ${op.needItem[1]} ${D.items[op.needItem[0]].name}s` : "", op.check ? previewOdds(S, { intent: op.check.intent, suggested_skill: op.check.skill, risk_level: op.check.risk }, ctx).text : op.sub ?? (op.fight ? "A fight" : "")].filter(Boolean).join(" · ");
    return {
      id: op.id, label: op.label, sub: used ? "Done" : sub, disabled: used || need || S.player.gold < price,
      run: async () => {
        const name = wordless(op.label);
        const pay = () => { S.player.gold -= price; if (op.needItem) removeById(S, op.needItem[0], op.needItem[1]); };
        const after = (ok: boolean) => { o.onPick?.(op.id, ok); if (op.nextAlways) setStage(S, sc.who, op.nextAlways); };
        const foes = (f: any, win: any): any => ({ k: "combat", foes: f, win: win ? { text: win.text, fx: win.fx, level, next: win.next, who: sc.who } : undefined, name: f.lead ?? sc.title });
        S.decisions.push(`Day ${today(S)}: ${sc.title}: ${name}`); if (S.decisions.length > 20) S.decisions.shift();
        record(S, "scene_" + id, { tags: ["scene", op.id], direct: [name] });
        if (op.check) {
          await runCheck(ctx, name, op.check, {
            before: pay, win: { text: op.text, fx: op.fx ?? [] },
            lose: { text: op.failText ?? "It doesn't work.", fx: [...(op.failFx ?? []), ...(op.failFight ? [foes(op.failFight, op.failWin ?? { text: "You're the one left standing. It isn't what you came for.", fx: [{ k: "xp", n: 6 }] })] : [])] },
            settled: after,
          });
          return;
        }
        pay();
        after(true);
        const fx = await applyFx([...(op.fx ?? []), ...(op.fight ? [foes(op.fight, op.win ?? { text: op.text, fx: [] })] : [])], ctx);
        const text = op.fight ? op.text || "There's no talking your way out of this one." : op.text;
        showResult([text, ...fx], true);
      },
    };
  });
  if (o.leave !== false) opts.push({ id: "leave", label: o.used ? "🚪 That's enough for now" : "🚪 Walk away", run: () => { if (inRoom) { showResult(["You leave it be."], true); return; } ui.event = null; ui.modal = null; o.onDone?.(); if (!ui.modal) goTown(); } });
  openEvent({ title: sc.title, desc: sc.desc, icon: sc.icon, options: opts, freeform: false, onDone: inRoom ? undefined : () => { o.onDone?.(); if (!ui.modal) goTown(); } });
}

// ---------- companion quests ----------
export function setStage(S: GameState, who: string | undefined, id: string) { if (who) S.flags.cq = { ...(S.flags.cq ?? {}), [who]: id }; }
const stageOf = (S: GameState, who: string): string => S.flags.cq?.[who] ?? D.adv.companionQuests[who];

// ---------- what is going on around here ----------
export interface Happening { id: string; icon: string; title: string; sub: string; good?: boolean; urgent?: boolean; open: () => void }
const crisisOf = (e: WorldEvent) => D.adv.crises[e.template] as string | undefined;
export function happenings(S: GameState): Happening[] {
  const out: Happening[] = [], reg = S.loc.region;
  for (const p of S.party.filter((q) => q.status === "active" && q.questState === "active" && D.adv.companionQuests[q.id])) {
    const sc = scene(stageOf(S, p.id));
    out.push({ id: "cq_" + p.id, icon: sc.icon, title: sc.title, sub: `${p.name}'s quest`, good: true, open: () => openScene(stageOf(S, p.id)) });
  }
  for (const s of S.seeds.filter((x) => x.day <= today(S))) {
    const sc = scene(s.id);
    if (sc) out.push({ id: "seed_" + s.id, icon: sc.icon, title: sc.title, sub: "Something you did has caught up with you", good: true, open: () => openScene(s.id, { onPick: () => { S.seeds = S.seeds.filter((x) => x !== s); } }) });
  }
  for (const e of S.events.filter((x) => x.region_id === reg && x.status === "triggered")) {
    const id = crisisOf(e); if (!id) continue;
    const sc = scene(id), used: string[] = S.flags.crisis?.[e.event_id] ?? [];
    if (!sc.multi && used.length) continue;
    if (sc.multi && used.length >= sc.options.length) continue;
    out.push({ id: "ev_" + e.event_id, icon: sc.icon, title: sc.title, sub: sc.good ? "While it lasts" : "The town needs an answer", good: sc.good, urgent: !sc.good, open: () => openCrisis(e) });
  }
  for (const n of S.nemeses.filter((x) => x.alive && x.region === reg)) {
    const lvl = n.level + 1, gold = 40 + 25 * lvl;
    out.push({ id: "hunt_" + n.id, icon: "☠", title: `Hunt ${n.name}`, sub: `Your nemesis · Lv ${lvl}${lvl > S.player.level + 1 ? ", dangerous" : ""} · ${gold}g bounty`, urgent: true,
      open: () => { void townFight({ nemesisId: n.id }, lvl, `The hunt for ${n.name}`, { text: `${n.name} won't be following anyone home again. The town pays up.`, fx: [{ k: "gold", n: gold, per: 0 }, { k: "gear" }, { k: "rep", axis: "adventurer", n: 6 }], level: lvl }); } });
  }
  return out;
}
function openCrisis(e: WorldEvent) {
  const S = getS(), id = crisisOf(e)!, sc = scene(id);
  const used: string[] = S.flags.crisis?.[e.event_id] ?? [];
  openScene(id, {
    used: sc.multi ? used : undefined,
    onPick: (op, ok) => {
      S.flags.crisis = { ...(S.flags.crisis ?? {}), [e.event_id]: [...used, op] };
      if (sc.multi) return;
      // A crisis you deal with does no further harm. One you botch runs its course.
      if (ok) { e.status = "prevented"; const w = S.world[e.region_id]; if (w) w.events = w.events.filter((n) => n !== e.name); pushLog(`⚑ ${e.name}: dealt with.`, "good"); }
    },
  });
}
/** Start a fight from town. The outcome is stored with it. */
export async function townFight(foes: FightSpec, level: number, label: string, win: any, kind: "combat" | "elite" = "elite") {
  const S = getS();
  if (ui.busy) return;
  clearRoom();
  const res = await startFight(arenaFor(S, level), null, kind, label, undefined, { foes, win });
  if (res === "victory") { const { afterWin } = await import("./rooms"); await afterWin(); }
}
/** Something met while walking. */
export function roadScene(S: GameState): string {
  const seen: string[] = S.flags.roads ?? [];
  const fresh = (D.adv.road as string[]).filter((r) => !seen.includes(r));
  const id = stream("travel").pick(fresh.length ? fresh : (D.adv.road as string[]));
  S.flags.roads = [...seen.filter((x) => x !== id), id].slice(-6);
  return id;
}
export const exploredToday = (S: GameState) => S.flags.explored === today(S);
/** Walk the countryside around a town: one adventure a day. */
export async function explore() {
  const S = getS();
  if (ui.busy || exploredToday(S)) return;
  const { passTime } = await import("./controller");
  passTime(4);
  S.flags.explored = today(S);
  sfx("click");
  narrateAsync("travel", `Exploring around ${D.regionMap[S.loc.region].name}`, {}, "travel");
  openScene(roadScene(S));
  autosave();
}

// ---------- endings ----------
export function openEnding() { openScene("ending", { leave: false }); }
export function epilogue(S: GameState): string[] {
  const p = S.player, out: string[] = [];
  const pals = S.party.filter((q) => q.status === "active");
  out.push(p.name + (S.rep.heroic >= 40 ? " is still sung about in Redvale, mostly in tune." : S.rep.criminal >= 30 ? " is still wanted in three towns, and missed in one." : " is remembered by those who were there."));
  for (const q of pals) out.push(q.perk ? `${q.name} left the way one leaves a friend: slowly, and more than once.` : `${q.name} went home, and never did say what the quest had been.`);
  for (const r of D.regions) { const w = S.world[r.id]; if (w?.unlocked && w.prosperity >= 70) out.push(`${r.name} prospered.`); else if (w?.unlocked && w.danger >= 70) out.push(`${r.name} stayed dark for a long time.`); }
  return out.slice(0, 6);
}
export { giveXp, notify };
