// Voxel Bouquet - web app
import * as G from "./geometry.js";
import { Renderer, M4 } from "./renderer.js";
import { UI, PIX_ICONS, BAR_ICONS, pixCanvas, pixelText, iconColors, presetIcon, faviconURL } from "./pixel.js";

const $ = (id) => document.getElementById(id);
const isTouch = matchMedia("(pointer: coarse)").matches;
const isMobile = () => innerWidth <= 760;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const START_YAW = (35 * Math.PI) / 180;
const PANEL_W = 364;
const HIDE_AFTER = 3000;

// ------------------------------------------------------------------ helpers
function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
const rgbCss = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

// favicon + loading title
{
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = faviconURL();
  document.head.append(link);
  $("loadTitle").append(pixCanvas(PIX_ICONS.Roses, iconColors(G.MIXED, 0.5), 3), pixelText("VOXEL BOUQUET", 4, UI.text));
}
const setLoad = (msg, frac) => { $("loadMsg").textContent = msg; $("loadBar").style.width = `${Math.round(frac * 100)}%`; };

// ------------------------------------------------------------------ renderer
const canvas = $("gl");
let R;
try {
  R = new Renderer(canvas, { shadowSize: isMobile() ? 1024 : 2048 });
} catch (err) {
  console.error(err);
  $("loading").classList.add("done");
  $("nogl").classList.add("show");
  throw err;
}

// ------------------------------------------------------------------ builder (web worker)
let worker = null;
try {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("error", () => { worker = null; });
} catch (e) {
  worker = null;
}
let jobSeq = 0;
function buildAsync(design) {
  return new Promise((resolve, reject) => {
    const local = () => setTimeout(() => { try { resolve(G.buildScene(design)); } catch (e) { reject(e); } }, 16);
    if (!worker) return local();
    const id = ++jobSeq;
    let done = false;
    const onMsg = (e) => {
      if (e.data.id !== id) return;
      done = true;
      worker.removeEventListener("message", onMsg);
      if (e.data.error) reject(e.data.error);
      else resolve(e.data.scene);
    };
    worker.addEventListener("message", onMsg);
    worker.postMessage({ id, design });
    setTimeout(() => { if (!done) { worker.removeEventListener("message", onMsg); worker = null; local(); } }, 20000);
  });
}

// ------------------------------------------------------------------ state
const st = {
  design: G.copyDesign(G.DEFAULT_DESIGN),
  built: null,
  building: false,
  changedAt: 0,
  scene: null,
  view: null,
  tag: null,
  committedText: G.TAG_DEFAULT_TEXT,
  tagOn: true,
  tagAnim: { mode: "idle", t0: 0 },
  swing: { t0: 0, amp: 0 },
  paused: false,
  speed: 22,
  dir: 1,
  yaw: START_YAW,
  pitch: 0,
  zoom: 1,
  closeup: false,
  restoreCloseup: false,
  focus: [0, 0, 0],
  distMul: 1,
  shadows: true,
  panelOpen: false,
  panelT: 0,
  tab: "Presets",
  editing: false,
  helpOpen: false,
  lastInput: performance.now(),
};

function setText(text) {
  if (!st.scene) return;
  const info = G.makeTag(st.scene, text);
  R.setPart("tag", info.mesh);
  st.tag = info;
}

function applyScene(sc, design) {
  st.scene = sc;
  st.built = G.copyDesign(design);
  R.setPart("bouquet", sc.mesh);
  if (!st.view) st.view = { center: [...sc.center], camDist: sc.camDist, width: sc.width, height: sc.height, radius: sc.radius };
  setText(st.tag ? st.tag.text : st.committedText);
}

async function maybeBuild() {
  if (st.building || !st.built || G.sameDesign(st.design, st.built)) return;
  if (performance.now() - st.changedAt < 120 || sliderDrag) return;
  st.building = true;
  const d = G.copyDesign(st.design);
  renderPanel();
  try {
    const sc = await buildAsync(d);
    applyScene(sc, d);
  } catch (e) {
    console.error(e);
    toast("Could not build that design");
    st.built = G.copyDesign(st.design);
  }
  st.building = false;
  renderPanel();
}

