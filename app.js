// KI-Lage dashboard. All data lives in Supabase schema "news"; RLS allows only the owner.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  db: { schema: "news" },
  auth: { persistSession: true, autoRefreshToken: true },
});

const ABSCHNITTE = [
  ["fuer_dich", "Für dich"],
  ["bildung", "KI und Bildung"],
  ["risiken", "Risiken und Weitblick"],
  ["eigene", "Deine Themen"],
  ["kollegium", "Fürs Kollegium"],
  ["lagebild", "Lagebild"],
];
const $ = (id) => document.getElementById(id);
const state = { daten: [], index: 0, bewertungen: new Map(), probiert: new Set() };

// ---------- helpers ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}
const sichereUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : null);
const datumLang = (d) =>
  new Date(d + "T12:00:00").toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const datumKurz = (d) =>
  new Date(d + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric", year: "2-digit" });
function fehler(e) { console.error(e); alert("Fehler: " + (e.message || e)); }

// ---------- auth ----------
async function start() {
  const { data } = await sb.auth.getSession();
  if (data.session) zeigeApp(); else zeigeLogin();
}
function zeigeLogin() { $("anmeldung").hidden = false; $("app").hidden = true; }
async function zeigeApp() {
  $("anmeldung").hidden = true; $("app").hidden = false;
  await ladeAusgabenListe();
  await ladeAusprobieren();
  zeigeTag(0);
}
$("login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $("login-mail").value.trim(), password: $("login-pw").value });
  if (error) { $("login-fehler").textContent = "Anmeldung fehlgeschlagen."; $("login-fehler").hidden = false; return; }
  zeigeApp();
});
$("abmelden").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
$("pw-aendern").addEventListener("click", async () => {
  const pw = prompt("Neues Passwort (mindestens 10 Zeichen):");
  if (!pw) return;
  if (pw.length < 10) return alert("Zu kurz.");
  const { error } = await sb.auth.updateUser({ password: pw });
  alert(error ? "Fehler: " + error.message : "Passwort geändert.");
});

// ---------- tabs ----------
document.querySelectorAll(".reiter button").forEach((b) =>
  b.addEventListener("click", () => zeigeAnsicht(b.dataset.ansicht)));
function zeigeAnsicht(name) {
  document.querySelectorAll(".reiter button").forEach((b) => b.classList.toggle("aktiv", b.dataset.ansicht === name));
  for (const n of ["heute", "ausprobieren", "themen", "archiv"]) $("ansicht-" + n).hidden = n !== name;
  if (name === "themen") ladeThemen();
  if (name === "ausprobieren") ladeAusprobieren();
  window.scrollTo(0, 0);
}

// ---------- editions ----------
async function ladeAusgabenListe() {
  const { data, error } = await sb.from("ausgaben").select("datum,kopfzeile").order("datum", { ascending: false }).limit(400);
  if (error) return fehler(error);
  state.daten = data;
  const ul = $("ausgaben-liste"); ul.replaceChildren();
  data.forEach((a, i) => ul.append(el("li", {}, el("a", { onclick: () => { zeigeAnsicht("heute"); zeigeTag(i); } }, datumKurz(a.datum)))));
}

$("tag-zurueck").addEventListener("click", () => zeigeTag(state.index + 1));
$("tag-vor").addEventListener("click", () => zeigeTag(state.index - 1));

async function zeigeTag(i) {
  if (!state.daten.length) {
    $("datum").textContent = "Noch keine Ausgabe";
    $("kopfzeile").textContent = "Die erste Ausgabe erscheint nach dem nächsten nächtlichen Lauf.";
    $("tag-zurueck").hidden = $("tag-vor").hidden = true;
    return;
  }
  i = Math.max(0, Math.min(state.daten.length - 1, i));
  state.index = i;
  const a = state.daten[i];
  $("datum").textContent = datumLang(a.datum);
  $("kopfzeile").textContent = a.kopfzeile || "";
  $("tag-zurueck").hidden = i >= state.daten.length - 1;
  $("tag-vor").hidden = i === 0;

  const { data: eintraege, error } = await sb.from("eintraege").select("*").eq("datum", a.datum).order("rang");
  if (error) return fehler(error);
  const ids = eintraege.map((e) => e.id);
  state.bewertungen.clear(); state.probiert.clear();
  if (ids.length) {
    const [b, p] = await Promise.all([
      sb.from("bewertungen").select("eintrag_id,urteil,grund").in("eintrag_id", ids),
      sb.from("ausprobieren").select("eintrag_id").in("eintrag_id", ids),
    ]);
    (b.data || []).forEach((x) => state.bewertungen.set(x.eintrag_id, x));
    (p.data || []).forEach((x) => state.probiert.add(x.eintrag_id));
  }
  await zeigeHinweise(i === 0);
  zeigeAbschnitte(eintraege);
}

