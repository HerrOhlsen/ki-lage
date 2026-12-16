// KI-Lage dashboard: sidebar, list, reading pane. Data in Supabase schema "news" (owner-only RLS).
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  db: { schema: "news" },
  auth: { persistSession: true, autoRefreshToken: true },
});

const ABSCHNITTE = [
  ["fuer_dich", "Für dich"], ["bildung", "KI und Bildung"], ["risiken", "Risiken und Weitblick"],
  ["eigene", "Deine Themen"], ["kollegium", "Fürs Kollegium"], ["lagebild", "Lagebild"],
];
const NAME = Object.fromEntries(ABSCHNITTE);
const $ = (id) => document.getElementById(id);

const st = {
  ausgaben: [], index: 0, E: [], cache: new Map(), urteil: new Map(), probe: [],
  vorschlaege: [], projektstand: null, themen: [],
  ansicht: "alles", id: null, unterOffen: {}, suche: null, erledigtOffen: false,
};

// ---------- helpers ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}
const sicher = (u) => (/^https?:\/\//i.test(u || "") ? u : null);
const datumLang = (d) => new Date(d + "T12:00:00").toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
const datumKurz = (d) => new Date(d + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" });
const einträge = (n) => `${n} ${n === 1 ? "Eintrag" : "Einträge"}`;
function fehler(e) { console.error(e); alert("Fehler: " + (e?.message || e)); }
const istDetail = () => document.body.classList.contains("detail");

// ---------- auth ----------
async function start() {
  const { data } = await sb.auth.getSession();
  if (data.session) return zeigeApp();
  $("anmeldung").hidden = false;
}
$("login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $("login-mail").value.trim(), password: $("login-pw").value });
  if (error) { $("login-fehler").textContent = "Anmeldung fehlgeschlagen. E-Mail und Passwort prüfen."; $("login-fehler").hidden = false; return; }
  $("anmeldung").hidden = true;
  zeigeApp();
});
$("abmelden").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
$("pw-aendern").addEventListener("click", async () => {
  const pw = prompt("Neues Passwort (mindestens 10 Zeichen):");
  if (!pw) return;
  if (pw.length < 10) return alert("Das Passwort ist zu kurz.");
  const { error } = await sb.auth.updateUser({ password: pw });
  alert(error ? "Fehler: " + error.message : "Passwort geändert.");
});

// ---------- loading ----------
async function zeigeApp() {
  $("app").hidden = false;
  const [a, p, v, ps] = await Promise.all([
    sb.from("ausgaben").select("datum,kopfzeile").order("datum", { ascending: false }).limit(500),
    sb.from("ausprobieren").select("*").order("erstellt", { ascending: false }),
    sb.from("vorschlaege").select("*").eq("status", "offen").order("erstellt"),
    sb.from("projektstand").select("*").order("erstellt", { ascending: false }).limit(1),
  ]);
  if (a.error) return fehler(a.error);
  st.ausgaben = a.data; st.probe = p.data || []; st.vorschlaege = v.data || []; st.projektstand = (ps.data || [])[0] || null;
  await ladeTag(0);
}

async function ladeTag(i) {
  if (!st.ausgaben.length) { st.E = []; return alles(); }
  st.index = Math.max(0, Math.min(st.ausgaben.length - 1, i));
  const datum = st.ausgaben[st.index].datum;
  const { data, error } = await sb.from("eintraege").select("*").eq("datum", datum).order("rang");
  if (error) return fehler(error);
  st.E = data; data.forEach((e) => st.cache.set(e.id, e));
  await ladeUrteile(data.map((e) => e.id));
  st.id = null;
  alles();
}
async function ladeUrteile(ids) {
  if (!ids.length) return;
  const { data } = await sb.from("bewertungen").select("eintrag_id,urteil,grund").in("eintrag_id", ids);
  (data || []).forEach((b) => st.urteil.set(b.eintrag_id, b));
}
async function holeEintrag(id) {
  if (st.cache.has(id)) return st.cache.get(id);
  const { data } = await sb.from("eintraege").select("*").eq("id", id).maybeSingle();
  if (data) { st.cache.set(id, data); await ladeUrteile([id]); }
  return data;
}

// ---------- derived lists ----------
const von = (k) => st.E.filter((e) => e.abschnitt === k);
const oben = () => st.E.filter((e) => !e.unter_schwelle);
function allesReihe() {
  // all sections, without the duplicates that "Fürs Kollegium" repeats from other sections
  const gesehen = new Set();
  const out = [];
  for (const [k, t] of ABSCHNITTE) {
    const items = von(k).filter((e) => !e.unter_schwelle && !gesehen.has(e.url || e.id));
    items.forEach((e) => gesehen.add(e.url || e.id));
    if (items.length) out.push([k, t, items]);
  }
  return out;
}
function aktuelleReihe() {
  if (st.ansicht === "alles") return allesReihe().flatMap(([, , items]) => items);
  if (st.ansicht === "ausprobieren") return st.probe.filter((p) => !p.erledigt).map((p) => st.cache.get(p.eintrag_id)).filter(Boolean);
  if (st.ansicht === "archiv") return (st.suche || []);
  if (NAME[st.ansicht]) return von(st.ansicht).filter((e) => !e.unter_schwelle || st.unterOffen[st.ansicht]);
  return [];
}
const probeVon = (id) => st.probe.find((p) => p.eintrag_id === id);

// ---------- render ----------
function alles() { zeichneKopf(); zeichneRegister(); zeichneListe(); zeichneLesen(); }

function zeichneKopf() {
  const a = st.ausgaben[st.index];
  $("datum").textContent = a ? datumLang(a.datum) : "Noch keine Ausgabe";
  $("kopf").textContent = a?.kopfzeile || "";
  $("tag-zurueck").disabled = !a || st.index >= st.ausgaben.length - 1;
  $("tag-vor").disabled = !a || st.index === 0;
  const o = oben(), g = o.filter((e) => e.gelesen_am).length;
  $("gelesen-text").textContent = o.length ? `${g} von ${o.length} gelesen` : "";
  $("balken").style.width = (o.length ? (100 * g) / o.length : 0) + "%";
}

function zeichneRegister() {
  const r = $("register"); r.replaceChildren();
  const reiter = (key, titel, ungelesen, gesamt, zahlText) => r.append(el("button", {
    class: "reiter" + (gesamt ? "" : " leer"), "aria-current": st.ansicht === key ? "true" : "false",
    onclick: () => wechsle(key),
  }, el("span", {}, titel), el("span", { class: "zahl" },
    zahlText ?? (gesamt ? (ungelesen ? [el("b", {}, ungelesen), ` / ${gesamt}`] : String(gesamt)) : "0"))));
  const alleOben = allesReihe().flatMap(([, , i]) => i);
  reiter("alles", "Alles von heute", alleOben.filter((e) => !e.gelesen_am).length, alleOben.length);
  r.append(el("div", { class: "trenner" }));
  for (const [k, t] of ABSCHNITTE) {
    const o = von(k).filter((e) => !e.unter_schwelle);
    reiter(k, t, o.filter((e) => !e.gelesen_am).length, o.length);
  }
  r.append(el("div", { class: "trenner" }));
  const offen = st.probe.filter((p) => !p.erledigt).length;
  reiter("ausprobieren", "Ausprobieren", 0, offen || 1, offen ? String(offen) : "");
  reiter("themen", "Themen", 0, 1, "");
  reiter("archiv", "Archiv", 0, 1, "");
}

function wechsle(key) {
  st.ansicht = key; st.id = null;
  document.body.classList.remove("detail");
  $("app").classList.toggle("breit", key === "themen");
  if (key === "themen") return ladeThemen();
  if (key === "ausprobieren") return Promise.all(st.probe.map((p) => p.eintrag_id && holeEintrag(p.eintrag_id))).then(alles);
  alles();
}

function zeile(e, extra) {
  const u = st.urteil.get(e.id);
  return el("button", {
    class: "zeile" + (e.gelesen_am ? " gelesen" : ""), "aria-current": st.id === e.id ? "true" : "false",
    onclick: () => oeffne(e.id),
  }, el("span", { class: "punkt" }), el("span", {},
    el("span", { class: "z-titel" }, e.titel),
    el("span", { class: "z-quelle" }, extra ? el("span", {}, extra) : null, el("span", {}, e.quelle || ""),
      u ? el("span", { class: "urteil-" + u.urteil }, u.urteil === "mehr" ? "mehr davon" : "weniger davon") : null,
      probeVon(e.id) && st.ansicht !== "ausprobieren" ? el("span", {}, "vorgemerkt") : null)));
}

function listeKopf(titel, text, ...mehr) {
  return el("div", { class: "liste-kopf" }, el("h2", {}, titel), text ? el("p", {}, text) : null, ...mehr);
}

function zeichneListe() {
  const l = $("liste"); l.replaceChildren();
  const k = st.ansicht;
  if (k === "themen") return;
  if (k === "alles") {
    const gruppen = allesReihe(), n = gruppen.flatMap(([, , i]) => i);
    l.append(listeKopf("Alles von heute", n.length ? `${einträge(n.length)}, ${n.filter((e) => !e.gelesen_am).length} ungelesen` : ""));
    if (!n.length) l.append(el("p", { class: "leer-hinweis" }, st.ausgaben.length ? "Diese Ausgabe ist leer." : "Die erste Ausgabe erscheint nach dem nächsten nächtlichen Lauf um 5 Uhr."));
    for (const [, t, items] of gruppen) { l.append(el("h3", { class: "gruppe" }, t)); items.forEach((e) => l.append(zeile(e))); }
    return;
  }
  if (NAME[k]) {
    const o = von(k).filter((e) => !e.unter_schwelle), u = von(k).filter((e) => e.unter_schwelle);
    l.append(listeKopf(NAME[k], o.length ? `${einträge(o.length)}, ${o.filter((e) => !e.gelesen_am).length} ungelesen` : ""));
    if (!o.length) l.append(el("p", { class: "leer-hinweis" }, "Heute nichts Neues in diesem Abschnitt."));
    o.forEach((e) => l.append(zeile(e)));
    if (u.length) {
      l.append(el("button", { class: "knapp", onclick: () => { st.unterOffen[k] = !st.unterOffen[k]; zeichneListe(); } },
        st.unterOffen[k] ? "Knapp verpasste ausblenden" : `Knapp verpasst: ${u.length} weitere anzeigen`));
      if (st.unterOffen[k]) u.forEach((e) => l.append(zeile(e)));
    }
    return;
  }
  if (k === "ausprobieren") {
    const offen = st.probe.filter((p) => !p.erledigt), fertig = st.probe.filter((p) => p.erledigt);
    l.append(listeKopf("Ausprobieren", offen.length ? `${offen.length} offen` : ""));
    if (!offen.length) l.append(el("p", { class: "leer-hinweis" }, "Nichts offen. Öffne einen Eintrag und wähle „Ausprobieren“."));
    offen.forEach((p) => { const e = st.cache.get(p.eintrag_id); if (e) l.append(zeile(e, datumKurz(e.datum))); });
    if (fertig.length) {
      l.append(el("button", { class: "knapp", onclick: () => { st.erledigtOffen = !st.erledigtOffen; zeichneListe(); } },
        st.erledigtOffen ? "Erledigte ausblenden" : `Erledigt: ${fertig.length} anzeigen`));
      if (st.erledigtOffen) fertig.forEach((p) => { const e = st.cache.get(p.eintrag_id); if (e) l.append(zeile(e, "erledigt")); });
    }
    return;
  }
  if (k === "archiv") {
    const feld = el("input", { type: "search", placeholder: "Titel und Texte durchsuchen", "aria-label": "Suche im Archiv", value: st.sucheText || "" });
    const form = el("form", { onsubmit: async (ev) => {
      ev.preventDefault();
      st.sucheText = feld.value.trim();
      const q = st.sucheText.replace(/[%,()]/g, " ");
      if (!q) { st.suche = null; return zeichneListe(); }
      const { data, error } = await sb.from("eintraege").select("*")
        .or(`titel.ilike.%${q}%,was_neu.ilike.%${q}%,warum_fuer_dich.ilike.%${q}%`).order("datum", { ascending: false }).limit(60);
      if (error) return fehler(error);
      data.forEach((e) => st.cache.set(e.id, e)); await ladeUrteile(data.map((e) => e.id));
      st.suche = data; zeichneListe();
    } }, feld, el("button", { type: "submit", class: "knopf" }, "Suchen"));
    l.append(listeKopf("Archiv", `${st.ausgaben.length} Ausgaben`, form));
    if (st.suche) {
      l.append(el("h3", { class: "gruppe" }, st.suche.length ? `${st.suche.length} Treffer` : "Keine Treffer"));
      st.suche.forEach((e) => l.append(zeile(e, datumKurz(e.datum))));
      l.append(el("h3", { class: "gruppe" }, "Alle Ausgaben"));
    }
    st.ausgaben.forEach((a, i) => l.append(el("button", { class: "datum-zeile", onclick: () => { st.ansicht = "alles"; ladeTag(i); } },
      datumLang(a.datum), el("span", {}, a.kopfzeile || ""))));
  }
}

async function oeffne(id) {
  const e = await holeEintrag(id);
  if (!e) return;
  st.id = id;
  if (!e.gelesen_am) {
    e.gelesen_am = new Date().toISOString();
    sb.from("eintraege").update({ gelesen_am: e.gelesen_am }).eq("id", id).then(({ error }) => error && console.error(error));
  }
  document.body.classList.add("detail");
  alles();
  $("lesen").scrollTo(0, 0);
}

function zeichneLesen() {
  const m = $("lesen"); m.replaceChildren();
  if (st.ansicht === "themen") return zeichneThemen(m);
  if (!st.id) return zeichneUeberblick(m);
  const e = st.cache.get(st.id);
  const u = st.urteil.get(e.id), p = probeVon(e.id), url = sicher(e.url);
  const reihe = aktuelleReihe(), i = reihe.findIndex((x) => x.id === e.id);
  const vor = reihe[i - 1], nach = reihe[i + 1];
  const zurueckName = NAME[st.ansicht] || { alles: "Alles von heute", ausprobieren: "Ausprobieren", archiv: "Archiv" }[st.ansicht];

  const aktionen = el("div", { class: "aktionen" },
    el("button", { class: "knopf" + (u?.urteil === "mehr" ? " an-mehr" : ""), onclick: () => bewerte(e, "mehr") }, "Mehr davon"),
    el("button", { class: "knopf" + (u?.urteil === "weniger" ? " an-weniger" : ""), onclick: () => bewerte(e, "weniger") }, "Weniger davon"),
    el("button", { class: "knopf" + (p ? " an-probe" : ""), onclick: () => merke(e) }, p ? "Vorgemerkt" : "Ausprobieren"),
    p ? el("button", { class: "knopf leise", onclick: () => erledige(p) }, p.erledigt ? "Wieder öffnen" : "Erledigt") : null,
    url ? el("a", { class: "knopf voll", href: url, target: "_blank", rel: "noopener noreferrer" }, "Artikel öffnen") : null,
    u?.grund ? el("p", { class: "grund-text" }, "Grund: " + u.grund) : null);

  const block = (cls, titel, text) => text ? el("div", { class: "block " + cls }, el("h3", {}, titel), el("p", {}, text)) : null;
  m.append(el("button", { class: "zurueck", onclick: () => { document.body.classList.remove("detail"); st.id = null; alles(); } }, "‹ " + zurueckName),
    el("article", { class: "artikel" },
      el("div", { class: "herkunft" }, el("span", { class: "thema" }, e.thema || NAME[e.abschnitt]), el("span", {}, e.quelle || ""),
        e.sprache === "en" ? el("span", {}, "englisch") : null, st.ansicht !== "alles" && !NAME[st.ansicht] ? el("span", {}, datumKurz(e.datum)) : null),
      el("h1", {}, url ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, e.titel) : e.titel),
      block("", "Was ist neu", e.was_neu),
      block("fuer-dich", "Warum für dich", e.warum_fuer_dich),
      block("", "Fürs Kollegium", e.kollegium_satz),
      block("tun", "Was du tun kannst", e.was_tun),
      aktionen,
      el("div", { class: "weiter" },
        vor ? el("button", { onclick: () => oeffne(vor.id) }, "Vorheriger", el("span", {}, vor.titel)) : el("span"),
        nach ? el("button", { class: "rechts", onclick: () => oeffne(nach.id) }, "Nächster", el("span", {}, nach.titel)) : el("span")),
      el("p", { class: "tasten" }, el("kbd", {}, "j"), " ", el("kbd", {}, "k"), " nächster und vorheriger Eintrag, ",
        el("kbd", {}, "m"), " mehr davon, ", el("kbd", {}, "w"), " weniger davon, ", el("kbd", {}, "a"), " ausprobieren, ",
        el("kbd", {}, "o"), " Artikel öffnen")));
}