function setDesign(d, msg) {
  if (G.sameDesign(d, st.design)) return;
  st.design = d;
  st.changedAt = performance.now();
  if (msg) toast(msg);
  renderPanel();
}

// ------------------------------------------------------------------ toast + tooltip
let toastTimer = 0;
function toast(text, dur = 1600) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), dur);
}
const tip = $("tooltip");
function bindTip(node, text) {
  if (isTouch) return;
  node.addEventListener("mouseenter", () => {
    tip.textContent = text;
    const r = node.getBoundingClientRect();
    tip.classList.add("show");
    const w = tip.offsetWidth;
    tip.style.left = `${clamp(r.left + r.width / 2 - w / 2, 8, innerWidth - w - 8)}px`;
    tip.style.top = `${r.top - 40}px`;
  });
  node.addEventListener("mouseleave", () => tip.classList.remove("show"));
}

// ------------------------------------------------------------------ control bar
const bar = $("bar");
const barBtn = {};
function icon(name, cell = 2) { return pixCanvas(BAR_ICONS[name], { "#": UI.text }, cell); }
function makeBar() {
  const add = (id, iconName, label, tipText, onClick, extraCls = "") => {
    const b = el("button", `b px sm ${label ? "" : "icon"} ${extraCls}`);
    if (iconName === "switch") b.append(el("span", "switch px xs", el("i", "px xs")));
    else if (iconName) b.append(icon(iconName));
    if (label) b.append(el("span", "t", label));
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    b.setAttribute("aria-label", tipText.split("·")[0].trim());
    bindTip(b, tipText);
    bar.append(b);
    barBtn[id] = b;
    return b;
  };
  add("pause", "pause", "Pause", "Pause / play · Space", () => action("pause"));
  add("slower", "minus", null, "Slower · Left arrow", () => action("slower"));
  const sp = el("span", "speed", "22°/s");
  bar.append(sp);
  barBtn.speed = sp;
  add("faster", "plus", null, "Faster · Right arrow", () => action("faster"));
  add("reverse", "reverse", null, "Reverse direction · R", () => action("reverse"), "hide-sm");
  bar.append(el("span", "sep hide-sm"));
  add("design", "palette", "Design", "Flowers, colours, wrapping · D", () => action("design"));
  add("tag", "switch", "Tag", "Show / hide the tag · Tab", () => action("tag"));
  add("write", "pencil", "Write", "Write your message · Enter", () => action("write"));
  add("closeup", "zoom", "Close-up", "Look at the tag · C", () => action("closeup"));
  bar.append(el("span", "sep hide-sm"));
  if (document.fullscreenEnabled) add("full", "full", null, "Fullscreen · F", () => action("full"));
  add("help", "help", null, "All controls · H", () => action("help"));
  updateBar();
}
function updateBar() {
  const p = barBtn.pause;
  p.replaceChildren(icon(st.paused ? "play" : "pause"), el("span", "t", st.paused ? "Play" : "Pause"));
  barBtn.speed.textContent = `${Math.round(st.speed)}°/s`;
  barBtn.tag.classList.toggle("on", st.tagOn);
}

// ------------------------------------------------------------------ actions
function action(id) {
  st.lastInput = performance.now();
  switch (id) {
    case "pause": st.paused = !st.paused; toast(st.paused ? "Paused" : "Playing"); break;
    case "slower": st.speed = Math.max(0, st.speed - 4); break;
    case "faster": st.speed = Math.min(180, st.speed + 4); break;
    case "reverse": st.dir = -st.dir; toast("Direction reversed"); break;
    case "design": togglePanel(); break;
    case "tag": setTag(!st.tagOn); break;
    case "write": openEditor(); break;
    case "closeup": if (!st.tagOn) setTag(true); st.closeup = !st.closeup; break;
    case "full":
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.().catch(() => {});
      break;
    case "help": setHelp(!st.helpOpen); break;
    case "shadows": st.shadows = !st.shadows; toast(st.shadows ? "Shadows on" : "Shadows off"); break;
    case "reset": st.zoom = 1; st.pitch = 0; st.closeup = false; st.yaw = START_YAW; break;
  }
  updateBar();
}
function setTag(on) {
  if (on === st.tagOn) return;
  st.tagOn = on;
  const now = performance.now();
  st.tagAnim = { mode: on ? "in" : "out", t0: now };
  if (on) st.swing = { t0: now, amp: (16 * Math.PI) / 180 };
  else st.closeup = false;
  toast(on ? "Tag added" : "Tag removed");
  updateBar();
}

