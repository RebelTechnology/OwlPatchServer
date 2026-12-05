// owl-gen-patches web page (DEL6): the OLED of the Genius and the Magus, as their firmware draws it (issue82,
// D184-D186, docs/screen.md). GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
// A port of OpenWare's mono ScreenBuffer (github.com/RebelTechnology/OpenWare, commit 36eaf1c4,
// Source/ScreenBuffer.cpp and ScreenBufferMono.cpp; Rebel Technology, the operator's, GPL) and of the default
// pages of its Genius and Magus parameter controllers (Genius/Inc/GeniusParameterController.hpp,
// Source/MagusParameterController.hpp), at the firmware's pixel coordinates. The 128 x 64 1-bit buffer keeps the
// firmware's byte layout (byte x*8 + y/8, bit y%8), the one a screen patch's MonochromeScreenBuffer draws into.
// FONT_HEX: the 5 x 7 font, the 1275 bytes of OwlProgram Source/font.c (Rebel Technology, GPLv3, commit
// ffa24815; the same bytes as OpenWare Source/font.c), copied: 255 glyphs of 5 columns, bit 0 the top row.

export const WIDTH = 128, HEIGHT = 64;
export const BLACK = 0, WHITE = 1;

const FONT_HEX =
  "00000000003e5b4f5b3e3e6b4f6b3e1c3e7c3e1c183c7e3c181c577d571c1c5e7f5e1c00183c1800ffe7c3e7ff0018241800" +
  "ffe7dbe7ff30483a060e2629792926407f050507407f05253f5a3ce73c5a7f3e1c1c08081c1c3e7f14227f22145f5f005f5f" +
  "06097f017f006689956a606060606094a2ffa29408047e040810207e201008082a1c08081c2a08081e101010100c1e0c1e0c" +
  "30383e3830060e3e0e06000000000000005f00000007000700147f147f14242a7f2a12231308646236495620500008070300" +
  "001c2241000041221c002a1c7f1c2a08083e080800807030000808080808000060600020100804023e5149453e00427f4000" +
  "72494949462141494d331814127f1027454545393c4a49493141211109073649494936464949291e00001400000040340000" +
  "00081422411414141414004122140802015909063e415d594e7c1211127c7f494949363e414141227f4141413e7f49494941" +
  "7f090909013e414151737f0808087f00417f41002040413f017f081422417f404040407f021c027f7f0408107f3e4141413e" +
  "7f090909063e4151215e7f09192946264949493203017f01033f4040403f1f2040201f3f4038403f63140814630304780403" +
  "6159494d43007f4141410204081020004141417f04020102044040404040000307080020545478407f284444383844444428" +
  "384444287f385454541800087e090218a4a49c787f0804047800447d40002040403d007f1028440000417f40007c04780478" +
  "7c080404783844444438fc1824241818242418fc7c08040408485454542404043f44243c4040207c1c2040201c3c4030403c" +
  "44281028444c9090907c4464544c4400083641000000770000004136080002010204023c2623263c1ea1a161123a4040207a" +
  "385454555921555579412154547841215554784020545579400c1e5272123955555559395454545939555454580000457c41" +
  "0002457d420001457c40f0292429f0f0282528f07c545545002054547c547c0a097f4932494949323248484832324a484830" +
  "3a4141217a3a42402078009da0a07d39444444393d4040403d3c24ff2424487e4943662b2ffc2f2bff0929f620c0887e0903" +
  "20545479410000447d413048484a32384040227a007a0a0a727d0d19317d2629292f28262929292630484d40203808080808" +
  "08080808382f10c8acba2f102834fa00007b000008142a142222142a1408aa005500aaaa55aa55aa000000ff00101010ff00" +
  "141414ff001010ff00ff1010f010f0141414fc001414f700ff0000ff00ff1414f404fc141417101f10101f101f1414141f00" +
  "101010f0000000001f101010101f10101010f010000000ff101010101010101010ff10000000ff140000ff00ff00001f1017" +
  "0000fc04f414141710171414f404f40000ff00f714141414141414f700f7141414171410101f101f141414f4141010f010f0" +
  "00001f101f0000001f14000000fc140000f010f01010ff10ff141414ff141010101f00000000f010fffffffffff0f0f0f0f0" +
  "ffffff0000000000ffff0f0f0f0f0f38444438447c2a2a3e147e02020606027e027e0263554941633844443c04407e201e20" +
  "06027e020299a5e7a5991c2a492a1c4c7201724c304a4d4d303048784830bc625a463d3e494949007e0101017e2a2a2a2a2a" +
  "44445f444440514a444040444a51400000ff0103e080ff000008086b6b083612362436060f090f0600001818000000101000" +
  "3040ff0101001f01011e00191d1712003c3c3c3c0000000000";