function zeichneUeberblick(m) {
  const a = st.ausgaben[st.index];
  const box = el("div", { class: "ueberblick artikel" });
  m.append(box);
  if (!a) { box.append(el("h1", {}, "Noch keine Ausgabe"), el("p", { class: "satz" }, "Die erste Ausgabe erscheint nach dem nächsten nächtlichen Lauf um 5 Uhr.")); return; }
  box.append(el("h1", {}, datumLang(a.datum)), el("p", { class: "satz" }, a.kopfzeile || ""));
  const besten = ["fuer_dich", "bildung", "risiken", "eigene"].map((k) => von(k).filter((e) => !e.unter_schwelle)[0]).filter(Boolean);
  if (besten.length) box.append(el("div", { class: "start-liste" }, el("h3", {}, "Die wichtigsten Einträge"),
    besten.map((e) => el("button", { onclick: () => oeffne(e.id) }, el("em", {}, NAME[e.abschnitt]), el("span", {}, e.titel)))));
  if (st.index === 0) {
    for (const v of st.vorschlaege) {
      const h = el("div", { class: "hinweis" }, el("h3", {}, "Vorschlag für dein Profil"), el("p", {}, v.text));
      h.append(el("div", { class: "knoepfe" },
        el("button", { class: "knopf voll", onclick: () => entscheide(v, "uebernommen", h) }, "Übernehmen"),
        el("button", { class: "knopf", onclick: () => entscheide(v, "verworfen", h) }, "Verwerfen")));
      box.append(h);
    }
    const ps = st.projektstand;
    if (ps && Date.now() - new Date(ps.erstellt).getTime() < 7 * 864e5) {
      const ta = el("textarea", { rows: 3, "aria-label": "Korrektur zum Projektstand", placeholder: "Was stimmt nicht? Wird beim nächsten Lauf berücksichtigt." });
      ta.value = ps.korrektur || "";
      const knopf = el("button", { type: "submit", class: "knopf" }, "Korrektur speichern");
      box.append(el("div", { class: "hinweis" }, el("h3", {}, "Projektstand aktualisiert"), el("p", {}, ps.aenderung || ""),
        el("details", {}, el("summary", {}, "Ansehen und korrigieren"), el("p", { class: "projektstand-text" }, ps.text),
          el("form", { onsubmit: async (ev) => {
            ev.preventDefault();
            const { error } = await sb.from("projektstand").update({ korrektur: ta.value.trim() || null }).eq("id", ps.id);
            if (error) return fehler(error);
            ps.korrektur = ta.value.trim(); knopf.textContent = "Korrektur gespeichert";
          } }, ta, knopf))));
    }
  }
  box.append(el("p", { class: "tasten" }, "Mit ", el("kbd", {}, "j"), " startest du beim ersten ungelesenen Eintrag."));
}