// ------------------------------------------------------------------ design panel
const panel = $("panel");
const pScroll = $("panelScroll");
let sliderDrag = false;
function togglePanel(force) {
  st.panelOpen = force ?? !st.panelOpen;
  panel.classList.toggle("open", st.panelOpen);
  if (st.panelOpen) { st.closeup = false; renderPanel(); }
}
$("surprise").addEventListener("click", () => setDesign(G.randomDesign(), "Surprise!"));
$("reset").addEventListener("click", () => setDesign(G.copyDesign(G.DEFAULT_DESIGN), "Back to the original bouquet"));

function heading(text, right) {
  const h = el("div", "heading", pixelText(text, 2, UI.accent, false));
  if (right) h.append(el("span", "r", right));
  return h;
}
function tile(rows, colors, label, { sel = false, onClick, dim = true, cell, h = "h92", disabled = false, bright = false } = {}) {
  const t = el("button", `tile px ${h} ${sel ? "sel" : ""} ${dim && !bright ? "dim" : ""} ${bright ? "bright" : ""} ${disabled ? "off" : ""}`);
  const inner = el("div", "in px");
  const cv = pixCanvas(rows, colors, cell || 4);
  cv.classList.add("pix");
  inner.append(cv);
  if (label) inner.append(el("span", "lbl", label));
  t.append(inner);
  t.addEventListener("click", onClick);
  return t;
}
function swatchRow(names, colorOf, current, onPick, { enabled = true, caption = "Colour", mixedOf } = {}) {
  const wrap = el("div");
  const lab = el("div", "row-label", el("span", null, caption));
  const val = el("b", null, enabled ? current : "—");
  lab.append(val);
  const row = el("div", "swatches");
  for (const n of names) {
    const b = el("button", `sw ${n === current && enabled ? "sel" : ""} ${enabled ? "" : "off"}`);
    const brick = el("span", "brick");
    const mixed = mixedOf && mixedOf(n);
    if (mixed) brick.style.background = `linear-gradient(90deg, ${rgbCss(mixed[0])} 0 33%, ${rgbCss(mixed[1])} 33% 66%, ${rgbCss(mixed[2])} 66%)`;
    else brick.style.background = rgbCss(colorOf(n));
    b.append(brick);
    b.title = n;
    b.setAttribute("aria-label", n);
    b.addEventListener("click", () => onPick(n));
    b.addEventListener("mouseenter", () => (val.textContent = n));
    b.addEventListener("mouseleave", () => (val.textContent = enabled ? current : "—"));
    row.append(b);
  }
  wrap.append(lab, row);
  return wrap;
}

