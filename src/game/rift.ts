/* eslint-disable @typescript-eslint/no-explicit-any */
// The Endless Rift: floor after floor, a boss every fifth, one gift per floor, and no reason to stop except dying.
import { D } from "./data";
import { getS, notify, pushLog, stage, toast, ui } from "./state";
import { stream } from "./rng";
import { deriveStats } from "./engine";
import { addItem } from "./economy";
import { legend } from "./campaign";
import { getMeta, saveMeta } from "./telemetry";
import { autosave, goTown, passTime, startFight } from "./controller";
import { arenaFor } from "./story";
import { composeEncounter } from "./encounter";
import { spareRelic } from "./perks";
import { sfx } from "./audio";
import { clearRoom, afterWin } from "./rooms";
import { companionMaxHp } from "./party";
import type { Aftermath, Dungeon, GameState } from "./types";

export const RIFT_LEVEL = 4;
export const riftStart = (S: GameState) => (S.flags.riftDeep ? 10 : 0);
/** Floors start a little below the hero and climb one level every two floors. */
export const riftFoeLevel = (S: GameState, floor: number) => Math.max(2, S.player.level - 1 + Math.floor((floor - riftStart(S)) / 2) + (S.flags.riftDeep ? 2 : 0));
export const isBossFloor = (floor: number) => floor % 5 === 0;
export function enterRift() {
  const S = getS();
  if (ui.busy || S.player.level < RIFT_LEVEL) return;
  if (!S.rift.active) {
    passTime(2);
    S.rift = { ...S.rift, active: true, floor: riftStart(S), offer: null };
    pushLog("You step through the tear. It closes politely behind you.", "gm", true);
  }
  openRift();
}
export function openRift() {
  const S = getS(), spare = spareRelic(S);
  if (spare) pushLog(spare, "good");
  S.fight = undefined;
  ui.screen = "town"; ui.modal = S.flags.relicBoss ? "relic" : "rift"; ui.event = null; ui.busy = false;
  stage.scene("backdrop", { bg: D.biomes.crypt.bg }); autosave(); notify();
}
export async function riftFight() {
  const S = getS();
  if (ui.busy || !S.rift.active || S.rift.offer) return;
  clearRoom();
  const floor = S.rift.floor + 1, level = riftFoeLevel(S, floor), r = stream("encounter");
  const boss = isBossFloor(floor);
  const biome = r.pick(Object.keys(D.biomes));
  const d: Dungeon = { ...arenaFor(S, level), biome, template: r.pick(Object.keys(D.templates)) };
  if (boss) {
    const fit = Object.values<any>(D.enemies).filter((e) => e.boss && e.lvl <= level + 2);
    d.boss = r.pick(fit).id; d.biome = r.pick(D.enemies[d.boss].biomes as string[]);
  }
  const elite = !boss && floor % 5 === 3;
  const specs = composeEncounter(S, d, boss ? "boss" : elite ? "elite" : "combat", r).specs;
  const win: Aftermath = { text: "", fx: [{ k: "riftfloor", floor, boss: boss ? d.boss : undefined }], level };
  const res = await startFight(d, null, boss ? "boss" : elite ? "elite" : "combat", `The Rift, floor ${floor}`, undefined, { win, specs });
  if (res === "victory") await afterWin();
}
/** Called from the saved outcome of the fight, so a reload can't lose or repeat a floor. */
export function riftCleared(S: GameState, floor: number, boss?: string) {
  S.rift.floor = floor;
  const m = getMeta();
  if (floor > S.rift.best) S.rift.best = floor;
  if (floor > m.riftBest) { m.riftBest = floor; if (isBossFloor(floor)) { m.shards += 2; toast("New Rift record: +2 Legacy Shards", "good"); } saveMeta(); }
  S.rift.offer = stream("loot").shuffle([...(D.adv.rift as any[])]).slice(0, 3).map((b) => b.id);
  if (boss) { S.flags.relicBoss = boss; legend(S, `Held floor ${floor} of the Rift.`); }
}
export function takeRiftBoon(id: string) {
  const S = getS(), b = (D.adv.rift as any[]).find((x) => x.id === id);
  if (!b || !S.rift.offer?.includes(id)) return;
  const p = S.player;
  if (id === "rest") { const d = deriveStats(p); p.hp = d.maxHp; p.res = Math.max(p.res, S.player.classId === "warrior" ? p.res : d.maxRes); for (const c of S.party) c.hp = companionMaxHp(c); }
  else if (id === "hoard") { p.gold += 40 + 20 * riftFoeLevel(S, S.rift.floor); addItem(S, "mystic_dust", 2); }
  else {
    const fx = id === "luck" ? [deriveStats(p).critRange <= 19 ? "crit_18" : "crit_19"] : b.fx;
    p.boons = [...p.boons, { id: `rift_${id}_${S.rift.floor}`, name: b.name, fx, source: "rift" }];
  }
  S.rift.offer = null;
  sfx("levelup"); autosave(); notify();
}
export function endRift(S: GameState) {
  S.rift.active = false; S.rift.offer = null;
  S.player.boons = S.player.boons.filter((b) => b.source !== "rift");
  S.player.hp = Math.min(S.player.hp, deriveStats(S.player).maxHp);
}
export function leaveRift() {
  const S = getS();
  if (ui.busy) return;
  pushLog(`You climb out of the Rift after floor ${S.rift.floor}. The gifts it gave you stay behind.`, "good");
  endRift(S); passTime(6); goTown();
}
