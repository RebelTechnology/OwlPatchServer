// selector.js: one drop-down for the rack's headers and the Play tab, in place of the browser's select element: a
// title button that shows the current choice and a menu of the choices under it, as the device title's menu in a rack
// header. Plain DOM, no dependency, so the rack component and the React wrapper (components/Selector) share it.
//
// Mouse and touch: the title opens the menu, a choice picks it, a press anywhere else closes it. Keyboard: Enter, Space,
// ArrowDown and ArrowUp on the title open it on the current choice; in the menu ArrowDown, ArrowUp, Home and End move
// (a letter jumps to the next choice that starts with it), Enter or Space picks (the choices are buttons), Escape closes
// and returns to the title, Tab closes and goes on.
// GPLv3, owl-gen-patches (see ../LICENSE).

/** Items of one selector: {value, label, title?, disabled?, group?}; a `group` heading is shown above the first of its items. */
const doc = (el) => el.ownerDocument || document;

/**
 * A selector.
 * options: items, value, label (the accessible name of the title and of the menu), text (a fixed title; else the
 * current choice's label), className (added to the root), titleClass, menuClass (added to the title and the menu),
 * id (of the title button), act (the data-act of the root), onChange(value, item) (a choice that is not the current).
 * Returns {el (the root), button, menu, value (get and set; setting does not call onChange), items, setItems, setText,
 * open, close, isOpen, choose, destroy}.
 */
export function createSelector(options = {}) {
  const d = options.document || document;
  const el = d.createElement("div");
  el.className = ["selector", options.className].filter(Boolean).join(" ");
  if (options.act) el.dataset.act = options.act;
  const button = d.createElement("button");
  button.type = "button";
  button.className = ["selector-title", options.titleClass].filter(Boolean).join(" ");
  if (options.id) button.id = options.id;
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  if (options.label) button.setAttribute("aria-label", options.label);
  if (options.title) button.title = options.title;
  const text = d.createElement("span");
  text.className = "selector-text";
  const caret = d.createElement("span");
  caret.className = "selector-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "\u25be";
  button.append(text, caret);
  const menu = d.createElement("div");
  menu.className = ["selector-menu", options.menuClass].filter(Boolean).join(" ");
  menu.hidden = true;
  menu.setAttribute("role", "listbox");
  if (options.label) menu.setAttribute("aria-label", options.label);
  el.append(button, menu);

  let items = [], value = options.value === undefined || options.value === null ? "" : String(options.value);
  let fixed = options.text === undefined ? null : options.text;
  let opened = false;
  const buttons = () => Array.from(menu.querySelectorAll("button.selector-option"));
  const current = () => items.find((i) => i.value === value) || (items.length ? items[0] : null);

  function paint() {
    const cur = current();
    text.textContent = fixed !== null ? fixed : cur ? cur.label : "";
    for (const b of buttons()) b.setAttribute("aria-selected", String(cur !== null && b.dataset.value === cur.value));
    for (const b of buttons()) b.classList.toggle("current", b.getAttribute("aria-selected") === "true");
  }

  function fill() {
    menu.textContent = "";
    let group = null;
    for (const it of items) {
      if (it.group && it.group !== group) {
        const g = d.createElement("div");
        g.className = "selector-group";
        g.setAttribute("role", "presentation");
        g.textContent = it.group;
        menu.appendChild(g);
      }
      group = it.group || null;
      const b = d.createElement("button");
      b.type = "button";
      b.className = "selector-option";
      b.tabIndex = -1;
      b.setAttribute("role", "option");
      b.dataset.value = it.value;
      b.textContent = it.label;
      if (it.title) b.title = it.title;
      if (it.disabled) b.disabled = true;
      b.addEventListener("click", () => choose(it.value));
      menu.appendChild(b);
    }
    paint();
  }

  const onDocPress = (e) => { if (!el.isConnected || !el.contains(e.target)) close(); };
  const onDocFocus = (e) => { if (!el.isConnected || (e.target && e.target.nodeType === 1 && !el.contains(e.target))) close(); };

  function open() {
    if (opened || !items.length) return;
    opened = true;
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    place();
    // the doc's listeners only while it is open, so that a page that is torn down leaves none
    d.addEventListener("pointerdown", onDocPress, true);
    d.addEventListener("focusin", onDocFocus);
    const cur = current();
    const bs = buttons();
    const at = bs.find((b) => cur && b.dataset.value === cur.value && !b.disabled) || bs.find((b) => !b.disabled);
    if (at) { at.focus(); if (at.scrollIntoView) at.scrollIntoView({ block: "nearest" }); }
  }

  // under the title, or above it when the room under it (to the window's bottom or a clipping box's) is too little
  // for the menu and there is more above
  function place() {
    menu.classList.remove("selector-up");
    const view = d.defaultView;
    if (!view || !view.getComputedStyle) return;
    const t = button.getBoundingClientRect(), h = menu.getBoundingClientRect().height;
    let top = 0, bottom = view.innerHeight || 0;
    for (let e = el.parentElement; e; e = e.parentElement) {
      const c = view.getComputedStyle(e);
      if (/(hidden|auto|scroll|clip)/.test(c.overflowY || c.overflow || "")) {
        const r = e.getBoundingClientRect();
        top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom);
      }
    }
    if (!bottom || !h) return;
    const below = bottom - t.bottom, above = t.top - top;
    if (h > below && above > below) menu.classList.add("selector-up");
  }

  function close(refocus = false) {
    if (!opened) return;
    opened = false;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    d.removeEventListener("pointerdown", onDocPress, true);
    d.removeEventListener("focusin", onDocFocus);
    if (refocus) button.focus();
  }

  function choose(v) {
    const it = items.find((i) => i.value === String(v));
    if (!it || it.disabled) return false;
    const changed = it.value !== (current() ? current().value : null) || it.value !== value;
    value = it.value;
    paint();
    close(true);
    if (changed && api.onChange) api.onChange(value, it);
    return true;
  }

  button.addEventListener("click", () => (opened ? close(true) : open()));
  button.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); }
  });

  let typed = "", typedAt = 0;
  menu.addEventListener("keydown", (e) => {
    const bs = buttons().filter((b) => !b.disabled);
    const at = bs.indexOf(d.activeElement);
    const go = (i) => { const b = bs[Math.max(0, Math.min(bs.length - 1, i))]; if (b) { b.focus(); if (b.scrollIntoView) b.scrollIntoView({ block: "nearest" }); } };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? 0 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(bs.length - 1);
    else if (e.key === "Escape") { e.stopPropagation(); close(true); }
    else if (e.key === "Tab") { close(true); return; }
    else if (e.key && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed = now - typedAt > 800 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
      typedAt = now;
      const from = typed.length > 1 ? at : at + 1;
      const order = [...bs.slice(Math.max(0, from)), ...bs.slice(0, Math.max(0, from))];
      const hit = order.find((b) => b.textContent.toLowerCase().startsWith(typed));
      if (hit) go(bs.indexOf(hit));
    } else return;
    e.preventDefault();
  });

  const api = {
    el, button, menu, onChange: options.onChange || null,
    get value() { return value; },
    set value(v) { value = v === undefined || v === null ? "" : String(v); paint(); },
    get items() { return items; },
    get isOpen() { return opened; },
    setItems(list) {
      items = list.map((i) => ({ ...i, value: String(i.value) }));
      fill();
    },
    setText(t) { fixed = t; paint(); },
    open, close, choose,
    destroy() { close(); el.remove(); },
  };
  el.selector = api;
  api.setItems(options.items || []);
  return api;
}