function renderPanel() {
  const D = st.design;
  const keepScroll = pScroll.scrollTop;
  const inten = D.intensity;
  const wc = G.WRAP_COLORS[D.wrap_color] || G.WRAP_COLORS.Cream;
  const bc = G.BOW_COLORS[D.bow_color] || G.BOW_COLORS.Rose;
  const first = D.kinds[0] || "Roses";
  const fc = G.colorRamp(G.FLOWER_COLORS[D.colors[first] === G.MIXED ? "Dusty pink" : D.colors[first]] || [232, 120, 150], inten)[2];
  const cols = iconColors(D.colors[first] || "Pink", inten, wc, bc, fc);
  const frag = document.createDocumentFragment();

  const close = el("button", "closeb px sm", pixCanvas(PIX_ICONS.close, { "#": UI.text }, 2));
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => togglePanel(false));
  frag.append(el("div", "phead", pixelText("DESIGN", 4, UI.text), close));
  const busy = st.building || (st.built && !G.sameDesign(D, st.built));
  frag.append(el("div", `status ${busy ? "busy" : ""}`, busy ? "Building your bouquet…" : "Pick your flowers, wrapping and bow"));

  const tabs = el("div", "tabs");
  for (const name of ["Presets", "Flowers", "Wrapping", "Bow"]) {
    const t = el("button", `tab px sm ${st.tab === name ? "sel" : ""}`, pixCanvas(PIX_ICONS["tab:" + name], cols, 2), el("span", null, name));
    t.addEventListener("click", () => { st.tab = name; pScroll.scrollTop = 0; renderPanel(); });
    tabs.append(t);
  }
  frag.append(tabs);

  if (st.tab === "Presets") {
    frag.append(heading("PRESETS", "Tap one to start"));
    const g = el("div", "grid g2");
    for (const [name, d] of Object.entries(G.PRESETS)) {
      const [rows, pc] = presetIcon(d);
      g.append(tile(rows, pc, name, { sel: G.sameDesign(D, d), bright: true, h: "h126", cell: 4,
        onClick: () => setDesign(G.copyDesign(d), name) }));
    }
    frag.append(g);
  } else if (st.tab === "Flowers") {
    frag.append(heading("FLOWERS", `${D.kinds.length} chosen`));
    const g = el("div", "grid g3");
    for (const name of [...Object.keys(G.FLOWER_KINDS), "Baby's breath"]) {
      const isBB = name === "Baby's breath";
      const sel = isBB ? D.babys_breath : D.kinds.includes(name);
      const c = isBB ? iconColors("White", inten) : iconColors(D.colors[name] || G.FLOWER_KINDS[name][0], inten);
      g.append(tile(PIX_ICONS[name], c, name, { sel, onClick: () => {
        const d = G.copyDesign(D);
        if (isBB) d.babys_breath = !d.babys_breath;
        else if (d.kinds.includes(name)) {
          if (d.kinds.length === 1) return toast("Keep at least one kind of flower");
          d.kinds = d.kinds.filter((k) => k !== name);
        } else d.kinds.push(name);
        setDesign(d);
      } }));
    }
    frag.append(g);
    for (const kind of D.kinds) {
      const cur = D.colors[kind] || G.FLOWER_KINDS[kind][0];
      frag.append(swatchRow(G.FLOWER_SWATCHES, (n) => G.colorRamp(G.FLOWER_COLORS[n] || [200, 120, 140], inten)[2], cur,
        (n) => { const d = G.copyDesign(D); d.colors[kind] = n; setDesign(d); },
        { caption: kind, mixedOf: (n) => (n === G.MIXED ? G.MIXED_SET.map((c) => G.colorRamp(G.FLOWER_COLORS[c], inten)[2]) : null) }));
    }
    frag.append(heading("COLOUR INTENSITY", `${Math.round(inten * 100)}%`));
    const sl = el("div", "slider");
    const blocks = [];
    for (let i = 0; i < 20; i++) { const b = el("i", "px xs"); blocks.push(b); sl.append(b); }
    const knob = el("span", "knob");
    sl.append(knob);
    const pct = frag.lastChild.querySelector(".r");
    const paint = (v) => {
      blocks.forEach((b, i) => b.classList.toggle("lit", i < Math.round(v * 20)));
      knob.style.left = `${v * 100}%`;
      pct.textContent = `${Math.round(v * 100)}%`;
    };
    paint(inten);
    const setFrom = (e) => {
      const r = sl.getBoundingClientRect();
      const v = Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * 100) / 100;
      paint(v);
      if (v !== st.design.intensity) { st.design = { ...G.copyDesign(st.design), intensity: v }; st.changedAt = performance.now(); }
    };
    sl.addEventListener("pointerdown", (e) => { sliderDrag = true; sl.setPointerCapture(e.pointerId); setFrom(e); });
    sl.addEventListener("pointermove", (e) => { if (sliderDrag) setFrom(e); });
    const end = () => { if (sliderDrag) { sliderDrag = false; st.changedAt = performance.now(); renderPanel(); } };
    sl.addEventListener("pointerup", end);
    sl.addEventListener("pointercancel", end);
    frag.append(sl, el("div", "ends", el("span", null, "Soft"), el("span", null, "Vivid")));
    frag.append(heading("BOUQUET SIZE"));
    const gs = el("div", "grid g4");
    Object.keys(G.SIZES).forEach((name, i) => {
      gs.append(tile(PIX_ICONS.Paper, cols, name, { sel: D.size === name, cell: 2 + i * 0.75,
        onClick: () => setDesign({ ...G.copyDesign(D), size: name }) }));
    });
    frag.append(gs);
  } else if (st.tab === "Wrapping") {
    frag.append(heading("WRAPPING STYLE"));
    const g = el("div", "grid g4");
    for (const n of G.WRAP_STYLES) g.append(tile(PIX_ICONS[n], cols, n, { sel: D.wrap_style === n, onClick: () => setDesign({ ...G.copyDesign(D), wrap_style: n }) }));
    frag.append(g);
    const on = D.wrap_style !== "None";
    frag.append(heading("TEXTURE"));
    const gt = el("div", "grid g5");
    const alt = wc[0] + wc[1] + wc[2] < 400 ? G.mix(wc, [255, 255, 255], 0.55) : G.mix(wc, [70, 40, 50], 0.4);
    for (const n of G.WRAP_TEXTURES) {
      const rows = [];
      for (let y = 0; y < 8; y++) {
        let r = "";
        for (let x = 0; x < 8; x++) {
          const p = n === "Two-tone" ? y < 4 : n === "Stripes" ? x % 2 === 0 : n === "Dots" ? (x % 4 === 1 && y % 4 === 1) || (x % 4 === 3 && y % 4 === 3) : n === "Speckle" ? (x * 7 + y * 13) % 9 === 0 : false;
          r += p ? "p" : "P";
        }
        rows.push(r);
      }
      gt.append(tile(rows, { P: wc, p: alt }, n, { sel: on && D.wrap_texture === n, disabled: !on, cell: 4, h: "",
        onClick: () => setDesign({ ...G.copyDesign(D), wrap_texture: n }) }));
    }
    frag.append(gt);
    frag.append(heading("COLOUR"));
    frag.append(swatchRow(Object.keys(G.WRAP_COLORS), (n) => G.WRAP_COLORS[n], D.wrap_color,
      (n) => setDesign({ ...G.copyDesign(D), wrap_color: n }), { enabled: on, caption: "" }));
  } else {
    frag.append(heading("RIBBON & BOW"));
    const g = el("div", "grid g4");
    for (const n of G.BOW_STYLES) g.append(tile(PIX_ICONS["bow:" + n], cols, n, { sel: D.bow_style === n, onClick: () => setDesign({ ...G.copyDesign(D), bow_style: n }) }));
    frag.append(g);
    frag.append(heading("COLOUR"));
    frag.append(swatchRow(Object.keys(G.BOW_COLORS), (n) => G.BOW_COLORS[n], D.bow_color,
      (n) => setDesign({ ...G.copyDesign(D), bow_color: n }), { enabled: D.bow_style !== "None", caption: "" }));
  }
  pScroll.replaceChildren(frag);
  pScroll.scrollTop = keepScroll;
}