// ---------- actions ----------
async function bewerte(e, urteil) {
  const alt = st.urteil.get(e.id);
  if (alt?.urteil === urteil) {
    const { error } = await sb.from("bewertungen").delete().eq("eintrag_id", e.id);
    if (error) return fehler(error);
    st.urteil.delete(e.id); return alles();
  }
  const { error } = await sb.from("bewertungen").upsert({ eintrag_id: e.id, urteil, grund: null }, { onConflict: "eintrag_id" });
  if (error) return fehler(error);
  st.urteil.set(e.id, { eintrag_id: e.id, urteil, grund: null });
  alles();
  const inp = el("input", { "aria-label": "Grund", placeholder: "Grund (optional), z. B. kenne ich schon", maxlength: 300 });
  const form = el("form", { class: "grund-zeile", onsubmit: async (ev) => {
    ev.preventDefault();
    const grund = inp.value.trim();
    if (grund) {
      const { error } = await sb.from("bewertungen").update({ grund }).eq("eintrag_id", e.id);
      if (error) return fehler(error);
      st.urteil.get(e.id).grund = grund;
    }
    zeichneLesen();
  } }, inp, el("button", { type: "submit", class: "knopf" }, "Speichern"));
  document.querySelector(".aktionen")?.append(form);
  inp.focus();
}
async function merke(e) {
  const p = probeVon(e.id);
  if (p) {
    const { error } = await sb.from("ausprobieren").delete().eq("id", p.id);
    if (error) return fehler(error);
    st.probe = st.probe.filter((x) => x.id !== p.id);
  } else {
    const { data, error } = await sb.from("ausprobieren").insert({ eintrag_id: e.id, titel: e.titel, url: e.url }).select().single();
    if (error) return fehler(error);
    st.probe.unshift(data);
  }
  alles();
}
async function erledige(p) {
  const erledigt = !p.erledigt;
  const { error } = await sb.from("ausprobieren").update({ erledigt, erledigt_am: erledigt ? new Date().toISOString() : null }).eq("id", p.id);
  if (error) return fehler(error);
  p.erledigt = erledigt; alles();
}
async function entscheide(v, status, node) {
  const { error } = await sb.from("vorschlaege").update({ status, entschieden: new Date().toISOString() }).eq("id", v.id);
  if (error) return fehler(error);
  st.vorschlaege = st.vorschlaege.filter((x) => x.id !== v.id);
  node.replaceChildren(el("p", {}, status === "uebernommen" ? "Übernommen. Wirkt ab dem nächsten Lauf." : "Verworfen."));
}

