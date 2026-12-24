/* eslint-disable @typescript-eslint/no-explicit-any */
// Fast rule checks for bugs that have bitten before. Run with `npm test`.
import fs from "fs";
import { initData, D } from "../src/game/data";
const F = ["rules", "classes", "items", "abilities", "enemies", "conditions", "loot", "locations", "dungeon_templates", "factions", "npc_templates", "quest_templates", "encounter_templates", "fallback"];
initData(Object.fromEntries(F.map((f) => [f, JSON.parse(fs.readFileSync(`public/assets/data/${f}.json`, "utf8"))])) as any);
const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
let bad = 0;
const ok = (name: string, cond: boolean, info: unknown = "") => { if (!cond) bad++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : " " + JSON.stringify(info)}`); };
(async () => {
  const C = await import("../src/game/controller");
  const B = await import("../src/game/combat");
  const K = await import("../src/game/skills");
  const P = await import("../src/game/party");
  const Dth = await import("../src/game/death");
  const { ui, getS, setS } = await import("../src/game/state");
  const { saveGame, loadGame } = await import("../src/game/save");
  const { fallbackNarration } = await import("../src/game/ai");
  const { addItem } = await import("../src/game/economy");
  ui.settings.speed = 3;

  // free text
  const ctx: any = { inCombat: false, obstacle: true, allowed: ["clever"], npc: null };
  const read = (t: string) => K.interpretLocal(t, ctx).intent;
  for (const [t, want] of [["you can probably trust me", "persuade"], ["I believe your story", "persuade"], ["I rob the shelf", "steal"], ["I claim to be a royal messenger", "deceive"], ["I bandage the wounded scout", "aid"]]) ok(`reads "${t}" as ${want}`, read(t) === want, read(t));

  // combat
  const S = C.freshState("warrior", "T", "normal"); setS(S);
  const mk = () => { const cs = B.buildCombat(S, [{ id: "goblin_raider" in D.enemies ? "goblin_raider" : Object.keys(D.enemies)[0], level: 1 }], { biome: "forest", boss: false }); B.advance(S, cs, [], true); return cs; };
  const cs = mk(); const hero = B.unit(cs, "hero"); const foe = cs.units.find((u) => u.team === "enemy")!;
  cs.cur = "hero"; B.addCond(cs, [], hero, "buffed", 2);
  let turns = 0; while (B.hasCond(hero, "buffed") && turns < 9) { B.endTurn(cs, [], hero); turns++; }
  ok("a 2-round buff cast on your own turn lasts through 2 more of your turns", turns === 3, turns);
  ok("weakness starts unknown", !B.knowsWeakness(S, foe, cs));
  B.learnWeakness(S, foe.defId!); ok("weakness is remembered", B.knowsWeakness(S, foe, cs));
  const cs2 = JSON.parse(JSON.stringify(mk())); ok("a battle survives being saved", B.unit(cs2, "hero").hp > 0 && Array.isArray(B.endPlayerTurn(S, cs2)));

  // bosses
  const X = await import("../src/game/bosses");
  S.player.attrs.VIT = 60; S.player.hp = 9999;
  const start = (id: string) => { const b = B.buildCombat(S, [{ id, level: 10 }], { biome: "cave", boss: true }); b.arena.hazards = []; b.arena.surface = null; B.unit(b, "hero").maxHp = B.unit(b, "hero").hp = 99999; B.advance(S, b, [], true); const u = b.units.find((q) => q.boss)!; u.atk = -50; u.ai = []; const h = B.unit(b, "hero"); h.maxHp = h.hp = 99999; h.downed = false; return { b, u, h }; };
  const hit = (b: any, u: any, n: number, dtype = "arcane", o: any = {}) => B.dealDamage(S, b, [], B.unit(b, "hero"), u, [{ amount: n, dtype }], o);
  const until = (b: any, f: () => boolean) => { for (let i = 0; i < 12 && !f() && !b.over; i++) { B.unit(b, "hero").hp = B.unit(b, "hero").maxHp; B.endPlayerTurn(S, b); } return f(); };
  for (const id of Object.keys(D.enemies).filter((k) => D.enemies[k].boss)) {
    ok(`${id} has a mechanic`, X.hasKit(id));
    const { b, u, h } = start(id);
    ok(`${id} explains itself`, X.bossTip(b, h).length > 20);
    for (let i = 0; i < 40 && !b.over; i++) { h.hp = h.maxHp; if (!u.dead) hit(b, u, Math.ceil(u.maxHp / 12)); const copy = JSON.parse(JSON.stringify(b)); if (JSON.stringify(copy) !== JSON.stringify(b)) ok(`${id} state is plain data`, false); if (!b.over) B.endPlayerTurn(S, b); }
    ok(`${id} fight can be won`, b.over === "victory", b.over);
    ok(`${id} leaves nothing marked`, !(b.arena.marks ?? []).length);
  }
  { const { b, u, h } = start("bandit_chief");
    ok("Grist marks squares", until(b, () => !!u.sig!.wind)); ok("standing in a mark keeps the turn open", X.marksAt(b, h.x).length > 0 && ((h.actions = 0), (h.bonus = false), !B.turnSpent(S, b, h)));
    h.x = 0; b.arena.marks = b.arena.marks!.map((m) => ({ ...m, from: 7, to: 8 })); const ev = B.endPlayerTurn(S, b); ok("stepping clear avoids it and exposes him", !ev.some((e) => String(e.msg).includes("caught in")) && B.hasCond(u, "exposed")); }
  { const { b, u, h } = start("bandit_chief"); until(b, () => !!u.sig!.wind); b.arena.marks = b.arena.marks!.map((m) => ({ ...m, from: 0, to: 8 })); const was = h.hp; B.endPlayerTurn(S, b); ok("staying put hurts", h.hp < was); }
  { const { b, u } = start("bandit_chief"); until(b, () => !!u.sig!.wind); B.addCond(b, [], u, "stunned", 1); B.endPlayerTurn(S, b); ok("stunning him cancels it", !u.sig!.wind && !b.arena.marks!.length); }
  { const { b, u } = start("goblin_king"); hit(b, u, Math.ceil(u.maxHp * 0.65)); const g = b.units.find((q) => q.defId === "goblin_guard")!; let was = u.hp; hit(b, u, 10); ok("guards halve damage to the King", was - u.hp === 5); hit(b, g, 99); was = u.hp; hit(b, u, 4); ok("without guards he takes it all", was - u.hp === 4); }
  { const { b, u } = start("spider_queen"); const egg = () => b.units.find((q) => q.defId === "egg_sac"); ok("Vessa lays eggs", until(b, () => !!egg())); ok("eggs hatch", until(b, () => b.units.some((q) => q.defId === "spiderling"))); hit(b, u, 999); ok("her brood dies with her", B.checkOver(b) === "victory"); }
  { const { b, u } = start("lich"); hit(b, u, 9999); ok("Vorath gets up once, even from one huge hit", !u.dead && u.hp > 0); hit(b, u, 9999); ok("but only once", u.dead); }
  { const { b, u } = start("lich"); hit(b, u, Math.ceil(u.maxHp * 0.55)); hit(b, b.units.find((q) => q.object), 999); ok("breaking the phylactery stuns him", B.hasCond(u, "stunned")); hit(b, u, 9999); ok("and then he stays dead", u.dead); }
  { const { b, u } = start("frostmaw"); hit(b, u, Math.ceil(u.maxHp * 0.55)); let was = u.hp; hit(b, u, 10); ok("ice armour halves damage", was - u.hp === 5); was = u.hp; hit(b, u, 4, "arcane", { crit: true }); ok("a critical shatters it", was - u.hp === 4 && u.sig!.armor === 0);
    until(b, () => !!u.sig!.wind); ok("Avalanche leaves a gap in reach", [0, 1, 2, 3, 4, 5, 6, 7, 8].some((x) => !X.marksAt(b, x).length && Math.abs(x - B.unit(b, "hero").x) <= 3)); }
  { const { b, u } = start("high_priest"); until(b, () => u.sig!.verse === 1); hit(b, u, Math.ceil(u.maxHp * 0.2)); B.endPlayerTurn(S, b); ok("enough damage breaks the hymn", u.sig!.verse === 0 && B.hasCond(u, "exposed")); }
  { const { b, u } = start("cinderwing"); until(b, () => u.sig!.air); hit(b, u, Math.ceil(u.maxHp * 0.2)); ok("Cinderwing can be knocked down", !u.sig!.air && !b.arena.marks!.length); }
  { const { b, u, h } = start("starless_one"); hit(b, u, Math.ceil(u.maxHp * 0.4)); ok("your reflection joins the fight", b.units.some((q) => q.defId === "reflection")); h.x = 0; until(b, () => !!u.sig!.wind); ok("Collapse pulls you inward", h.x > 0, { x: h.x, sig: u.sig, over: b.over, hp: h.hp, downed: h.downed, dead: h.dead }); }
  S.player.attrs.VIT = 14; S.player.hp = 10;

  // party, death, items
  const comp = D.npcT.companions[0].id;
  S.player.gold = 0; ok("companions cost gold", !P.recruit(S, comp).ok);
  S.flags.fallen = [comp]; S.player.gold = 999; ok("dead companions stay dead", !P.recruit(S, comp).ok);
  S.player.gold = 5; ok("first death is affordable", Dth.canResurrect(S)); S.stats.deaths = 1; ok("second death is not free", !Dth.canResurrect(S));
  S.stats.deaths = 0;
  addItem(S, "iron_sword", 1); setS(S); saveGame(S); ok("save round-trips", loadGame()?.player.name === "T");

  // content
  for (const l of [fallbackNarration("failure", {}), fallbackNarration("success", {}), fallbackNarration("room.boss", {})]) ok(`no unfilled or lowercase narration: "${l}"`, !/[{}]/.test(l) && !/(^|[.!?] )[a-z]/.test(l), l);
  for (const t of D.encounters.choice) for (const o of t.options ?? []) {
    ok(`${t.id}/${o.id} is well formed`, !!o.label && Array.isArray(o.fx) && (o.intent ? K.INTENTS.includes(o.intent) : !!o.text && !!o.sub));
    if (o.intent) { const p = K.previewOdds(S, { intent: o.intent, suggested_skill: o.skill, risk_level: o.risk }, { ...ctx, creature: ["dying_foe", "gambler"].includes(t.id) }); ok(`${t.id}/${o.id} is possible`, !p.impossible, p); }
  }
  for (const a of Object.values<any>(D.rules.affixes)) ok(`affix ${a.name} has effects`, a.effects.length > 0);
  void getS;
  console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
})();