// ------------------------------------------------------------------ message dialog
const dlg = $("dialog"), input = $("dlgInput");
$("dlgTitle").append(pixelText("WRITE YOUR MESSAGE", 3, UI.text));
let previewTimer = 0;
function sanitize(v) {
  let out = "";
  for (const ch of v.toUpperCase()) if (ch in G.PIXEL_FONT) out += ch;
  return out.replace(/ {2,}/g, " ").replace(/^ /, "").slice(0, G.TAG_MAX_CHARS);
}
function openEditor() {
  togglePanel(false);
  st.editing = true;
  st.restoreCloseup = st.closeup;
  st.closeup = true;
  setTag(true);
  input.value = st.tag && st.tag.text !== G.cleanName(G.TAG_DEFAULT_TEXT) ? st.tag.text : "";
  $("dlgCount").textContent = `${input.value.length} / ${G.TAG_MAX_CHARS}`;
  dlg.classList.add("open");
  input.focus();
  setTimeout(() => input.focus(), 30);
}
function closeEditor(apply) {
  st.editing = false;
  dlg.classList.remove("open");
  input.blur();
  st.closeup = st.restoreCloseup;
  clearTimeout(previewTimer);
  if (apply && G.cleanName(input.value)) {
    setText(input.value);
    st.committedText = st.tag.text;
    st.swing = { t0: performance.now(), amp: (9 * Math.PI) / 180 };
    toast("Message updated");
  } else if (st.tag && st.tag.text !== st.committedText) setText(st.committedText);
}
input.addEventListener("input", () => {
  const pos = input.selectionStart;
  const clean = sanitize(input.value);
  if (clean !== input.value) { input.value = clean; input.setSelectionRange(Math.min(pos, clean.length), Math.min(pos, clean.length)); }
  $("dlgCount").textContent = `${clean.length} / ${G.TAG_MAX_CHARS}`;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => setText(G.cleanName(clean) ? clean : st.committedText), 90);
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); closeEditor(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeEditor(false); }
  e.stopPropagation();
});
$("dlgApply").addEventListener("click", () => closeEditor(true));
$("dlgCancel").addEventListener("click", () => closeEditor(false));