export const FONT = Uint8Array.from(FONT_HEX.match(/../g), (h) => parseInt(h, 16));

/**
 * The firmware's ScreenBuffer, mono (SSD1309): its drawing calls, clipped to the screen. `texts` and `inverts` record
 * what each frame printed and inverted, `bars` the standard page's parameter bars ({pid, x, y, outline, fill}: the
 * outline's and the in-fill's widths, fill 0 for none; D215), for the tests: what the screen says, without reading
 * glyphs back.
 */
export class Screen {
  constructor(width = WIDTH, height = HEIGHT) {
    this.width = width; this.height = height;
    this.pixels = new Uint8Array(width * height / 8);
    this.cursorX = 0; this.cursorY = 0; this.textSize = 1; this.wrap = true; // the constructor's (ScreenBuffer.cpp)
    this.texts = []; this.inverts = []; this.bars = [];
  }
  clear() { this.cursorX = this.cursorY = 0; this.pixels.fill(0); this.texts = []; this.inverts = []; this.bars = []; }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return (this.pixels[(y >> 3) + x * 8] >> (y & 7)) & 1;
  }
  setPixel(x, y, c) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y >> 3) + x * 8, b = 1 << (y & 7);
    if (c === BLACK) this.pixels[i] &= ~b; else this.pixels[i] |= b;
  }
  invertPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.pixels[(y >> 3) + x * 8] ^= 1 << (y & 7);
  }
  invert(x, y, w, h) {
    this.inverts.push({ x, y, w, h });
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) this.invertPixel(i, j);
  }
  drawVerticalLine(x, y, len, c) { for (const end = y + len; y < end;) this.setPixel(x, y++, c); }
  drawHorizontalLine(x, y, len, c) { for (const end = x + len; x < end;) this.setPixel(x++, y, c); }
  fillRectangle(x, y, w, h, c) { for (let i = y; i < y + h; i++) this.drawHorizontalLine(x, i, w, c); }
  drawRectangle(x, y, w, h, c) {
    this.drawHorizontalLine(x + 1, y, w - 2, c);
    this.drawHorizontalLine(x + 1, y + h - 1, w - 2, c);
    this.drawVerticalLine(x, y, h, c);
    this.drawVerticalLine(x + w - 1, y, h, c);
  }
  setTextSize(s) { this.textSize = s > 0 ? s : 1; }
  setTextWrap(w) { this.wrap = w; }
  setCursor(x, y) { this.cursorX = x & 0xffff; this.cursorY = y & 0xffff; }
  /** print(x, y, text) or print(text): at the cursor, the cell's bottom left (drawChar) */
  print(x, y, text) {
    if (y === undefined) { text = x; } else this.setCursor(x, y);
    const s = String(text);
    this.texts.push({ x: this.cursorX, y: this.cursorY, size: this.textSize, text: s });
    for (let i = 0; i < s.length && i < 256; i++) this.write(s.charCodeAt(i) & 0xff);
  }
  write(c) {
    if (c === 10) { this.cursorY += this.textSize * 8; this.cursorX = 0; return; }
    if (c === 13) return;
    this.drawChar(this.cursorX, this.cursorY, c, this.textSize);
    this.cursorX += this.textSize * 6;
    if (this.wrap && this.cursorX > this.width - this.textSize * 6) { this.cursorY += this.textSize * 8; this.cursorX = 0; }
  }
  /** a glyph, its origin the bottom left; transparent (the firmware's text and background colours are both WHITE) */
  drawChar(x, y, ch, size) {
    y = (y - 8 * size) & 0xffff; // uint16_t, as the firmware's
    for (let i = 0; i < 5; i++) {
      let line = FONT[ch * 5 + i] || 0;
      for (let j = 0; j < 8; j++, line >>= 1) {
        if (!(line & 1)) continue;
        if (size === 1) this.setPixel(x + i, y + j, WHITE);
        else this.fillRectangle(x + i * size, y + j * size, size, size, WHITE);
      }
    }
  }
  /** how many pixels are lit */
  lit() { let n = 0; for (const b of this.pixels) for (let v = b; v; v &= v - 1) n++; return n; }
  /**
   * The lit pixels as an SVG path: one rectangle per run of lit pixels in a row, `px` the pixel's size, the screen's
   * top left at (ox, oy).
   */
  path(px, ox, oy) {
    const f = (v) => +v.toFixed(3);
    let d = "";
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!this.getPixel(x, y)) continue;
        let e = x;
        while (e + 1 < this.width && this.getPixel(e + 1, y)) e++;
        d += `M${f(ox + x * px)} ${f(oy + y * px)}h${f((e - x + 1) * px)}v${f(px)}h${f(-(e - x + 1) * px)}z`;
        x = e;
      }
    }
    return d;
  }
}

