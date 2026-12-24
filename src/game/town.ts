/* eslint-disable @typescript-eslint/no-explicit-any */
// Settlement services: shop (haggle/steal), blacksmith, inn, healer, shrine, tavern (quests/rumors/recruits), world travel.
import { D } from "./data";
import { getS, ui, notify, pushLog, toast, stage } from "./state";
import { enchantItem, wanderStock, buyItem, sellItem, shopStock, repairItem, upgradeItem, equipItem, unequipSlot, addItem, tierCap } from "./economy";
import { haggle, playerCheck, shopTheftDc } from "./skills";
import { npcFor } from "./npc";
import { addWanted, lawResponse, jail, payFine, fineAmount } from "./crime";
import { deriveStats, clamp } from "./engine";
import { campScene, recruit, companionMaxHp } from "./party";
import { healWounds, woundCost } from "./death";
import { respec, respecCost } from "./progression";
import { accept, abandon, turnIn, gatherCheck, offerQuests } from "./quest";
import { rumorsHere, bump } from "./reputation";
import { record, today } from "./campaign";
import { stream } from "./rng";
import { regionPath, travelDays, regionUnlocked } from "./map";
import { sfx } from "./audio";
import { settleRoll, passTime, giveXp, goTown, autosave, narrateAsync, startFight, enterDungeon } from "./controller";
import { afterWin, launchOwed, shopClosed } from "./rooms";
import { buildHome, diceRoll, diceStart, diceTake, hearthRest, homeLevel, standing, toggleRelic } from "./perks";
import { openScene, roadScene } from "./story";
import { syncParty } from "./party";
import { regionDungeons } from "./dungeon";
import { reactToAction } from "./party";