// ------------------------------------------------------------------ help
function setHelp(open) {
  st.helpOpen = open;
  $("help").classList.toggle("open", open);
}
{
  $("helpTitle").append(pixelText("CONTROLS", 4, UI.text));
  $("helpClose").append(pixCanvas(PIX_ICONS.close, { "#": UI.text }, 2));
  $("helpClose").addEventListener("click", () => setHelp(false));
  const sections = [
    [isTouch ? "TOUCH" : "MOUSE", isTouch
      ? [["Drag", "Turn the bouquet"], ["Pinch", "Zoom in / out"], ["Double-tap", "Reset the view"]]
      : [["Drag", "Turn the bouquet"], ["Scroll", "Zoom in / out"], ["Double-click", "Reset the view"]]],
    ["BOUQUET", [["D", "Design: flowers, wrapping"], ["Tab", "Show / hide the tag"], ["Enter", "Write your message"], ["C", "Close-up of the tag"]]],
    ["ROTATION", [["Space", "Pause / play"], ["← →", "Slower / faster"], ["R", "Reverse direction"]]],
    ["VIEW", [["F", "Fullscreen"], ["S", "Shadows on / off"], ["0", "Reset view"], ["H", "This help"]]],
  ];
  const cols = $("helpCols");
  for (const [title, rows] of sections) {
    const s = el("div");
    s.append(el("div", "sec", pixelText(title, 2, UI.accent, false)));
    for (const [k, d] of rows) s.append(el("div", "row", el("span", "key px", k), el("span", null, d)));
    cols.append(s);
  }
}

// ------------------------------------------------------------------ input
const pointers = new Map();
let lastTap = 0, pinchStart = 0, zoomStart = 1, moved = 0;
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  moved = 0;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
    zoomStart = st.zoom;
  }
  canvas.classList.add("dragging");
  if (st.helpOpen) setHelp(false);
  st.lastInput = performance.now();
});
canvas.addEventListener("pointermove", (e) => {
  st.lastInput = performance.now();
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 1) {
    st.yaw += dx * 0.008;
    st.pitch = clamp(st.pitch + dy * 0.25, -30, 60);
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchStart > 0) st.zoom = clamp((zoomStart * d) / pinchStart, 0.5, 6);
  }
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (!pointers.size) canvas.classList.remove("dragging");
  if (e.type === "pointerup" && moved < 8) {
    const now = performance.now();
    if (now - lastTap < 320) action("reset");
    lastTap = now;
  }
};
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  st.zoom = clamp(st.zoom * Math.pow(1.1, -e.deltaY / 100), 0.5, 6);
  st.lastInput = performance.now();
}, { passive: false });
function wake() { st.lastInput = performance.now(); if (!st.editing && !(isMobile() && st.panelOpen)) bar.classList.remove("hidden"); }
addEventListener("pointermove", wake);
addEventListener("pointerdown", wake, true);
addEventListener("keydown", (e) => {
  st.lastInput = performance.now();
  if (st.editing) return;
  const k = e.key;
  if (st.helpOpen && (k === "Escape" || k === "h" || k === "H" || k === "?")) return setHelp(false);
  if (k === "Escape") { if (st.panelOpen) togglePanel(false); else if (st.closeup) st.closeup = false; return; }
  const map = {
    " ": "pause", ArrowRight: "faster", ArrowUp: "faster", "+": "faster", "=": "faster",
    ArrowLeft: "slower", ArrowDown: "slower", "-": "slower", r: "reverse", R: "reverse",
    Tab: "tag", Enter: "write", e: "write", d: "design", D: "design", c: "closeup", C: "closeup",
    t: "closeup", f: "full", F: "full", h: "help", H: "help", "?": "help", s: "shadows", S: "shadows",
    0: "reset", Home: "reset",
  };
  if (map[k]) {
    e.preventDefault();
    action(map[k]);
  }
});