function zeigeAbschnitte(eintraege) {
  const box = $("abschnitte"); box.replaceChildren();
  for (const [key, titel] of ABSCHNITTE) {
    const alle = eintraege.filter((e) => e.abschnitt === key);
    const oben = alle.filter((e) => !e.unter_schwelle);
    const unten = alle.filter((e) => e.unter_schwelle);
    const sec = el("section", { class: "abschnitt" + (key === "lagebild" ? " lagebild" : "") }, el("h3", {}, titel));
    if (!oben.length) sec.append(el("p", { class: "leer" }, "Heute nichts Neues."));
    oben.forEach((e) => sec.append(eintragNode(e)));
    if (unten.length) {
      const wrap = el("div", { hidden: true });
      unten.forEach((e) => wrap.append(eintragNode(e, true)));
      const knopf = el("button", { class: "leise mehr-zeigen", onclick: () => {
        wrap.hidden = !wrap.hidden;
        knopf.textContent = wrap.hidden ? `Mehr anzeigen (${unten.length})` : "Weniger anzeigen";
      } }, `Mehr anzeigen (${unten.length})`);
      sec.append(knopf, wrap);
    }
    box.append(sec);
  }
}

function eintragNode(e, unter = false) {
  const url = sichereUrl(e.url);
  const meta = [e.quelle, e.thema, e.sprache === "en" ? "englisch" : null].filter(Boolean).join(" · ");
  const n = el("article", { class: "eintrag" + (unter ? " unter" : "") },
    el("h4", {}, url ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, e.titel) : e.titel),
    meta ? el("p", { class: "meta" }, meta) : null);
  if (e.abschnitt === "lagebild") {
    if (e.was_neu) n.append(el("p", { class: "feld" }, e.was_neu));
  } else {
    if (e.was_neu) n.append(el("p", { class: "feld" }, el("b", {}, "Neu:"), e.was_neu));
    if (e.warum_fuer_dich) n.append(el("p", { class: "feld" }, el("b", {}, "Für dich:"), el("span", { class: "warum" }, e.warum_fuer_dich)));
    if (e.kollegium_satz) n.append(el("p", { class: "feld" }, el("b", {}, "Fürs Kollegium:"), e.kollegium_satz));
    if (e.was_tun) n.append(el("p", { class: "feld" }, el("b", {}, "Tun:"), e.was_tun));
  }
  n.append(aktionen(e));
  return n;
}