/** A parameter's name before the patch registers it: its OwlProgram id, A..H, AA..AH, BA.. (ParameterController reset). */
export function defaultName(pid) {
  return (pid >= 8 ? String.fromCharCode(64 + (pid >> 3)) : "") + String.fromCharCode(65 + (pid & 7));
}

/** The firmware's parameter count (NOF_PARAMETERS on the Genius and Magus). */
export const NOF_PARAMETERS = 40;

/** A page value 0..1 as the firmware's 0..4095. */
export const firmwareValue = (v) => Math.round(Math.min(1, Math.max(0, v || 0)) * 4095);

const clampI = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const idiv = (a, b) => Math.trunc(a / b);

/**
 * The names as the firmware keeps them: `registered` {pid: name} cut to 11 characters (names[pid][12]), else the
 * pid's id; the title cut to 10 (title[11]).
 */
export function firmwareNames(title, registered) {
  const names = [];
  for (let pid = 0; pid < NOF_PARAMETERS; pid++) names.push(registered[pid] != null ? String(registered[pid]).slice(0, 11) : defaultName(pid));
  return { title: String(title).slice(0, 10), names };
}

/** The default draw callback (Graphics.cpp defaultDrawCallback): the title at size 2, the program message under it. */
function drawTitleAndMessage(s, title, message) {
  s.setTextSize(2);
  s.print(0, 16, title);
  if (message) { s.setTextSize(1); s.setTextWrap(true); s.print(0, 26, message); s.setTextWrap(false); }
}

/**
 * The Genius (GeniusParameterController.hpp). st: {title, names[40], value(pid) 0..4095 (parameters[]: the encoder's
 * value plus its CV, when a cable drives it), select: [pid1, pid2] (the encoders' parameters), cv: [pid or -1, pid or
 * -1] (CV A and B in), user(pid) (an encoder's own value of a CV parameter, user[]), message, page: "standard" |
 * "select1" | "select2", own (a screen patch: its draw callback replaces the title and the message, docs/screen.md;
 * the page leaves them out and the build draws over the buffer, D187)}.
 */
export function drawGenius(s, st) {
  s.clear();
  if (st.page === "select1" || st.page === "select2") {
    // SelectControlPage::drawParameterNames(12, select)
    const pid = st.select[st.page === "select1" ? 0 : 1];
    let y = 12;
    s.setTextSize(1);
    for (let i = pid - 3; i < pid + 3; i++) {
      s.print(1, y, i >= 0 && i < NOF_PARAMETERS ? st.names[i] : "");
      if (pid === i) s.invert(0, y - 9, s.width, 10);
      y += 10;
    }
    return s;
  }
  // StandardPage::draw: encoder 1's parameter at 56, encoder 2's at 64, then the draw callback
  const param = (pid, y) => {
    s.setTextSize(1);
    s.print(0, y, st.names[pid]);
    y -= 7;
    const x = 64, v = st.value(pid);
    if ((st.cv || []).indexOf(pid) >= 0) {
      // a CV input's parameter (D215, issue111): the outline the encoder's own value (user[]), the in-fill the
      // parameter's (the encoder's plus the CV), so that the in-fill follows the CV: drawParameter's #else branch
      // (GeniusParameterController.hpp:385-392), with the #if 1 branch's in-fill width (value/64 - 2, :379-383),
      // the approved look with no cable (user and value the same)
      const outline = Math.max(1, Math.min(64, idiv(st.user ? st.user(pid) : v, 64))), fill = clampI(idiv(v, 64) - 2, 1, 64);
      s.drawRectangle(x, y, outline, 6, WHITE);
      s.fillRectangle(x, y + 1, fill, 4, WHITE);
      s.bars.push({ pid, x, y, outline, fill });
    } else {
      const outline = Math.max(1, Math.min(64, idiv(v, 64)));
      s.drawRectangle(x, y, outline, 6, WHITE);
      s.bars.push({ pid, x, y, outline, fill: 0 });
    }
  };
  param(st.select[0], 56);
  param(st.select[1], 64);
  // GeniusParameterController::drawTitle: size 2 unless 11 characters or more (the title has at most 10)
  if (!st.own) drawTitleAndMessage(s, st.title, st.message);
  return s;
}