// ------------------------------------------------------------------ render loop
const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  maybeBuild();
  // canvas size
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(canvas.clientWidth * dpr)), H = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  if (st.scene && st.view) {
    const sc = st.scene, v = st.view, a = Math.min(1, dt * 4);
    for (const k of ["camDist", "width", "height", "radius"]) v[k] += (sc[k] - v[k]) * a;
    for (let i = 0; i < 3; i++) v.center[i] += (sc.center[i] - v.center[i]) * a;

    // tag animation: unfurl / shrink + pendulum swing
    const ta = (now - st.tagAnim.t0) / 1000;
    let tagScale = 1;
    if (st.tagAnim.mode === "in") { const u = Math.min(1, ta / 0.75); tagScale = Math.max(0, easeOutBack(u)); if (u >= 1) st.tagAnim.mode = "idle"; }
    else if (st.tagAnim.mode === "out") { const u = Math.min(1, ta / 0.38); tagScale = (1 - u) ** 2; if (u >= 1) st.tagAnim.mode = "hidden"; }
    else if (st.tagAnim.mode === "hidden") tagScale = 0;
    const sw = (now - st.swing.t0) / 1000;
    const ang = st.swing.amp * Math.exp(-2.2 * sw) * Math.sin(7.0 * sw);
    const ang2 = st.swing.amp * 0.45 * Math.exp(-2.0 * sw) * Math.sin(5.3 * sw + 0.8);
    const parts = { bouquet: M4.eye(), tag: null };
    if (tagScale > 0.002 && st.tag) {
      const pv = st.tag.pivot;
      parts.tag = M4.mul(M4.mul(M4.mul(M4.mul(M4.translate(pv), M4.rotZ(ang)), M4.rotX(ang2)), M4.scale(tagScale)), M4.translate([-pv[0], -pv[1], -pv[2]]));
    }

    // camera
    let goalFocus = [0, 0, 0], goalDist = 1;
    if (st.closeup && st.tagOn && st.tag) {
      const goalYaw = (-12 * Math.PI) / 180;
      const d = Math.atan2(Math.sin(goalYaw - st.yaw), Math.cos(goalYaw - st.yaw));
      st.yaw += d * Math.min(1, dt * 3);
      const [tw, th] = st.tag.size;
      const Rm = G.rotY(st.yaw), c = st.tag.center;
      goalFocus = [Rm[0][0] * c[0] + Rm[0][2] * c[2], c[1], Rm[2][0] * c[0] + Rm[2][2] * c[2]];
      goalDist = clamp(0.13 * Math.max(tw / 12, th / 4), 0.12, 0.42);
      if (isMobile()) goalDist *= 1.35;
      if (st.editing) goalFocus[1] += (th * 0.9 + 2.2) * 0.55;
    } else if (!st.paused && !pointers.size) {
      st.yaw += ((st.speed * Math.PI) / 180) * st.dir * dt;
    }
    const k = Math.min(1, dt * 3.5);
    for (let i = 0; i < 3; i++) st.focus[i] += (goalFocus[i] - st.focus[i]) * k;
    st.distMul += (goalDist - st.distMul) * k;

    // make room for the design panel
    st.panelT += ((st.panelOpen ? 1 : 0) - st.panelT) * Math.min(1, dt * 9);
    const mob = isMobile();
    const pw = PANEL_W + 24;
    const shiftX = mob ? 0 : (-pw / canvas.clientWidth) * st.panelT;
    const ph = panel.offsetHeight || canvas.clientHeight * 0.58;
    const shiftY = mob ? (ph / canvas.clientHeight) * st.panelT : 0;
    R.render({
      width: W, height: H, yaw: st.yaw, pitchDeg: st.pitch, zoom: st.zoom, focus: st.focus,
      distMul: st.distMul * (mob ? 1 + 0.55 * st.panelT : 1), partModels: parts, shadows: st.shadows,
      view: v, shiftX, shiftY,
    });
    // keep the bar + toast centred in the free space
    const offset = mob ? 0 : (pw / 2) * st.panelT;
    bar.style.left = `calc(50% - ${offset}px)`;
    $("toast").style.left = `calc(50% - ${offset}px)`;
  }
  // auto-hide the bar (and the mouse pointer) when idle
  const idle = performance.now() - st.lastInput > HIDE_AFTER;
  const hideBar = (idle && !st.panelOpen && !st.editing && !st.helpOpen) || (isMobile() && st.panelOpen) || st.editing;
  bar.classList.toggle("hidden", hideBar);
  canvas.style.cursor = idle && !st.panelOpen && !pointers.size ? "none" : "";
  requestAnimationFrame(frame);
}
// ------------------------------------------------------------------ share bouquet

