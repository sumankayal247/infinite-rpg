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
