/* eslint-disable @typescript-eslint/no-explicit-any */
// Fast rule checks for bugs that have bitten before. Run with `npm test`.
import fs from "fs";
import { initData, D } from "../src/game/data";
const F = ["rules", "classes", "items", "abilities", "enemies", "conditions", "loot", "locations", "dungeon_templates", "factions", "npc_templates", "quest_templates", "encounter_templates", "fallback", "adventures"];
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

  // ---------- adventures ----------
  const St = await import("../src/game/story");
  const Rm = await import("../src/game/rooms");
  const Pk = await import("../src/game/perks");
  const Rf = await import("../src/game/rift");
  const Dg = await import("../src/game/dungeon");
  const Pr = await import("../src/game/progression");
  const Ev = await import("../src/game/events");
  const W = await import("../src/game/world");
  const Q = await import("../src/game/quest");
  const { deriveStats } = await import("../src/game/engine");
  const tick = globalThis.setTimeout; globalThis.setTimeout = ((f: any, ms?: number, ...a: any[]) => tick(f, Math.min(ms ?? 0, 3), ...a)) as any; // no need to watch the animations
  const wait = (ms = 2) => new Promise((r) => setTimeout(r, ms));
  const dice = setInterval(() => C.diceContinue(), 1);
  const errors: unknown[] = []; const err = console.error; console.error = (...a) => { errors.push(a.map(String).join(" ").slice(0, 300)); err(...a); };
  const fresh = (cls = "warrior", level = 6) => { const s = C.freshState(cls, "Hero", "normal"); setS(s); s.player.level = level; Pr.refreshAbilities(s.player); s.player.gold = 5000; s.player.attrs.VIT = 60; s.player.hp = deriveStats(s.player).maxHp; ui.pendingLevel = false; ui.modal = null; ui.busy = false; ui.event = null; C.goTown(); return s; };
  const winFight = () => { const c = ui.combat!; for (const u of c.cs.units.filter((q) => q.team === "enemy")) for (let i = 0; i < 4 && !u.dead; i++) B.dealDamage(getS(), c.cs, [], B.unit(c.cs, "hero"), u, [{ amount: 99999, dtype: "arcane" }]); for (const u of c.cs.units) if (u.team === "enemy" && u.object) u.dead = true; };
  /** Click through whatever is on screen until the player is free again. */
  const settleUi = async (limit = 900) => { for (let i = 0; i < limit; i++) { await wait();
    if (ui.modal === "victory") C.victoryContinue();
    else if (ui.modal === "event" && ui.event?.stage === "result") void Rm.eventContinue();
    else if (ui.screen === "combat" && ui.combat && !ui.busy) { winFight(); void C.act({ type: "end" }); }
    else if (ui.modal === "levelup") C.closeLevelUp();
    else if (ui.modal === "relic") C.takeRelic(Pk.relicChoices(getS(), getS().flags.relicBoss)[0]);
    else if (!ui.busy && !ui.dice && (ui.modal !== "event" || ui.event?.stage === "choose")) return; }
    ok("the screen settles", false, { modal: ui.modal, screen: ui.screen, busy: ui.busy, ev: ui.event?.title }); };
  const scenes = Object.keys(D.adv.scenes).filter((k) => k !== "ending");
  for (const id of scenes) for (const op of D.adv.scenes[id].options) {
    const s = fresh(); addItem(s, "health_potion", 5);
    const who = D.adv.scenes[id].who; for (const c of ["mira", who].filter((x, i, a) => x && a.indexOf(x) === i)) { P.recruit(s, c); s.party.find((q) => q.id === c)!.questState = "active"; }
    if (who) St.setStage(s, who, id);
    St.openScene(id, { leave: true });
    const btn = ui.event!.options.find((x) => x.id === op.id)!;
    if (btn.disabled || !btn.label) ok(`${id}/${op.id} can be picked`, false, btn);
    const n = errors.length;
    void Rm.eventOption(op.id); await wait(6);
    await settleUi();
    const chained = !!who && ui.modal === "event";
    if (errors.length > n || !(ui.screen === "town" && (!ui.modal || chained)) || getS().owed || getS().fight) ok(`${id}/${op.id} plays through`, false, { screen: ui.screen, modal: ui.modal, owed: getS().owed });
  }
  ok("every written scene plays through", !errors.length, errors);
  ok("companion quests can all end in a perk", Object.values<any>(D.adv.companionQuests).every((q) => JSON.stringify(D.adv.scenes[q + "2"]).includes('"perk"')));
  ok("every perk, relic and gift does something", [...Object.values<any>(D.adv.relics).map((r) => r.fx), ...Object.values<any>(D.adv.perks).map((r) => [...r.self, ...r.hero])].flat().every((f: string) => { const h = Pr.newCharacter("warrior", "x"), a = JSON.stringify(deriveStats(h)); h.boons = [{ id: "t", name: "t", fx: [f], source: "t" }]; return JSON.stringify(deriveStats(h)) !== a; }));

  // reloading never helps
  { const s = fresh("warrior", 1); s.player.attrs.CHA = 1; let fought = 0, dodged = 0;
    for (let i = 0; i < 40 && fought < 3; i++) { fresh("warrior", 3); getS().player.attrs.CHA = 1; St.openScene("raiders_return"); void Rm.eventOption("sit"); await wait(4);
      const saved = loadGame()!; if (saved.owed) { fought++; C.continueGame(); for (let k = 0; k < 400 && ui.screen !== "combat"; k++) await wait(2); if (ui.screen !== "combat") dodged++; await settleUi(); } else await settleUi(); }
    ok("quitting while the dice roll does not dodge a fight", fought >= 3 && !dodged, { fought, dodged }); }
  { const s = fresh(); s.events = []; const e = Ev.scheduleEvent(s, "bandit_raid", "greenwood", 1)!; W.advance(s, 24); ok("a raid shows up in town", St.happenings(s).some((h) => h.id === "ev_" + e.event_id), s.events);
    St.happenings(s).find((h) => h.id === "ev_" + e.event_id)!.open(); void Rm.eventOption("hold"); await wait(6); void Rm.eventContinue(); }
  await settleUi();
  { const s = getS(); ok("a raid you beat is over", !St.happenings(s).some((h) => h.title === "Raiders at the Gate") && s.events.some((e) => e.template === "bandit_raid" && e.status === "prevented")); }
  { const s = fresh(); s.seeds.push({ id: "mule_due", day: 1 }); St.happenings(s)[0].open(); void Rm.eventOption("follow"); await wait(6); await settleUi(); ok("a consequence happens once", !s.seeds.length); }
  { const s = fresh(); W.advance(s, 24 * 10); ok("a long absence is lived one day at a time", s.events.some((e) => e.template === "festival" && e.triggeredDay === 2), s.events.map((e) => [e.template, e.triggeredDay])); }

  // dungeons
  { const s = fresh(); const d = s.dungeons.dg_goblin_cave; for (const n of d.nodes) n.done = true; d.cleared = true; Dg.reoccupy(s, d);
    const boss = d.nodes.filter((n) => n.type === "boss"); ok("a re-occupied dungeon still has a boss to beat", boss.length === 1 && !boss[0].done && D.templates[d.template].boss === d.boss);
    C.enterDungeon(d.id); for (let i = 0; i < 9 && !d.cleared; i++) { const r = Dg.reachable(d); if (!r.length) break; void C.chooseNode(r[0].id); await wait(6); await settleUi(); if (ui.screen === "dungeon" && ui.event) { void Rm.eventOption("leave"); await wait(4); await settleUi(); } }
    ok("and can be cleared again", d.cleared, { pos: d.pos, left: d.nodes.filter((n) => !n.done).map((n) => n.type) }); ok("clearing it pays a relic", s.player.relics.length === 1, s.player.relics); }
  { const s = fresh(); const d = s.dungeons.dg_goblin_cave; d.cleared = false; const last = d.nodes.find((n) => n.type === "boss")!; last.type = "elite"; last.done = true; d.pos = last.id; saveGame(s); const back = loadGame()!; const bn = back.dungeons.dg_goblin_cave.nodes.find((n) => n.id === last.id)!; ok("old saves stuck in a bossless dungeon are repaired", bn.type === "boss" && !bn.done); }
  { const s: any = fresh(); for (const k of ["bestiary", "seeds", "home", "rift", "oaths"]) delete s[k]; for (const k of ["relics", "worn", "boons", "mastery", "masteryPicks"]) delete s.player[k]; saveGame(s); C.continueGame(); await wait(4); const b = getS(); ok("a save from the last version loads", b.player.masteryPicks === 1 && b.rift.floor === 0 && deriveStats(b.player).maxHp > 0); await settleUi(); }
  { let bad2 = 0; for (let i = 0; i < 60; i++) { const s = C.freshState("rogue", "x", "normal"); for (const d of Object.values(s.dungeons)) if (!d.nodes.some((n) => n.layer < 4 && ["combat", "elite"].includes(n.type))) bad2++; } ok("every dungeon has a fight before layer 4", !bad2, bad2); }
  { const s = fresh(); s.quests = [{ id: "q", tid: "rescue", title: "", desc: "", giver: "", region: "greenwood", dungeon: "dg_bandit_camp", state: "IN_PROGRESS", obj: { type: "visit", room: "prisoner", progress: 0, count: 1 }, reward: { gold: 1, xp: 1 }, deadline: 99, outcome: "" } as any]; const d = s.dungeons.dg_bandit_camp; d.pos = d.nodes.find((n) => n.type === "boss")!.id; ok("a missed quest room can be gone back for", Dg.missedRooms(s, d).length > 0);
    s.quests[0].outcome = "ready"; s.quests[0].deadline = 1; s.hours = 24 * 20; Q.expireQuests(s); ok("a finished quest doesn't expire", s.quests[0].state !== "EXPIRED" && s.quests[0].state !== "FAILED", s.quests[0].state); }

  // pause, relics, mastery, home, dice, oaths
  { const s = fresh(); void C.startFight(s.dungeons.dg_goblin_cave, null, "combat"); for (let i = 0; i < 400 && (ui.busy || ui.screen !== "combat"); i++) await wait(); ui.paused = true; ui.modal = "pause"; ui.modal = null; ui.paused = false; winFight(); void C.act({ type: "end" }); ui.paused = true; ui.modal = "pause"; await wait(8); await settleUi(); ok("a pause never outlives its fight", !ui.paused); }
  { const s = fresh(); for (const r of ["dented_horn", "cracked_phylactery", "dead_star"]) Pk.gainRelic(s, r); ok("two relics are worn at first", s.player.worn.length === 2 && !!Pk.toggleRelic(s, "dead_star")); s.home.trophy = 2; ok("the trophy hall adds a third", !Pk.toggleRelic(s, "dead_star") && deriveStats(s.player).critRange === 18);
    const b = B.buildCombat(s, [{ id: "bandit", level: 6 }], { biome: "forest", boss: false }); ok("the horn calls a guard", b.units.some((u) => u.name === "Loyal Guard" && u.team === "player")); const h = B.unit(b, "hero"), f = b.units.find((u) => u.team === "enemy")!; B.dealDamage(s, b, [], f, h, [{ amount: 99999, dtype: "arcane" }]); ok("the phylactery saves you once", h.hp > 0 && !h.downed); B.dealDamage(s, b, [], f, h, [{ amount: 9999, dtype: "arcane" }]); ok("and only once", h.downed || h.dead); }
  { const s = fresh("mage", 6); s.player.masteryPicks = 1; const o = Pr.masteryOptions(s.player).find((x) => x.id === "thrift")!; const c0 = D.abilities[o.ability].cost; ok("mastery can be picked", Pr.pickMastery(s.player, o.ability, o.id)); const b = B.buildCombat(s, [{ id: "bandit", level: 6 }], { biome: "forest", boss: false }); ok("and changes the ability", B.abOf(B.unit(b, "hero"), o.ability).cost < c0 && D.abilities[o.ability].cost === c0); }
  for (const cls of D.classes.map((c: any) => c.id)) { const s = fresh(cls, 60); s.player.featPicks = 30; s.player.masteryPicks = 4; for (let i = 0; i < 40; i++) { const f = Pr.featOptions(s.player)[0]; if (!f || !Pr.pickFeat(s.player, f.id)) break; } ok(`${cls} never faces a choice with no options`, s.player.featPicks === 0 || Pr.featOptions(s.player).length > 0); }
  { const s = fresh(); s.player.gold = 1e5; for (const h of Object.keys(D.adv.home)) for (let i = 0; i < 3; i++) if (!Pk.buildHome(s, h)) ok(`${h} level ${i + 1} can be built`, false); ok("home is finished at level 3", !Pk.buildHome(s, "forge")); s.hours += 24 * 3; ok("the garden grows potions", /Greater/.test(Pk.harvest(s) ?? "")); ok("and needs time to regrow", !Pk.harvest(s)); }
  { let sum = 0; const n = 4000, s = fresh(); for (let i = 0; i < n; i++) { s.player.gold = 1000; s.flags.dice = undefined; Pk.diceStart(s); const st = s.flags.dice.stake; Pk.diceRoll(s); while (s.flags.dice.on && s.flags.dice.pot < 20 * st / 9) Pk.diceRoll(s); sum += (Pk.diceTake(s) - st) / st; } ok("the dice table keeps a small edge", sum / n < 0.02 && sum / n > -0.25, sum / n); }
  { const s = C.freshState("warrior", "x", "normal"); const hp = deriveStats(s.player).maxHp; const m: any = { boons: { purse: 1, hardy: 1, friend: 1, spark: 1, heirloom: 1 } }; const g = s.player.gold; Pk.applyStart(s, m, ["frail", "want"]); ok("legacy boons and oaths apply", s.player.gold === g + 40 && s.player.relics.length === 1 && P.hireCost(s) === 0 && s.oaths.length === 2 && deriveStats(s.player).maxHp < hp + 4); }
  { const s = fresh("warrior", 9); for (let i = 0; i < 3; i++) { void Rf.enterRift(); } ok("the Rift opens", ui.modal === "rift"); for (let f = 1; f <= 6; f++) { void Rf.riftFight(); await wait(6); await settleUi(); ok(`Rift floor ${f} pays a gift`, s.rift.floor === f && s.rift.offer?.length === 3, s.rift); Rf.takeRiftBoon(s.rift.offer![0]); } ok("a Rift boss pays a relic", s.player.relics.length === 1); saveGame(s); C.continueGame(); await wait(4); ok("the Rift is still there after a reload", ui.modal === "rift" && getS().rift.floor === 6); Rf.leaveRift(); await settleUi(); ok("its gifts stay behind", !getS().player.boons.some((b) => b.source === "rift") && !getS().rift.active); }
  for (const e of ["seal", "shatter", "sit"]) { const s = fresh("warrior", 12); s.flags.ending = true; C.goTown(); ok(`the ending offers ${e}`, !!ui.event?.options.some((o) => o.id === e)); void Rm.eventOption(e); await wait(6); await settleUi(); ok(`ending ${e} lands`, e === "sit" ? (ui.screen as string) === "gameover" && !!ui.gameOver?.triumph : ui.screen === "town" && !s.flags.ending); }
  { const s = fresh("cleric", 9); s.player.name = "Ada"; const Dt = await import("../src/game/death"); Dt.makeHeir(s); ok("heirs know their abilities", s.player.level === 4 && s.player.abilities.length > 2 && s.player.name === "Ada II", s.player.abilities); Dt.makeHeir(s); ok("and are numbered properly", s.player.name === "Ada III", s.player.name); }
  { const s = fresh(); s.stats.combats = 9; const seen = new Set<string>(); for (const mod of Object.keys(D.adv.eliteMods)) { const b = B.buildCombat(s, [{ id: "bandit", level: 6, elite: true, mod }, { id: "bandit", level: 6 }], { biome: "forest", boss: false }); B.advance(s, b, [], true); for (let i = 0; i < 4 && !b.over; i++) { B.unit(b, "hero").hp = B.unit(b, "hero").maxHp; B.endPlayerTurn(s, b); } seen.add(b.units.find((u) => u.mod)!.name); } ok("elite traits all fight", seen.size === 6, [...seen]); }
  { const s = fresh(); P.recruit(s, "korga"); const k = s.party[0], t0 = k.trust; P.reactToAction(s, "courage"); ok("Korga respects courage", k.trust > t0); }
  clearInterval(dice); console.error = err;
  void getS;
  console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
})();
