"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
// Screens for what's happening in town, relics, home, the Rift, oaths, masteries and dice.
import { D } from "@/game/data";
import { getS, ui, notify } from "@/game/state";
import * as C from "@/game/controller";
import * as T from "@/game/town";
import { happenings } from "@/game/story";
import { boonText, buyLegacy, diceGame, diceStake, homeCost, homeLevel, relicChoices, relicSlots, standing } from "@/game/perks";
import { isBossFloor, leaveRift, riftFight, riftFoeLevel, riftStart, takeRiftBoon } from "@/game/rift";
import { masteryOptions } from "@/game/progression";
import { deriveStats } from "@/game/engine";
import { getMeta, saveMeta } from "@/game/telemetry";
import { Btn, Modal } from "./Overlays";
import { Bar } from "./Panels";

const close = () => { ui.modal = null; notify(); };

export function Happenings() {
  const hs = happenings(getS());
  if (!hs.length) return null;
  return (
    <>
      <h4 className="gold">Happening now</h4>
      <div className="grid g2">{hs.map((h) => <Btn key={h.id} cls={h.good ? "good" : h.urgent ? "danger" : "quiet"} disabled={ui.busy} onClick={h.open}>{h.icon} {h.title}<small>{h.sub}</small></Btn>)}</div>
    </>
  );
}

