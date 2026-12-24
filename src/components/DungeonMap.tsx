"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
// Dungeon map drawn in the DOM: crisp at any size, readable labels, real buttons. Runs left-to-right, or bottom-to-top on tall screens.
import { useSyncExternalStore } from "react";
import { D } from "@/game/data";
import { getS, ui, notify } from "@/game/state";
import { reachable, questRooms, missedRooms } from "@/game/dungeon";
import * as C from "@/game/controller";

const TALL = "(max-aspect-ratio: 1/1)";
const subTall = (cb: () => void) => { const m = window.matchMedia(TALL); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
export const useTall = () => useSyncExternalStore(subTall, () => window.matchMedia(TALL).matches, () => false);

const HELP: Record<string, string> = {
  combat: "A fight. Gold, XP and maybe gear.", elite: "A tougher fight led by an elite. Better XP.", event: "Anything could be in here.", social: "Someone to talk to, help, trick or rob.",
  treasure: "A locked chest.", trap: "Dangerous ground between you and the next room.", puzzle: "Old magic guarding something.", lore: "Learn the dungeon's secrets: they can weaken the boss.",
  rest: "Restore HP and resources before going on.", merchant: "Buy and sell on the road.", smith: "Repair and upgrade gear.", prisoner: "Someone needs rescuing.", secret: "A hidden vault.",
  boss: "The master of this place. No escape once it starts.", entrance: "The way in.",
};

export function DungeonMap() {
  const S = getS();
  const tall = useTall();
  const d = S.dungeons[S.loc.dungeon ?? ""];
  if (!d) return <div className="overlay"><button className="btn" onClick={C.goTown}>Return to town</button></div>;
  const reach = reachable(d);
  const sel = reach[Math.min(ui.mapSel, reach.length - 1)];
  const pos = (n: any) => tall ? { x: 8 + n.y * 84, y: 92 - n.x * 84 } : { x: 6 + n.x * 88, y: 6 + n.y * 84 };
  const byId = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  const wantedRooms = questRooms(S, d), missed = missedRooms(S, d);
  const om = D.adv.omens[d.omen ?? ""];
  const known = d.knowledge.filter((k) => k.found);
  const allies = S.party.filter((p) => p.status === "active").length;
  const risky = sel && (sel.type === "boss" || sel.type === "elite") && (S.player.level <= d.level && allies === 0 || S.player.hp < 0.6 * Math.max(1, C.heroMaxHp()));
  return (
    <div className="map">
      <div className="map-head"><b className="gold">{d.name}</b> <span className="dim">Lv {d.level} · {D.factionMap[d.faction]?.name}</span>{om && <div className="omen">{om.icon} <b>{om.name}.</b> {om.desc}</div>}</div>
      <div className="map-field">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {d.nodes.filter((n) => !n.hidden).flatMap((n) => n.next.map((id) => byId[id]).filter((m) => m && !m.hidden).map((m) => {
            const a = pos(n), b = pos(m); const lit = n.id === d.pos && reach.includes(m); const past = n.done && m.done;
            return <line key={n.id + m.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={lit ? "#ffd166" : past ? "#b08d3c" : "#8a7ab8"} strokeWidth={lit ? 4 : 2} strokeDasharray={lit || past ? undefined : "5 5"} opacity={lit ? 1 : 0.6} vectorEffect="non-scaling-stroke" />;
          }))}
        </svg>
        {d.nodes.filter((n) => !n.hidden).map((n) => {
          const p = pos(n); const rt = D.roomTypes[n.type]; const i = reach.indexOf(n); const go = i >= 0; const here = n.id === d.pos;
          return (
            <button key={n.id} className="node" data-go={go ? 1 : 0} data-done={n.done ? 1 : 0} data-here={here ? 1 : 0} data-sel={go && sel === n ? 1 : 0} disabled={!go || ui.busy}
              style={{ left: `${p.x}%`, top: `${p.y}%`, ["--nc" as any]: rt.color }} aria-label={`${rt.label}${n.done ? ", explored" : go ? ", can enter" : ""}`}
              onPointerEnter={(e) => { if (go && e.pointerType === "mouse" && ui.mapSel !== i) { ui.mapSel = i; notify(); } }}
              onClick={() => { if (sel === n) void C.chooseNode(n.id); else { ui.mapSel = i; notify(); } }}>
              <i>{here ? D.classMap[S.player.classId].icon : n.done ? "✔" : rt.icon}</i><span>{here ? "You" : rt.label}</span>{!n.done && wantedRooms.includes(n.type) && <em className="qmark" title="A quest needs this room">!</em>}
            </button>
          );
        })}
      </div>
      <div className="map-foot">
        {known.length > 0 && <div className="good map-know">{known.map((k) => <div key={k.text}>💡 {k.text}</div>)}</div>}
        <div className="map-info">
          {sel ? <><b className="gold">{D.roomTypes[sel.type].icon} {D.roomTypes[sel.type].label}</b> <span>{HELP[sel.type]}</span>{risky && <div className="bad">⚠ You look unready for this. {allies === 0 ? "A companion would help." : "Rest first."}</div>}</> : <span>Nothing ahead. Retreat to town to regroup.</span>}
        </div>
        <div className="map-btns">
          {sel && <button className="btn" disabled={ui.busy} onClick={() => C.chooseNode(sel.id)}><span className="kbd">↵</span>Enter</button>}
          {missed.length > 0 && <button className="btn good" disabled={ui.busy} onClick={C.doubleBack}>↩ Go back for the {D.roomTypes[missed[0].type].label}</button>}
          <button className="btn quiet" disabled={ui.busy} onClick={C.retreat}><span className="kbd">R</span>Retreat</button>
        </div>
      </div>
    </div>
  );
}