function aktionen(e) {
  const box = el("div", { class: "aktionen" });
  const b = state.bewertungen.get(e.id);
  const mehr = el("button", { class: b?.urteil === "mehr" ? "gewaehlt-mehr" : null, onclick: () => bewerte("mehr") }, "Mehr davon");
  const weniger = el("button", { class: b?.urteil === "weniger" ? "gewaehlt-weniger" : null, onclick: () => bewerte("weniger") }, "Weniger davon");
  box.append(mehr, weniger);
  {
    const probe = el("button", { class: state.probiert.has(e.id) ? "gewaehlt-probe" : null, onclick: ausprobieren },
      state.probiert.has(e.id) ? "Auf der Liste" : "Ausprobieren");
    box.append(probe);
    async function ausprobieren() {
      if (state.probiert.has(e.id)) return;
      const { error } = await sb.from("ausprobieren").insert({ eintrag_id: e.id, titel: e.titel, url: e.url });
      if (error) return fehler(error);
      state.probiert.add(e.id); probe.textContent = "Auf der Liste"; probe.className = "gewaehlt-probe";
      zaehleAusprobieren();
    }
  }
  if (b?.grund) box.append(el("span", { class: "meta" }, "Grund: " + b.grund));

  async function bewerte(urteil) {
    const alt = state.bewertungen.get(e.id);
    if (alt?.urteil === urteil) { // click again: remove rating
      const { error } = await sb.from("bewertungen").delete().eq("eintrag_id", e.id);
      if (error) return fehler(error);
      state.bewertungen.delete(e.id);
    } else {
      const { error } = await sb.from("bewertungen").upsert({ eintrag_id: e.id, urteil, grund: null }, { onConflict: "eintrag_id" });
      if (error) return fehler(error);
      state.bewertungen.set(e.id, { eintrag_id: e.id, urteil });
    }
    const neu = aktionen(e); box.replaceWith(neu);
    if (state.bewertungen.has(e.id)) neu.append(grundFeld(e, neu));
  }
  return box;
}

function grundFeld(e, box) {
  const inp = el("input", { placeholder: "Grund (optional), z. B. kenne ich schon", maxlength: 300 });
  const f = el("form", { class: "grund", onsubmit: async (ev) => {
    ev.preventDefault();
    const grund = inp.value.trim(); if (!grund) { f.remove(); return; }
    const { error } = await sb.from("bewertungen").update({ grund }).eq("eintrag_id", e.id);
    if (error) return fehler(error);
    state.bewertungen.get(e.id).grund = grund;
    box.replaceWith(aktionen(e));
  } }, inp, el("button", { type: "submit" }, "Speichern"));
  setTimeout(() => inp.focus(), 0);
  return f;
}

// ---------- proposals and project status (only on the newest edition) ----------
async function zeigeHinweise(neueste) {
  const box = $("hinweise"); box.replaceChildren();
  if (!neueste) return;
  const [v, p] = await Promise.all([
    sb.from("vorschlaege").select("*").eq("status", "offen").order("erstellt"),
    sb.from("projektstand").select("*").order("erstellt", { ascending: false }).limit(1),
  ]);
  for (const x of v.data || []) {
    const h = el("div", { class: "hinweis" }, el("h3", {}, "Vorschlag"), el("p", {}, x.text));
    const knoepfe = el("div", { class: "knoepfe" },
      el("button", { onclick: () => entscheide(x.id, "uebernommen", h) }, "Übernehmen"),
      el("button", { class: "leise", onclick: () => entscheide(x.id, "verworfen", h) }, "Verwerfen"));
    h.append(knoepfe); box.append(h);
  }
  const ps = (p.data || [])[0];
  if (ps && Date.now() - new Date(ps.erstellt).getTime() < 7 * 864e5) {
    const ta = el("textarea", { rows: 3, placeholder: "Was stimmt nicht? Wird beim nächsten Lauf berücksichtigt." }, ps.korrektur || "");
    const details = el("details", {}, el("summary", {}, "Ganzen Projektstand ansehen und korrigieren"),
      el("p", { class: "projektstand-text" }, ps.text),
      el("form", { class: "korrektur", onsubmit: async (ev) => {
        ev.preventDefault();
        const { error } = await sb.from("projektstand").update({ korrektur: ta.value.trim() || null }).eq("id", ps.id);
        if (error) return fehler(error);
        ev.target.querySelector("button").textContent = "Gespeichert";
      } }, ta, el("button", { type: "submit" }, "Korrektur speichern")));
    box.append(el("div", { class: "hinweis" }, el("h3", {}, "Projektstand aktualisiert"),
      el("p", {}, ps.aenderung || ""), details));
  }
}
async function entscheide(id, status, node) {
  const { error } = await sb.from("vorschlaege").update({ status, entschieden: new Date().toISOString() }).eq("id", id);
  if (error) return fehler(error);
  node.replaceChildren(el("p", { class: "meta" }, status === "uebernommen" ? "Übernommen, wirkt ab dem nächsten Lauf." : "Verworfen."));
}