/**
 * The Magus (MagusParameterController.hpp). st: {title, names[40], value(pid) 0..4095 (parameters[]: the encoder's
 * value plus its port's CV, when a cable drives it), user(pid) 0..4095 (the encoder's own value, user[]), selectedPid: [L, R, 1, 2, 3, 4], selectedBlock (0 L, 2..5 encoders 1-4), message,
 * page: "standard" | "global" | "block", own (a screen patch, as drawGenius)}.
 */
export function drawMagus(s, st) {
  s.clear();
  s.setTextWrap(false);
  const names = st.names, sel = st.selectedPid, block = st.selectedBlock;
  if (st.page === "global") {
    // SelectGlobalPage: the title, drawGlobalParameterNames
    s.setTextSize(2); s.print(0, 16, st.title);
    s.setTextSize(1);
    if (sel[0] > 0) s.print(1, 24, names[sel[0] - 1]);
    s.print(1, 24 + 10, names[sel[0]]);
    if (sel[0] < NOF_PARAMETERS - 1) s.print(1, 24 + 20, names[sel[0] + 1]);
    s.invert(0, 25, 64, 10);
  } else if (st.page === "block") {
    // SelectBlockPage: the title, drawBlockParameterNames
    s.setTextSize(2); s.print(0, 16, st.title);
    let y = 29;
    s.setTextSize(1);
    const selected = sel[block];
    let i = selected & 0x06;
    s.print(1, y, names[i]);
    if (selected === i) s.invert(0, y - 10, 64, 10);
    i += 1;
    s.print(65, y, names[i]);
    if (selected === i) s.invert(64, y - 10, 64, 10);
    y += 12;
    i += 7;
    s.print(1, y, names[i]);
    if (selected === i) s.invert(0, y - 10, 64, 10);
    i += 1;
    s.print(65, y, names[i]);
    if (selected === i) s.invert(64, y - 10, 64, 10);
  } else {
    // StandardPage: drawParameter(selectedPid[selectedBlock], 54), then the draw callback
    const pid = sel[block];
    let x = 0, y = 54;
    s.setTextSize(1);
    s.print(x, y, names[pid]);
    y -= 7; x += 64;
    // the outline the encoder's own value (user[]), the in-fill the parameter's (parameters[], the encoder's plus the
    // CV), so that the in-fill follows the CV (D215, issue111): the firmware's two swapped (drawParameter,
    // MagusParameterController.hpp:205-206), as the Genius's #else branch has them; the same with no cable
    const outline = Math.max(1, Math.min(64, idiv(st.user(pid), 64))), fill = Math.max(1, Math.min(64, idiv(st.value(pid), 64)));
    s.drawRectangle(x, y, outline, 6, WHITE);
    s.fillRectangle(x, y + 1, fill, 4, WHITE);
    s.bars.push({ pid, x, y, outline, fill });
    if (!st.own) drawTitleAndMessage(s, st.title, st.message);
  }
  // drawBlocks, on every page: drawBlockValues, then the line under the last used block
  let x = 0, y = 63 - 7, b = 2;
  for (let i = 0; i < 16; i++) {
    const w = Math.max(1, Math.min(16, idiv(st.value(i), 255)));
    if (i === sel[b]) s.fillRectangle(x, y, w, 4, WHITE);
    else s.drawRectangle(x, y, w, 4, WHITE);
    x += 16;
    if (i === 7) { x = 0; y += 3; b = 2; } else if (i & 1) b++;
  }
  x = 0;
  for (let i = 2; i < 6; i++) {
    if (block === i) s.drawHorizontalLine(x, 63 - 8, 32, WHITE);
    x += 32;
  }
  return s;
}