export function openShop(kind: "shop" | "smith" | "wander", region?: string) {
  const S = getS();
  const reg = region ?? S.loc.region;
  const npc = npcFor(S, kind === "smith" ? "smith" : "merchant", reg);
  npc.known = true;
  // Bargains stick for the day: reopening the door is not a reroll.
  const deal = S.flags.deals?.[reg + kind];
  const old = deal?.day === today(S) ? deal : null;
  ui.shop = { kind, region: reg, discount: old?.discount ?? 0, surcharge: (kind === "wander" ? 0.15 : 0) + (old?.surcharge ?? 0), refuse: old?.refuse ?? false, msg: `${npc.name} eyes you. "Looking to ${kind === "smith" ? "work metal" : "trade"}?"`, tab: kind === "smith" ? "repair" : "buy", haggled: !!old, npc: npc.id };
  ui.modal = kind === "smith" ? "smith" : "shop";
  passTime(0);
  notify();
}
export function closeShop() {
  ui.modal = null; ui.shop = null; notify();
  if (getS().loc.kind === "dungeon") shopClosed();
}
export const shopInfo = () => { const S = getS(); return ui.shop ? { stock: ui.shop.kind === "wander" ? wanderStock(S, ui.shop.region) : shopStock(S, ui.shop.region) } : { stock: [] as string[] }; };
export function buy(id: string) {
  const S = getS(); const sh = ui.shop!;
  if (sh.refuse) { toast("The merchant refuses to trade with you."); return; }
  const disc = sh.discount - sh.surcharge;
  const r = buyItem(S, id, sh.region, disc);
  sh.msg = r.msg; if (r.ok) sfx("coin"); else sfx("miss"); autosave(); notify();
}
export function sell(uid: string) {
  const S = getS(); const sh = ui.shop!;
  if (sh.refuse) { toast("The merchant refuses to trade with you."); return; }
  const r = sellItem(S, uid, sh.region, 1);
  sh.msg = r.msg; if (r.ok) sfx("coin"); autosave(); notify();
}
export async function doHaggle(text: string) {
  const S = getS(); const sh = ui.shop!;
  if (ui.busy) return;
  if (sh.haggled) { toast("You've already haggled here."); return; }
  const npc = sh.npc ? S.npcs[sh.npc] : null;
  ui.busy = true; notify();
  const h = haggle(S, npc, text);
  await settleRoll(h.roll, () => {
    S.flags.deals = { ...(S.flags.deals ?? {}), [sh.region + sh.kind]: { day: today(S), discount: h.discount, surcharge: h.surcharge, refuse: h.refuse } };
    S.stats.socialWins += h.discount ? 1 : 0;
  });
  sh.haggled = true; sh.discount = h.discount; sh.surcharge += h.surcharge; sh.refuse = h.refuse;
  sh.msg = h.refuse ? "The merchant throws up their hands: no deal today!" : h.discount ? `Success! A ${Math.round(h.discount * 100)}% discount.` : "The merchant isn't impressed. Prices rise slightly.";
  ui.busy = false; autosave(); notify();
}
export async function stealFromShop(id: string) {
  const S = getS(); const sh = ui.shop!;
  const npc = sh.npc ? S.npcs[sh.npc] : null;
  const def = D.items[id];
  if (ui.busy) return;
  if (triedToSteal(S, sh.region, id)) { toast("They're watching that one now. Try again tomorrow."); return; }
  ui.busy = true; notify();
  const roll = playerCheck(S, "Steal (AGI)", "AGI", shopTheftDc(S, def.tier, npc), { tag: "theft" });
  let msg = "", fight = false;
  await settleRoll(roll, () => {
    const t = S.flags.thefts?.day === today(S) ? S.flags.thefts.ids : [];
    S.flags.thefts = { day: today(S), ids: [...t, sh.region + id] };
    if (roll.success) {
      addItem(S, id, 1); S.stats.steals++; bump(S, { axis: "criminal", n: 3, region: sh.region, regionN: -2 });
      msg = `You pocket ${def.name} unnoticed!`;
      record(S, "stole_item", { targets: [id], tags: ["theft", "crime"], direct: [def.name] });
      for (const m of reactToAction(S, "theft")) pushLog(m, "sys");
      if (npc) npc.memories.push("had an item stolen (unsolved)");
      return;
    }
    addWanted(S, sh.region, roll.fumble ? 2 : 1, "was caught stealing from a shopkeeper");
    if (npc) { npc.rel.trust = clamp(npc.rel.trust - 30, -100, 100); npc.rel.hostility = clamp(npc.rel.hostility + 25, -100, 100); npc.memories.push("caught the player stealing"); }
    const resp = S.loc.kind === "town" ? lawResponse(S, sh.region) : "fine";
    if (resp === "fine") { const f = fineAmount(S, sh.region); const p = payFine(S, sh.region); msg = `Caught! The guards fine you ${f}g (paid ${p.paid}g).`; }
    else if (resp === "jail") { const j = jail(S, sh.region); passTime(j.days * 24); msg = `Caught and jailed for ${j.days} days.`; }
    else { fight = true; S.owed = { label: "Town Guard" }; }
  });
  sh.msg = msg;
  if (fight) { toast("Caught! Guards charge in!", "bad"); ui.busy = false; closeShop(); await launchOwed(); return; }
  sfx(roll.success ? "coin" : "miss");
  ui.busy = false; autosave(); notify();
}
export const triedToSteal = (S: ReturnType<typeof getS>, region: string, id: string) => S.flags.thefts?.day === today(S) && S.flags.thefts.ids.includes(region + id);
export function doEnchant(uid: string) { const r = enchantItem(getS(), uid, stream("loot")); ui.shop!.msg = r.msg; if (r.ok) { sfx("levelup"); stage.shake(2); } autosave(); notify(); }
export function build(id: string) {
  const S = getS();
  if (!buildHome(S, id)) { toast("Not enough gold."); return; }
  const h = D.adv.home[id]; pushLog(`🏠 ${h.name}: ${h.desc[homeLevel(S, id) - 1]}`, "good");
  if (id === "yard") syncParty(S);
  sfx("levelup"); autosave(); notify();
}
export function wearRelic(id: string) { const m = toggleRelic(getS(), id); if (m) toast(m); else sfx("click"); autosave(); notify(); }
export function dicePlay(a: "start" | "roll" | "take") {
  const S = getS();
  if (a === "start") { if (diceStart(S)) { diceRoll(S); sfx("dice"); } else toast("Not now."); }
  else if (a === "roll") sfx(diceRoll(S) === 1 ? "miss" : "dice");
  else { const n = diceTake(S); if (n) { sfx("coin"); pushLog(`You walk away from the dice table with ${n} gold.`, "good"); } }
  autosave(); notify();
}
export function doRepair(uid: string) { const r = repairItem(getS(), uid); ui.shop!.msg = r.msg; if (r.ok) sfx("coin"); autosave(); notify(); }
export function doUpgrade(uid: string) { const r = upgradeItem(getS(), uid); ui.shop!.msg = r.msg; if (r.ok) { sfx("levelup"); stage.shake(2); } autosave(); notify(); }
export function doEquip(uid: string) { pushLog(equipItem(getS(), uid), "sys"); sfx("click"); notify(); }
export function doUnequip(slot: "weapon" | "armor" | "trinket") { unequipSlot(getS(), slot); notify(); }