// ---------- try-out list ----------
async function ladeAusprobieren() {
  const { data, error } = await sb.from("ausprobieren").select("*").order("erstellt", { ascending: false });
  if (error) return fehler(error);
  const offen = $("liste-ausprobieren"), fertig = $("liste-erledigt");
  offen.replaceChildren(); fertig.replaceChildren();
  for (const x of data) {
    const cb = el("input", { type: "checkbox", checked: x.erledigt, "aria-label": "erledigt" });
    cb.addEventListener("change", async () => {
      const { error } = await sb.from("ausprobieren").update({ erledigt: cb.checked, erledigt_am: cb.checked ? new Date().toISOString() : null }).eq("id", x.id);
      if (error) return fehler(error);
      ladeAusprobieren();
    });
    const url = sichereUrl(x.url);
    const li = el("li", {}, cb, el("div", {},
      url ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, x.titel) : x.titel,
      el("p", { class: "meta" }, "vorgemerkt " + new Date(x.erstellt).toLocaleDateString("de-DE"))));
    (x.erledigt ? fertig : offen).append(li);
  }
  if (!offen.children.length) offen.append(el("li", { class: "leise-text" }, "Nichts offen. Mit „Ausprobieren“ an einem Eintrag landet er hier."));
  zaehleAusprobieren(data.filter((x) => !x.erledigt).length);
}
async function zaehleAusprobieren(n) {
  if (n == null) {
    const { count } = await sb.from("ausprobieren").select("id", { count: "exact", head: true }).eq("erledigt", false);
    n = count || 0;
  }
  $("zahl-ausprobieren").textContent = n ? `(${n})` : "";
}

// ---------- themes ----------
async function ladeThemen() {
  const { data, error } = await sb.from("themen").select("*").order("aktiv", { ascending: false }).order("gewicht", { ascending: false });
  if (error) return fehler(error);
  const tb = $("themen-liste"); tb.replaceChildren();
  for (const t of data) {
    const w = Number(t.gewicht);
    const stufe = w >= 0.9 ? "hoch" : w >= 0.5 ? "mittel" : "niedrig";
    tb.append(el("tr", { class: t.aktiv ? null : "pausiert" },
      el("td", {}, el("strong", {}, t.name), t.beschreibung ? el("div", { class: "meta" }, t.beschreibung) : null,
        t.herkunft !== "start" ? el("div", { class: "meta" }, t.herkunft === "eigen" ? "selbst eingetragen" : "aus Vorschlag") : null),
      el("td", {}, el("span", { class: "gewicht", style: `width:${Math.round(w * 30)}px` }), `${stufe} (${w.toFixed(1)})`),
      el("td", {}, el("button", { class: "leise", onclick: async () => {
        const { error } = await sb.from("themen").update({ aktiv: !t.aktiv, geaendert: new Date().toISOString() }).eq("id", t.id);
        if (error) return fehler(error);
        ladeThemen();
      } }, t.aktiv ? "Pausieren" : "Aktivieren"))));
  }
}
$("thema-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const { error } = await sb.from("themen").insert({
    name: $("thema-name").value.trim(), beschreibung: $("thema-text").value.trim() || null,
    abschnitt: "eigene", gewicht: 0.6, herkunft: "eigen",
  });
  if (error) return fehler(error);
  ev.target.reset(); ladeThemen();
});

// ---------- archive search ----------
$("such-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const q = $("such-feld").value.trim().replace(/[%,()]/g, " ");
  const box = $("such-ergebnis"); box.replaceChildren();
  if (!q) return;
  const { data, error } = await sb.from("eintraege").select("*")
    .or(`titel.ilike.%${q}%,was_neu.ilike.%${q}%,warum_fuer_dich.ilike.%${q}%`)
    .order("datum", { ascending: false }).limit(50);
  if (error) return fehler(error);
  if (!data.length) box.append(el("p", { class: "leise-text" }, "Nichts gefunden."));
  data.forEach((e) => {
    const n = eintragNode(e);
    n.querySelector(".meta")?.prepend(datumKurz(e.datum) + " · ");
    box.append(n);
  });
});

start().catch(fehler);