{

  const params = new URLSearchParams(location.search);

  try {

    const saved = params.get("bouquet");

    if (saved) {

      const design = JSON.parse(saved);

      if (Array.isArray(design.kinds) && design.colors && typeof design.intensity === "number") {

        st.design = G.copyDesign(design);

      }

    }

  } catch (e) {

    console.error("Could not load shared bouquet", e);

  }

  const message = params.get("message");

  if (message) st.committedText = G.cleanName(message) || G.TAG_DEFAULT_TEXT;

  const shareButton = document.createElement("button");

  shareButton.textContent = "Share bouquet";

  shareButton.style.cssText = "position:fixed;bottom:18px;right:18px;z-index:10000;padding:12px 18px;border:2px solid #fff;border-radius:10px;background:#e9b7c5;color:#492d39;font-weight:bold;font-size:15px;";

  document.body.append(shareButton);

  shareButton.addEventListener("click", async () => {

    const url = new URL(location.href);

    url.searchParams.set("bouquet", JSON.stringify(st.design));

    if (st.committedText !== G.TAG_DEFAULT_TEXT) {

      url.searchParams.set("message", st.committedText);

    }

    try {

      await navigator.share({ title: "My voxel bouquet", url: url.href });

    } catch (e) {

      if (e.name !== "AbortError") {

        try {

          await navigator.clipboard.writeText(url.href);

          toast("Link copied!");

        } catch {

          prompt("Copy your bouquet link:", url.href);

        }

      }

    }

  });

}
// ------------------------------------------------------------------ start
(async function start() {
  makeBar();
  setLoad("Arranging the flowers…", 0.2);
  const t = setInterval(() => {
    const w = parseFloat($("loadBar").style.width) || 20;
    if (w < 85) $("loadBar").style.width = `${w + 6}%`;
  }, 120);
  try {
    const sc = await buildAsync(st.design);
    applyScene(sc, st.design);
  } catch (e) {
    console.error(e);
    setLoad("Something went wrong while building the bouquet.", 1);
    clearInterval(t);
    return;
  }
  clearInterval(t);
  setLoad("Wrapping it up…", 1);
  renderPanel();
  requestAnimationFrame((n) => { last = n; frame(n); });
  st.lastInput = performance.now() + 2500;   // show the bar for a while after loading
  setTimeout(() => $("loading").classList.add("done"), 250);
  setTimeout(() => toast(isTouch ? "Tap Write to add your own message" : "Press Enter to write your own message", 5000), 900);
})();