const RelicCard = ({ id, onClick, on }: { id: string; onClick: () => void; on?: boolean }) => { const r = D.adv.relics[id]; return <button className="card" data-on={on ? 1 : 0} onClick={onClick}><div style={{ fontSize: "1.6em" }}>{r.icon}</div><div className="gold">{r.name}</div><div>{r.desc}</div></button>; };
export function RelicPick() {
  const S = getS(), boss = S.flags.relicBoss as string;
  const ids = boss ? relicChoices(S, boss) : [];
  return (
    <Modal title="✦ Claim a relic">
      <p className="dim">{D.enemies[boss]?.name} kept these. You can carry off one. You wear {relicSlots(S)} relics at a time, and change them in your Pack.</p>
      <div className="grid g2">{ids.map((id) => <RelicCard key={id} id={id} onClick={() => C.takeRelic(id)} />)}</div>
    </Modal>
  );
}
export function Relics({ S }: { S: any }) {
  const p = S.player;
  if (!p.relics.length) return null;
  return (
    <>
      <h4>Relics ({p.worn.length}/{relicSlots(S)} worn)</h4>
      {p.relics.map((id: string) => { const r = D.adv.relics[id], on = p.worn.includes(id); return (
        <div key={id} className="row" style={{ alignItems: "flex-start" }}><span>{r.icon} <span className="gold">{r.name}</span><br /><span className="dim">{r.desc}</span></span><button className={`btn sm ${on ? "quiet" : ""}`} disabled={ui.screen === "combat"} onClick={() => T.wearRelic(id)}>{on ? "Take off" : "Wear"}</button></div>); })}
      <h4>Pack</h4>
    </>
  );
}
export function Gifts({ S }: { S: any }) {
  const bs = S.player.boons, st = D.adv.standing.filter((x: any) => standing(S, x.faction));
  if (!bs.length && !st.length) return null;
  const day = Math.floor(S.hours / 24) + 1;
  return (
    <>
      <h4>Gifts and blessings</h4>
      {bs.map((b: any) => <div key={b.id}><span className="gold">{b.name}</span> <span className="dim">{boonText(b.fx) || (D.adv.rift.find((x: any) => x.name === b.name)?.desc ?? "")}{b.source.startsWith("until:") ? ` · ${Math.max(0, +b.source.slice(6) - day)} days left` : b.source === "rift" ? " · until you leave the Rift" : ""}</span></div>)}
      {st.map((x: any) => <div key={x.faction}><span className="gold">{D.factionMap[x.faction].name}</span> <span className="dim">{x.desc}</span></div>)}
    </>
  );
}
export function HomeLine({ S }: { S: any }) {
  const own = Object.keys(S.home).filter((k) => S.home[k] > 0);
  if (!own.length) return null;
  return <><h4>Home</h4>{own.map((k) => <div key={k}>{D.adv.home[k].icon} {D.adv.home[k].name} <span className="dim">level {S.home[k]}</span></div>)}</>;
}
export function HomeModal() {
  const S = getS();
  return (
    <Modal title="🏠 A place of your own" wide onClose={close}>
      <div className="row"><span className="dim">Six rooms, three levels each. What you build stays with your bloodline, and works wherever you are.</span><span className="gold">{S.player.gold}g</span></div>
      <div className="grid g2" style={{ marginTop: 8 }}>{Object.entries<any>(D.adv.home).map(([id, h]) => { const l = homeLevel(S, id), c = homeCost(S, id); return (
        <div key={id} className="card" style={{ cursor: "default" }}>
          <div className="row"><b className="gold">{h.icon} {h.name}</b><span className="dim">{"●".repeat(l)}{"○".repeat(3 - l)}</span></div>
          {l > 0 && <div className="good">{h.desc[l - 1]}</div>}
          {c !== null ? <><div className="dim">Next: {h.desc[l]}</div><Btn cls="sm good" disabled={S.player.gold < c} onClick={() => T.build(id)}>{l ? "Improve" : "Build"} {c}g</Btn></> : <div className="dim">Finished.</div>}
        </div>); })}</div>
    </Modal>
  );
}
export function RiftModal() {
  const S = getS(), r = S.rift, d = deriveStats(S.player), next = r.floor + 1;
  const gifts = S.player.boons.filter((b) => b.source === "rift");
  const boss = isBossFloor(next);
  return (
    <Modal title={`🌀 The Endless Rift${r.floor > riftStart(S) ? `: floor ${r.floor} cleared` : ""}`} wide>
      <Bar v={S.player.hp} max={d.maxHp} cls="hp" label={`HP ${S.player.hp}/${d.maxHp}`} />
      {r.offer ? <>
        <p>The Rift offers a gift. Pick one. It lasts until you leave.</p>
        <div className="grid g3">{r.offer.map((id) => { const b = D.adv.rift.find((x: any) => x.id === id); return <button key={id} className="card" onClick={() => takeRiftBoon(id)}><div className="gold">{b.name}</div><div>{b.desc}</div></button>; })}</div>
      </> : <>
        <p>{r.floor === riftStart(S) ? "Fight floor after floor. You pick a gift after each one, and every fifth floor holds a boss with a relic. Foes grow stronger every second floor. Leave whenever you like and keep all you've found; fall, and it ends like any other defeat." : boss ? "Something large is breathing on the other side of the next door." : "The next door is already open."}</p>
        <div className="grid g2">
          <Btn cls={boss ? "danger" : ""} disabled={ui.busy} onClick={riftFight}>{boss ? "👑" : "⚔"} Floor {next}<small>{boss ? "boss" : next % 5 === 3 ? "elite" : "fight"} · Lv {riftFoeLevel(S, next)}</small></Btn>
          <Btn cls="quiet" disabled={ui.busy} onClick={leaveRift}>🚪 Leave with your spoils<small>best: floor {r.best}</small></Btn>
        </div>
      </>}
      {gifts.length > 0 && <div className="dim" style={{ marginTop: 8 }}>Gifts: {gifts.map((g) => g.name).join(", ")}</div>}
    </Modal>
  );
}
export function Oaths({ on, set }: { on: string[]; set: (x: string[]) => void }) {
  return (
    <details><summary>Swear an oath, for a harder run and more Legacy Shards{on.length ? ` (+${on.length * 25}%)` : ""}</summary>
      <div className="grid g2" style={{ marginTop: 6 }}>{Object.entries<any>(D.adv.oaths).map(([id, o]) => <Btn key={id} cls={on.includes(id) ? "danger" : "quiet"} onClick={() => set(on.includes(id) ? on.filter((x) => x !== id) : [...on, id])}>{on.includes(id) ? "✔ " : ""}{o.name}<small>{o.desc} +25% shards</small></Btn>)}</div>
    </details>
  );
}
export function LegacyShop() {
  const m = getMeta();
  return (
    <>
      <h4 className="gold">Boons for every new hero</h4>
      {Object.entries<any>(D.adv.legacy).map(([id, b]) => { const n = m.boons[id] ?? 0, c = b.costs[n]; return (
        <div key={id} className="row"><span>{b.name} {b.costs.length > 1 && <span className="dim">{n}/{b.costs.length}</span>}<br /><span className="dim">{b.desc}</span></span><Btn cls="sm good" disabled={c === undefined || m.shards < c} onClick={() => { if (buyLegacy(m, id)) { saveMeta(); notify(); } }}>{c === undefined ? "Owned" : `${c} shards`}</Btn></div>); })}
    </>
  );
}
export function MasteryPicks() {
  const p = getS().player;
  if (p.masteryPicks <= 0) return null;
  return (
    <>
      <h4 className="gold">Master an ability ({p.masteryPicks})</h4>
      <div className="grid g2">{masteryOptions(p).map((o) => <button key={o.ability + o.id} className="card" onClick={() => C.takeMastery(o.ability, o.id)}><div className="gold">{o.name}</div><div>{o.desc[0].toUpperCase() + o.desc.slice(1)}</div></button>)}</div>
    </>
  );
}
const PIPS = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
export function Dice() {
  const S = getS(), g = diceGame(S), left = 3 - g.played, st = diceStake(S);
  return (
    <div style={{ marginTop: 8 }}>
      <p>Every roll from 2 to 6 adds to the pot. A 1 loses it all. Stop whenever you dare.</p>
      <div className="center" style={{ fontSize: "3em", lineHeight: 1.1 }}>{PIPS[g.last] || "🎲"}</div>
      {g.on ? <>
        <div className="center gold">Pot: {g.pot}g <span className="dim">(you put in {g.stake}g)</span></div>
        <div className="grid g2" style={{ marginTop: 8 }}><Btn onClick={() => T.dicePlay("roll")}>🎲 Roll again</Btn><Btn cls="good" disabled={g.pot <= 0} onClick={() => T.dicePlay("take")}>Take {g.pot}g</Btn></div>
      </> : <>
        {g.last === 1 && <div className="center bad">A one. The pot goes across the table.</div>}
        <Btn disabled={left <= 0 || S.player.gold < st} onClick={() => T.dicePlay("start")}>{left <= 0 ? "The table is closed until tomorrow" : `Play for ${st}g`}<small>{left > 0 ? `${left} game${left > 1 ? "s" : ""} left today` : ""}</small></Btn>
      </>}
    </div>
  );
}
