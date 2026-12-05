// dom-stub.mjs: the least DOM the rack component (web/rack-component.js) and its panels (web/devices.js) need to
// draw in node, for scripts/test-rack-component.mjs (no browser, no dependency). Elements with attributes, classes,
// data-, style, children and text; innerHTML for plain markup; querySelector(All) for the simple selectors the
// page's scripts use (tag, .class, [attr], [attr="v"], :not(:disabled), descendants and `:scope >`); events from
// node's EventTarget; no layout (every size is 0, every screen matrix the identity). install() puts document, window, Option and the rest on
// globalThis and returns the document, which counts its and the window's listeners.
// GPLv3, owl-gen-patches (see ../LICENSE).

const VOID = new Set(["input", "br", "img", "meta", "link", "hr"]);
const camel = (s) => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

class Text {
  constructor(text) { this.nodeType = 3; this.data = String(text); this.parentNode = null; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

/** Element.style: any property, plus setProperty and getPropertyValue. */
function makeStyle() {
  const props = {};
  return new Proxy(props, {
    get(t, k) {
      if (k === "setProperty") return (n, v) => { t[n] = String(v); };
      if (k === "removeProperty") return (n) => { delete t[n]; };
      if (k === "getPropertyValue") return (n) => t[n] ?? "";
      return t[k] ?? "";
    },
    set(t, k, v) { t[k] = String(v); return true; },
  });
}

class Element extends EventTarget {
  constructor(tag, ns = null, doc = null) {
    super();
    this.nodeType = 1;
    this.localName = ns ? tag : tag.toLowerCase();
    this.tagName = ns ? tag : tag.toUpperCase();
    this.namespaceURI = ns;
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.style = makeStyle();
    this.props = {};
  }
  // attributes
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  toggleAttribute(k, on) { const v = on === undefined ? !this.attrs.has(k) : !!on; if (v) this.attrs.set(k, ""); else this.attrs.delete(k); return v; }
  get id() { return this.getAttribute("id") || ""; }
  set id(v) { this.setAttribute("id", v); }
  get className() { return this.getAttribute("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  get classList() {
    const el = this, list = () => el.className.split(/\s+/).filter(Boolean), put = (xs) => el.setAttribute("class", xs.join(" "));
    return {
      add: (...cs) => put([...new Set([...list(), ...cs])]),
      remove: (...cs) => put(list().filter((c) => !cs.includes(c))),
      contains: (c) => list().includes(c),
      toggle: (c, on) => { const has = list().includes(c), want = on === undefined ? !has : !!on; if (want !== has) (want ? put([...list(), c]) : put(list().filter((x) => x !== c))); return want; },
    };
  }
  get dataset() {
    const el = this;
    return new Proxy({}, {
      get: (t, k) => (typeof k === "string" ? el.getAttribute(`data-${kebab(k)}`) ?? undefined : undefined),
      set: (t, k, v) => { el.setAttribute(`data-${kebab(k)}`, v); return true; },
      deleteProperty: (t, k) => { el.removeAttribute(`data-${kebab(k)}`); return true; },
      has: (t, k) => el.hasAttribute(`data-${kebab(k)}`),
      ownKeys: () => [...el.attrs.keys()].filter((a) => a.startsWith("data-")).map((a) => camel(a.slice(5))),
      getOwnPropertyDescriptor: (t, k) => (el.hasAttribute(`data-${kebab(k)}`) ? { enumerable: true, configurable: true, value: el.getAttribute(`data-${kebab(k)}`) } : undefined),
    });
  }
  // reflected properties the scripts and the selectors read
  get hidden() { return this.hasAttribute("hidden"); }
  set hidden(v) { this.toggleAttribute("hidden", !!v); }
  get disabled() { return this.hasAttribute("disabled"); }
  set disabled(v) { this.toggleAttribute("disabled", !!v); }
  get title() { return this.getAttribute("title") || ""; }
  set title(v) { this.setAttribute("title", v); }
  get type() { return this.getAttribute("type") || ""; }
  set type(v) { this.setAttribute("type", v); }
  get name() { return this.getAttribute("name") || ""; }
  set name(v) { this.setAttribute("name", v); }
  get checked() { return !!this.props.checked; }
  set checked(v) { this.props.checked = !!v; }
  get value() {
    if (this.localName === "select") { const o = this.options.find((x) => x.selected) || this.options[0]; return o ? o.value : ""; }
    if (this.localName === "option") return this.getAttribute("value") ?? this.textContent;
    return this.props.value ?? this.getAttribute("value") ?? "";
  }
  set value(v) {
    if (this.localName === "select") { for (const o of this.options) o.selected = o.value === String(v); return; }
    if (this.localName === "option") { this.setAttribute("value", v); return; }
    this.props.value = String(v);
  }
  // a select's options, those in its optgroups too
  get options() { return this.children.flatMap((c) => (c.localName === "option" ? [c] : c.localName === "optgroup" ? c.children.filter((x) => x.localName === "option") : [])); }
  add(o) { this.appendChild(o); if (!this.options.some((x) => x.selected)) o.selected = true; }
  // the tree
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument; }
  appendChild(n) { return this.insertBefore(n, null); }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === "string" ? new Text(n) : n); }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parentNode = null; return n; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(v) { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; if (v !== "" && v !== null && v !== undefined) this.appendChild(new Text(v)); }
  set innerHTML(html) { this.textContent = ""; parseInto(this, html, this.ownerDocument); }
  // selectors
  matches(sel) { return parseSelector(sel).some((chain) => matchChain(this, chain, null)); }
  closest(sel) { for (let x = this; x && x.nodeType === 1; x = x.parentNode) if (x.matches(sel)) return x; return null; }
  querySelectorAll(sel) {
    const chains = parseSelector(sel), out = [];
    const walk = (el) => { for (const c of el.children) { if (chains.some((ch) => matchChain(c, ch, this))) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  // no layout
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }; }
  get offsetHeight() { return 0; }
  get offsetWidth() { return 0; }
  get clientWidth() { return 0; }
  get scrollWidth() { return 0; }
  // the screen matrix: the identity (a client point is the element's own user-space point), its a to f as a DOMMatrix's
  getScreenCTM() { const m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; return { ...m, inverse: () => ({ ...m }) }; }
  setPointerCapture() {}
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  click() { const e = new Event("click"); if (typeof this.onclick === "function") this.onclick(e); this.dispatchEvent(e); }
}

// ---------------------------------------------------------------- selectors

/** "a.b[c='d'], :scope > g.e" -> [[{rel, tag, classes, attrs, notDisabled}]]: per chain, the compounds left to right. */
function parseSelector(sel) {
  return sel.split(",").map((part) => {
    const toks = part.trim().replace(/\s*>\s*/g, " > ").split(/\s+/);
    const chain = [];
    let rel = " ";
    for (const t of toks) {
      if (t === ">") { rel = ">"; continue; }
      if (t === ":scope") { chain.push({ scope: true, rel }); rel = " "; continue; }
      const c = { rel, tag: null, classes: [], attrs: [], notDisabled: false };
      const m = /^[a-zA-Z][\w-]*/.exec(t);
      let rest = t;
      if (m) { c.tag = m[0]; rest = t.slice(m[0].length); }
      const re = /\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|:not\(:disabled\)/g;
      let x;
      while ((x = re.exec(rest))) {
        if (x[1]) c.classes.push(x[1]);
        else if (x[2]) c.attrs.push([x[2], x[3]]);
        else c.notDisabled = true;
      }
      chain.push(c);
      rel = " ";
    }
    return chain;
  });
}

function matchOne(el, c) {
  if (c.tag && el.localName !== c.tag) return false;
  const cls = el.className.split(/\s+/);
  if (!c.classes.every((k) => cls.includes(k))) return false;
  if (!c.attrs.every(([k, v]) => el.hasAttribute(k) && (v === undefined || el.getAttribute(k) === v))) return false;
  return !(c.notDisabled && el.disabled);
}

/** Whether `el` matches the chain's last compound, its ancestors the rest (`scope`: the element queried from). */
function matchChain(el, chain, scope) {
  const at = (i, node) => {
    const c = chain[i];
    if (c.scope) return node === scope;
    if (!node || node.nodeType !== 1 || !matchOne(node, c)) return false;
    if (i === 0) return true;
    const up = chain[i].rel;
    if (up === ">") return at(i - 1, node.parentNode);
    for (let p = node.parentNode; p; p = p.parentNode) if (at(i - 1, p)) return true;
    return false;
  };
  return at(chain.length - 1, el);
}

// ---------------------------------------------------------------- innerHTML

/** Plain markup (tags, quoted or bare attributes, text, comments) into `parent`; no entities but &amp; and &hellip;. */
function parseInto(parent, html, doc) {
  const stack = [parent];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[1]) { if (stack.length > 1) stack.pop(); }
    else if (m[2]) {
      const el = doc.createElement(m[2]);
      for (const a of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.setAttribute(a[1], a[2] ?? "");
      top.appendChild(el);
      if (!VOID.has(m[2].toLowerCase())) stack.push(el);
    } else if (m[4] && m[0].trim()) top.appendChild(new Text(m[4].replace(/&hellip;/g, "…").replace(/&amp;/g, "&")));
  }
}