// ---------- town services ----------
export const innPrice = () => { const S = getS(); return homeLevel(S, "hearth") ? 0 : Math.round(D.rules.price.rest_inn * (1 + S.player.level * 0.3) * (S.world[S.loc.region].priceMod)); };
export function inn() {
  const S = getS();
  if (ui.busy) return;
  const cost = innPrice();
  if (S.player.gold < cost) {
    // Broke heroes are never stuck: the barn is free, just not very good.
    const m = deriveStats(S.player);
    S.player.hp = Math.max(S.player.hp, Math.ceil(m.maxHp * 0.6)); S.player.res = Math.max(S.player.res, Math.ceil(m.maxRes * 0.6));
    for (const p of S.party) p.hp = Math.max(p.hp, Math.ceil(companionMaxHp(p) * 0.6));
    passTime(12);
    pushLog("You can't afford a bed, so you sleep in the barn. It's free, and you feel somewhat better.", "good");
    sfx("heal"); autosave(); notify(); return;
  }
  S.player.gold -= cost;
  const m = deriveStats(S.player);
  S.player.hp = m.maxHp; S.player.res = m.maxRes;
  for (const p of S.party) p.hp = 9999;
  S.player.wounds = S.player.wounds.filter((w) => w === "scarred");
  passTime(10); hearthRest(S);
  if (cost) pushLog(`You sleep at the inn (${cost}g). HP and resources restored.`, "good"); else pushLog("You sleep by your own fire. HP and resources restored.", "good");
  for (const l of campScene(S)) pushLog(l, "gm", true);
  sfx("heal"); goTown();
}
export function healer() {
  const S = getS();
  if (!S.world[S.loc.region].settlement.services.includes("healer")) { toast("No healer here."); return; }
  const c = woundCost(S);
  if (!S.player.wounds.length) { toast("You have no wounds."); return; }
  if (S.player.gold < c) { toast(`Treatment costs ${c}g.`, "bad"); return; }
  S.player.gold -= c; healWounds(S); pushLog(`The healer treats a wound (${c}g).`, "good"); sfx("heal"); passTime(4); autosave(); notify();
}
export function shrineRespec() {
  const S = getS();
  const r = respec(S);
  pushLog(r.msg, r.ok ? "good" : "bad");
  if (r.ok) { ui.modal = "levelup"; sfx("levelup"); }
  notify();
}
export const respecPrice = () => respecCost(getS());
export function tavernRecruit(id: string) {
  const r = recruit(getS(), id); pushLog(r.msg, r.ok ? "good" : "bad"); toast(r.msg, r.ok ? "good" : "bad"); autosave(); notify();
}
export function acceptQuest(id: string) { const m = accept(getS(), id); toast(m); pushLog(m, "sys"); sfx("click"); autosave(); notify(); }
export function abandonQuest(id: string) { const m = abandon(getS(), id); if (m) pushLog(m, "bad"); notify(); }
export function completeQuest(id: string, choice: "honor" | "ransom" = "honor") {
  const S = getS();
  const r = turnIn(S, id, choice);
  for (const m of r.msgs) pushLog(m, "good");
  if (r.xp) for (const l of giveXp(r.xp)) pushLog(l, "good");
  sfx("coin"); autosave(); notify();
}
export function openTavern() { const S = getS(); offerQuests(S, S.loc.region); gatherCheck(S); ui.modal = "tavern"; ui.tavernTab = "quests"; notify(); }
export function rumorList(): string[] {
  const S = getS();
  const r = rumorsHere(S, S.loc.region).map((x) => `${x.text}${x.truth === "correct" ? "" : x.truth === "exaggerated" ? " (they say it was far worse)" : " (hard to believe)"}`);
  const fb = stream("cosmetic").pick(D.fallback.rumors as string[]);
  return [...r, fb];
}
// ---------- world travel ----------
export function regionInfo(id: string) {
  const S = getS();
  const reg = D.regionMap[id];
  return { reg, st: S.world[id], unlocked: regionUnlocked(S, id), days: travelDays(S.loc.region, id), here: S.loc.region === id };
}
export async function travelTo(id: string) {
  const S = getS();
  if (id === S.loc.region) { toast("You are already here."); return; }
  if (!regionUnlocked(S, id)) { toast(`Requires level ${D.regionMap[id].level_min}.`, "bad"); return; }
  const path = regionPath(S.loc.region, id);
  const days = path.length - 1;
  ui.modal = null; ui.busy = true; notify();
  pushLog(`You set out for ${D.regionMap[id].name} (${days} day${days > 1 ? "s" : ""}).`, "sys");
  narrateAsync("travel", `Travel from ${D.regionMap[S.loc.region].name} to ${D.regionMap[id].name}`, {}, "travel");
  const r = stream("travel");
  const safe = standing(S, "bandits") || homeLevel(S, "tower") >= 3;
  const ambush = !safe && r.chance(0.25);
  passTime(days * D.rules.hours.travel_per_region);
  S.loc = { kind: "town", region: id };
  S.world[id].unlocked = true;
  S.world[id].discovered.push(S.world[id].settlement.name);
  record(S, "travelled", { location: id, tags: ["travel"], direct: [`Arrived in ${D.regionMap[id].name}`] });
  if (ambush) {
    pushLog("⚠ Ambush on the road!", "bad");
    const d = regionDungeons(S, id)[0];
    if ((await startFight(d, null, "combat", "Road Ambush")) === "victory") await afterWin();
    return;
  }
  ui.busy = false;
  if (r.chance(0.7)) { openScene(roadScene(S)); autosave(); return; }
  const found = r.int(4, 14) + S.player.level * 2;
  S.player.gold += found;
  pushLog(`On the road you find a lost purse (${found}g) and a quiet campfire. A peaceful journey.`, "good");
  goTown();
}
export { enterDungeon, tierCap, today, healWounds };