// ---------- themes ----------
async function ladeThemen() {
  const { data, error } = await sb.from("themen").select("*").order("aktiv", { ascending: false }).order("gewicht", { ascending: false });
  if (error) return fehler(error);
  st.themen = data; alles();
}
function zeichneThemen(m) {
  const name = el("input", { required: true, placeholder: "z. B. KI-gestützte Sprechprüfungen" });
  const text = el("textarea", { rows: 3, placeholder: "z. B. weil ich den Übekurs Sprechprüfung Englisch 9 ausbauen will" });
  const box = el("div", { class: "themen" },
    el("h1", {}, "Themen"),
    el("p", {}, "Das Gewicht passt der nächtliche Lauf anhand deiner Bewertungen in kleinen Schritten an. Neue Themen starten mittel."),
    el("form", { class: "thema-form", onsubmit: async (ev) => {
      ev.preventDefault();
      const { error } = await sb.from("themen").insert({ name: name.value.trim(), beschreibung: text.value.trim() || null, abschnitt: "eigene", gewicht: 0.6, herkunft: "eigen" });
      if (error) return fehler(error);
      ladeThemen();
    } }, el("label", {}, "Neues Thema", name), el("label", {}, "Was genau, und warum interessiert es dich?", text),
      el("button", { type: "submit", class: "knopf voll" }, "Thema hinzufügen")));
  for (const t of st.themen) {
    const w = Number(t.gewicht), stufe = w >= 0.9 ? "hoch" : w >= 0.5 ? "mittel" : "niedrig";
    box.append(el("div", { class: "thema-zeile" + (t.aktiv ? "" : " pausiert") },
      el("div", {}, el("strong", {}, t.name), t.beschreibung ? el("small", {}, t.beschreibung) : null,
        t.herkunft !== "start" ? el("small", {}, t.herkunft === "eigen" ? "selbst eingetragen" : "aus einem Vorschlag") : null),
      el("div", { class: "gewicht" }, el("i", { style: `width:${Math.round(w * 30)}px` }), stufe),
      el("button", { class: "knopf", onclick: async () => {
        const { error } = await sb.from("themen").update({ aktiv: !t.aktiv, geaendert: new Date().toISOString() }).eq("id", t.id);
        if (error) return fehler(error);
        ladeThemen();
      } }, t.aktiv ? "Pausieren" : "Aktivieren")));
  }
  m.append(box);
}

// ---------- day navigation and keyboard ----------
$("tag-zurueck").addEventListener("click", () => ladeTag(st.index + 1));
$("tag-vor").addEventListener("click", () => ladeTag(st.index - 1));

document.addEventListener("keydown", (ev) => {
  if ($("app").hidden || ev.target.closest("input, textarea") || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (!["j", "k", "m", "w", "a", "o"].includes(ev.key)) return;
  ev.preventDefault();
  if (ev.key === "j" || ev.key === "k") {
    if (st.ansicht === "themen") return;
    const reihe = aktuelleReihe();
    const i = reihe.findIndex((e) => e.id === st.id);
    if (i < 0) { const u = reihe.find((e) => !e.gelesen_am) || reihe[0]; return u && oeffne(u.id); }
    const z = reihe[i + (ev.key === "j" ? 1 : -1)];
    if (z) oeffne(z.id);
    return;
  }
  const e = st.id && st.cache.get(st.id);
  if (!e) return;
  if (ev.key === "m") bewerte(e, "mehr");
  else if (ev.key === "w") bewerte(e, "weniger");
  else if (ev.key === "a") merke(e);
  else if (ev.key === "o" && sicher(e.url)) window.open(e.url, "_blank", "noopener");
});

start().catch(fehler);