// ---------------------------------------------------------------- the globals

class Document extends EventTarget {
  constructor() {
    super();
    this.nodeType = 9;
    this.activeElement = null;
    this.listeners = 0;
    this.body = this.createElement("body");
    this.body.parentNode = this;
  }
  createElement(tag) { return new Element(tag, null, this); }
  createElementNS(ns, tag) { return new Element(tag, ns, this); }
  createTextNode(t) { return new Text(t); }
  getElementById(id) { return this.body.querySelector(`[id="${id}"]`); }
  querySelector(sel) { return this.body.matches(sel) ? this.body : this.body.querySelector(sel); }
  querySelectorAll(sel) { return this.body.querySelectorAll(sel); }
  addEventListener(...a) { this.listeners++; super.addEventListener(...a); }
  removeEventListener(...a) { this.listeners--; super.removeEventListener(...a); }
}

class Window extends EventTarget {
  constructor() { super(); this.listeners = 0; this.innerHeight = 800; this.innerWidth = 1200; }
  addEventListener(...a) { this.listeners++; super.addEventListener(...a); }
  removeEventListener(...a) { this.listeners--; super.removeEventListener(...a); }
  scrollBy() {}
  matchMedia(q) { return { matches: false, media: q }; }
}

/** Put the DOM on globalThis: document, window, Option, requestAnimationFrame, Audio; returns {document, window}. */
export function install() {
  const document = new Document(), window = new Window();
  Object.assign(globalThis, {
    document, window,
    Option: function Option(text = "", value) { const o = document.createElement("option"); o.textContent = text; if (value !== undefined) o.setAttribute("value", value); return o; },
    requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    Audio: function Audio() { return { loop: false, src: "", play() {}, pause() {}, removeAttribute(k) { if (k === "src") this.src = ""; } }; },
  });
  return { document, window };
}
