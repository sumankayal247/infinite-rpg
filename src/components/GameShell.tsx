"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useSyncExternalStore, useState } from "react";
import { D } from "@/game/data";
import { getRev, subscribe, ui, hasS, getS, notify, stage } from "@/game/state";
import * as C from "@/game/controller";
import { eventOption, eventContinue } from "@/game/rooms";
import { unit, intentText, knowsWeakness, extraAttack } from "@/game/combat";
import { calendar } from "@/game/calendar";
import { deriveStats, xpToNext } from "@/game/engine";
import { Overlays, Typed, FreeformBox } from "./Overlays";
import { reachable } from "@/game/dungeon";
import { bossTip } from "@/game/bosses";
import { Bar, SidePanel } from "./Panels";
import { combatActions } from "./actions";
import { wantedIn } from "@/game/crime";

export default function GameShell() {
  useSyncExternalStore(subscribe, getRev, getRev);
  const ref = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let game: any = null;
    let dead = false;
    (async () => {
      const { createGame } = await import("@/game/scenes");
      if (dead || !ref.current) return;
      game = createGame(ref.current);
      await C.boot();
      for (let i = 0; i < 8 && !dead; i++) { await new Promise((r) => setTimeout(r, 1500)); await C.refreshAI(); }
    })();
    const first = () => C.userGesture();
    window.addEventListener("pointerdown", first, { once: true });
    window.addEventListener("keydown", first, { once: true });
    return () => { dead = true; window.removeEventListener("pointerdown", first); window.removeEventListener("keydown", first); try { game?.destroy(true); } catch { /* ignore */ } };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
      if (e.key === "Escape") {
        e.preventDefault();
        if (typing) { el.blur(); return; }
        if (ui.dice) { C.diceContinue(); return; }
        if (ui.modal === "levelup") { C.closeLevelUp(); return; }
        const closable = ["settings", "legacy", "tavern", "worldmap", "newgame", "home"];
        if (ui.modal && closable.includes(ui.modal)) { ui.modal = ui.paused ? "pause" : null; if (!ui.paused) { /* resume */ } notify(); if (ui.modal === null) stage.refresh(); return; }
        if (ui.modal === "shop" || ui.modal === "smith") { import("@/game/town").then((t) => t.closeShop()); return; }
        C.pauseToggle(); return;
      }
      if (typing) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (ui.dice) { if (k === "Enter" || k === " ") { e.preventDefault(); C.diceContinue(); } return; }
      if (ui.screen === "gameover") { if (k === "r" || k === "Enter") { e.preventDefault(); if (ui.gameOver?.heir) C.continueAsHeir(); else C.restartRun(); } return; }
      if (ui.screen === "menu" || ui.screen === "select" || ui.screen === "loading") { if (k === "Enter" && ui.screen === "menu") { e.preventDefault(); } return; }
      if (ui.modal === "victory") { if (k === "Enter" || k === " ") { e.preventDefault(); C.victoryContinue(); } return; }
      if (ui.modal === "event" && ui.event) {
        if (ui.event.stage === "result") { if (k === "Enter" || k === " ") { e.preventDefault(); eventContinue(); } return; }
        const n = parseInt(k, 10);
        if (n >= 1 && ui.event.options[n - 1] && !ui.event.options[n - 1].disabled) { e.preventDefault(); eventOption(ui.event.options[n - 1].id); }
        return;
      }
      if (ui.modal) return;
      if (ui.screen === "dungeon") {
        const S = getS(); const d = S.dungeons[S.loc.dungeon ?? ""];
        const r = d ? reachable(d) : [];
        const move = (n: number) => { if (r.length) { ui.mapSel = (ui.mapSel + n + r.length) % r.length; notify(); } };
        if (["ArrowUp", "ArrowLeft", "w", "a"].includes(k)) { e.preventDefault(); move(-1); }
        else if (["ArrowDown", "ArrowRight", "s", "d"].includes(k)) { e.preventDefault(); move(1); }
        else if (k === "Enter" || k === " ") { e.preventDefault(); const n = r[Math.min(ui.mapSel, r.length - 1)]; if (n) void C.chooseNode(n.id); }
        else if (k === "r") C.retreat();
        else if (k === "l") C.openBuild();
        return;
      }
      if (ui.screen === "town" && !ui.busy) {
        const has = getS().world[getS().loc.region].settlement.services;
        import("@/game/town").then((t) => {
          if (k === "b" && has.includes("shop")) t.openShop("shop");
          else if (k === "k" && has.includes("smith")) t.openShop("smith");
          else if (k === "t" && has.includes("tavern")) t.openTavern();
          else if (k === "i" && has.includes("inn")) t.inn();
          else if (k === "h") { ui.modal = "home"; notify(); }
          else if (k === "e") void import("@/game/story").then((s) => s.explore());
          else if (k === "m") { ui.modal = "worldmap"; notify(); }
          else if (k === "l") C.openBuild();
        });
        return;
      }
      if (ui.screen === "combat" && ui.combat) {
        if (ui.busy) return;
        if (k === "ArrowLeft") { e.preventDefault(); C.act({ type: "move", dx: -1 }); return; }
        if (k === "ArrowRight") { e.preventDefault(); C.act({ type: "move", dx: 1 }); return; }
        if (k === "Tab" || k === "ArrowDown") { e.preventDefault(); C.cycleTarget(e.shiftKey ? -1 : 1); return; }
        if (k === "ArrowUp") { e.preventDefault(); C.cycleTarget(-1); return; }
        if (k === " " || k === "Enter") { e.preventDefault(); C.endTurn(); return; }
        if (ui.combat.menu === "item") {
          const n = parseInt(k, 10);
          const pots = getS().player.inventory.filter((i) => D.items[i.id]?.type === "potion");
          if (n >= 1 && pots[n - 1]) { e.preventDefault(); C.act({ type: "item", uid: pots[n - 1].uid }); }
          return;
        }
        const a = combatActions().find((x) => x.key === k);
        if (a && a.enabled) { e.preventDefault(); a.run(); notify(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [box, setBox] = useState({ w: "100%", h: "100%" });
  const [isMobile, setIsMobile] = useState(() => (typeof window !== "undefined" ? window.innerWidth <= 980 : false));
  useEffect(() => {
    const update = () => {
      const mobile = window.innerWidth <= 980;
      setIsMobile(mobile);
      if (!mobile && ui.drawer) { ui.drawer = false; notify(); }
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => { window.removeEventListener("resize", update); window.removeEventListener("orientationchange", update); };
  }, []);
  // The canvas is always 16:9. In battle it fits inside the stage; everywhere else it is scenery and covers it.
  const fit = ui.screen === "combat";
  useEffect(() => {
    const p = ref.current?.parentElement;
    if (!p) return;
    const size = () => {
      const r = p.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const s = fit ? Math.min(r.width / 16, (r.height / 9) * 1.35) : Math.max(r.width / 16, r.height / 9);
      setBox({ w: Math.round(s * 16) + "px", h: Math.round(s * 9) + "px" });
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(p);
    return () => ro.disconnect();
  }, [fit]);

  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight; });
  useEffect(() => { document.documentElement.style.setProperty("--ts", String(ui.settings.textScale)); }, [ui.settings.textScale]);

  const game = hasS() && !["menu", "select", "loading", "gameover"].includes(ui.screen);
  const S: any = game ? getS() : null;
  const [tallLog, setTallLog] = useState(false);
  const lastId = ui.log.length ? ui.log[ui.log.length - 1].id : 0;
  return (
    <div className={`shell ${ui.settings.crt ? "crt" : ""}`} data-border={ui.settings.border} data-screen={ui.screen}>
      {game ? <Hud S={S} isMobile={isMobile} /> : <div style={{ height: 4, background: "var(--bd)" }} />}
      <div className="main" style={game ? undefined : { gridTemplateColumns: "minmax(0,1fr)" }}>
        <div className="stage">
          <div className="cwrap">
            <div className="cv fff" ref={ref} style={{ width: box.w, height: box.h }} />
            <div className="ui-box">
                {ui.screen === "loading" && <div className="overlay"><div className="gold">{ui.loadingMsg}</div></div>}
                <Overlays />
            </div>
          </div>
          {ui.screen === "combat" && ui.combat && <ActionBar />}
        </div>
        {game && ui.drawer && isMobile && <div className="drawer-scrim" onClick={() => { ui.drawer = false; notify(); }} />}
        {game && <aside className={`side ${ui.drawer ? "open" : ""} ${isMobile ? "mobile" : ""}`}><div className="hamb"><button className="btn sm quiet" onClick={() => { ui.drawer = false; notify(); }}>✕ Close</button></div><SidePanel /></aside>}
      </div>
      {game && <div className={`logwrap ${tallLog ? "tall" : ""}`}>
        <div className="log" ref={logRef} aria-live="polite">
          {ui.log.map((l) => <p key={l.id} className={l.cls}>{l.gm ? <Typed text={l.text} on={ui.settings.typing && l.id === lastId} /> : ui.settings.math ? l.text : plain(l.text)}</p>)}
        </div>
        <div className="logbtns">
          <button className="tab" data-on={ui.settings.math ? 1 : 0} title="Show every die and modifier" onClick={() => C.updateSettings({ math: !ui.settings.math })}>🎲 math</button>
          <button className="tab" aria-expanded={tallLog} onClick={() => setTallLog(!tallLog)}>{tallLog ? "▼ less" : "▲ more"}</button>
        </div>
      </div>}
    </div>
  );
}
/** Story-first log line: "d20[12] +4 = 16 vs AC 13 → HIT | 1d8[5]+3" becomes "HIT". Full maths is one tap away. */
const plain = (t: string) => t.replace(/d20\s?\[[^\]]*\](?:→\d+)?(?: \((?:ADV|DIS)\))?[^→]*?vs (?:AC|DC) \d+(?: \[[^\]]*\])? → /g, "").replace(/ \| .*$/, "");

function Hud({ S, isMobile }: { S: any; isMobile: boolean }) {
  const p = ui.frozen ? { ...S.player, ...ui.frozen } : S.player; const d = deriveStats(S.player); const cal = calendar(ui.frozen?.hours ?? S.hours);
  const cls = D.classMap[p.classId];
  const comb = ui.combat ? unit(ui.combat.cs, "hero") : null;
  const hp = comb ? ui.shownHp?.hero ?? comb.hp : p.hp; const res = comb ? comb.res : p.res;
  return (
    <div className="hud">
      <span className="name">{cls.icon} {p.name} <span className="dim">Lv{p.level}</span></span>
      <Bar v={hp} max={d.maxHp} cls="hp" label={`HP ${hp}/${d.maxHp}`} />
      <Bar v={res} max={d.maxRes} cls="mp" label={`${cls.resource.type} ${Math.floor(res)}/${d.maxRes}`} />
      <Bar v={p.xp} max={xpToNext(p.level)} cls="xp" label={`XP`} />
      <span className="gold">🪙{p.gold}</span>
      <span className="dim where">{cal.label} · {D.regionMap[S.loc.region].name}{wantedIn(S, S.loc.region) ? ` · ⚠${wantedIn(S, S.loc.region)}` : ""}</span>
      {(p.points > 0 || p.featPicks > 0 || p.masteryPicks > 0) && C.canBuild() ? <button className="btn sm good" onClick={C.openBuild}>★ Level up!</button> : null}
            <div className="hud-actions">
        {isMobile && (
          <button className="btn sm quiet menu-btn" aria-label="Open menu" onClick={() => { ui.drawer = !ui.drawer; notify(); }}>🎒 <span>Hero</span></button>
        )}
        <button className="btn sm quiet" aria-label="Pause" onClick={C.pauseToggle}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 1h3v12H2zM9 1h3v12H9z" fill="currentColor" /></svg></button>
      </div>
    </div>
  );
}

function ActionBar() {
  const c = ui.combat!;
  const cs = c.cs;
  const S: any = getS();
  const hero = unit(cs, "hero");
  const acts = combatActions();
  const main = acts.filter((a) => a.group === "main");
  const more = acts.filter((a) => a.group === "more");
  const myTurn = cs.cur === "hero" && !ui.busy;
  const pots = S.player.inventory.filter((i: any) => D.items[i.id]?.type === "potion");
  const tip = combatTip(S, cs, hero, myTurn, pots);
  return (
    <div className="actionbar">
      <div className="abstat">
        <b className={myTurn ? "good" : "dim"}>{myTurn ? "YOUR TURN" : cs.over ? "…" : "Enemy turn"}</b>
        <span className="dim">Round {cs.round}</span>
        {cs.omen && <span className="gold" title={D.adv.omens[cs.omen]?.desc}>{D.adv.omens[cs.omen]?.icon} {D.adv.omens[cs.omen]?.name}</span>}
        <span data-off={hero.actions > 0 ? 0 : 1} title="Attack, cast, defend, dash… once per turn">● Action</span>
        <span data-off={hero.bonus ? 0 : 1} title="Potions and ◆ abilities">◆ Bonus</span>
        <span data-off={hero.reaction ? 0 : 1} title="Used automatically for opportunity attacks and parries">↺ Reaction</span>
        <span data-off={hero.moveLeft ? 0 : 1} title="Squares you can still move">👣 {hero.moveLeft}</span>
        {hero.downed && <span className="bad">DOWNED: saves {hero.ds.s}✔ {hero.ds.f}✘</span>}
        <button className="tab" title="Animation speed" onClick={() => C.updateSettings({ speed: (ui.settings.speed % 3) + 1 })}>{["1×", "2×", "⏩"][ui.settings.speed - 1]}</button>
      </div>
      <div className="foes">
        {cs.units.filter((u) => u.team === "enemy" && (ui.shownHp ? (ui.shownHp[u.id] ?? 0) > 0 : !u.dead)).map((u) => { const hp = ui.shownHp?.[u.id] ?? u.hp; return (
          <button key={u.id} className="foe" data-on={u.id === c.target ? 1 : 0} aria-label={`Target ${u.name}`} onClick={() => C.setTarget(u.id)} style={{ ["--hp" as any]: `${(hp / u.maxHp) * 100}%` }}>
            <b>{u.name}</b><span title={u.mod ? D.adv.eliteMods[u.mod].desc : undefined}>{u.barrier ? `🛡${u.barrier} ` : ""}{hp}/{u.maxHp} · AC {u.ac} · {Math.abs(u.x - hero.x)}⇿ <em>{myTurn ? intentText(u) : ""}</em></span>
            {u.id === c.target && u.mod && <span className="gold">{D.adv.eliteMods[u.mod].icon} {D.adv.eliteMods[u.mod].desc}</span>}
            {u.id === c.target && <span className="dim">{knowsWeakness(S, u, cs) ? `weak: ${u.vuln.join(", ") || "none"}${u.resist.length ? ` · resists: ${u.resist.join(", ")}` : ""}` : "weakness unknown (Search)"}</span>}
          </button>); })}
      </div>
      {tip && <div className="good tip">💡 {tip}</div>}
      {c.menu === "item" && <div className="abrow">{pots.map((i: any, n: number) => <button key={i.uid} className="btn sm good" title={D.items[i.id].desc} onClick={() => C.act({ type: "item", uid: i.uid })}><span className="kbd">{n + 1}</span>{D.items[i.id].name} ×{i.qty}</button>)}</div>}
      {c.menu === "free" && <FreeformBox onSubmit={(t) => { c.menu = null; C.improviseInCombat(t); }} />}
      {c.menu === "more" && <div className="abrow abmore">{more.map((a) => <button key={a.key} className="btn sm quiet" disabled={!a.enabled} onClick={() => { a.run(); c.menu = c.menu === "more" ? null : c.menu; notify(); }}><span className="kbd">{a.key.toUpperCase()}</span>{a.icon} {a.label}<small>{a.sub}</small></button>)}</div>}
      <div className="abrow abmain">
        {main.map((a, i) => <button key={a.key + a.label} className={`btn ${i === 0 ? "" : "quiet"}`} disabled={!a.enabled} title={a.why} onClick={() => { a.run(); notify(); }}><span className="kbd">{a.key}</span>{a.icon} {a.label}{a.sub && <small>{i === 0 && extraAttack(hero) ? `${a.sub} ×2` : a.sub}</small>}</button>)}
      </div>
      <div className="abrow abend">
        <button className="btn quiet" disabled={!myTurn} aria-label="Move left" onClick={() => C.act({ type: "move", dx: -1 })}>◀</button>
        <button className="btn quiet" disabled={!myTurn} aria-label="Move right" onClick={() => C.act({ type: "move", dx: 1 })}>▶</button>
        <button className="btn quiet" aria-expanded={c.menu === "more"} onClick={() => { c.menu = c.menu === "more" ? null : "more"; notify(); }}>More</button>
        <button className="btn good" disabled={!myTurn} onClick={C.endTurn}><span className="kbd">␣</span>End turn</button>
      </div>
      <div className="dim keys">←/→ move · Tab switch target · Space end turn · Esc pause</div>
    </div>
  );
}
/** One short, contextual lesson at a time; silent once the player has a few fights behind them (except for low health). */
function combatTip(S: any, cs: any, hero: any, myTurn: boolean, pots: any[]): string {
  if (!myTurn) return "";
  if (cs.arena.marks?.some((m: any) => hero.x >= m.from && hero.x <= m.to)) return bossTip(cs, hero);
  if (hero.hp < hero.maxHp * 0.4 && hero.bonus && pots.some((i) => D.items[i.id].effect?.heal)) return "You're badly hurt. A potion only costs your bonus action, so you can drink and still attack.";
  const boss = bossTip(cs, hero);
  if (boss) return boss;
  if (S.stats.combats >= 3) return "";
  if (S.stats.combats === 0) return hero.actions > 0 ? "Each turn you get one action, one bonus action (◆) and some movement. Attack walks you into reach by itself." : "Action spent. Use a bonus action if you have one, then end your turn.";
  if (S.stats.combats === 1) return hero.resType === "rage" ? "You gain Rage by hitting and being hit. Spend it on Power Strike." : "The red text on each foe shows what it plans to do next. Defend against the big hits.";
  return cs.arena.hazards.length ? "Shove (under More) throws foes 2 squares. Aim for the hazard." : "Search (under More) reveals a foe's weakness.";
}
