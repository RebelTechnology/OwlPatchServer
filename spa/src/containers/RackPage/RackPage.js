import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { Link } from 'react-router-dom';
import { fetchPatches } from 'actions';
import { API_END_POINT } from 'constants';
import { createRack, parseRack, formatRack, DEVICES, PALETTE } from 'rack';
import workletUrl from 'rack/owl-worklet.js?url';
import styleCss from 'rack/style.css?raw';
import tablesCss from 'rack/tables.css?raw';
import rackCss from 'rack/rack.css?raw';
import { libraryCatalogue, specOf, defaultDeviceOf, DEVICE_ORDER } from './libraryCatalogue';
import { searchPatches } from './searchPatches';
import { scopeCss } from './scopeCss';
import { takeRackAdd } from './AddToRack';
import pageCss from './RackPage.css?raw';
import DevicePageTile from '../DevicePage/DevicePageTile/DevicePageTile';
import searchStyles from '../SearchInput/SearchInput.module.css';

// The Rack page (owl-gen-patches docs/rack-library.md sections 7-9, D194): several OWL devices in a
// row between a player and a speaker, each playing a library patch's web build, patched with cables. The rack is
// the rack component (spa/src/rack, createRack); this page gives it the library catalogue,
// searches the store's patch list to add patches (each on its default device, D195), and keeps the rack in its
// address (/rack#..., the component's link format), so a rack can be linked. Leaving the page for another route
// stops the rack; the page keeps its link (savedRack, in the tab's sessionStorage) and opens it again on return to
// /rack with no hash (docs/bugfixes.md). A patch page's Add to rack queues its patch (AddToRack.js) and opens
// /rack: the page opens the kept rack, then adds the patch as its search's Add does, after the rack's devices.

const SCOPE = '.owl-rack-page';
const STYLE_ID = 'owl-rack-style';
const LINK_MS = 350; // at most one address write per 350 ms while a knob turns (as web/rack.js)
const MAX_RESULTS = 30;
// a new rack, with no link: the player and the speaker; the search adds the devices
const EMPTY = { devices: [], players: [{ source: 'bass', db: 0 }], speaker: true, lfos: [], cables: [] };

/** The rack's styles, scoped to the page, put in the document once. */
function addStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = [styleCss, tablesCss, rackCss, pageCss].map((css) => scopeCss(css, SCOPE)).join('\n');
  document.head.appendChild(el);
}

const SAVED_KEY = 'owl-rack:link';
let savedLink = null; // when sessionStorage cannot be used (a private window that refuses it)

/** The rack's last link in this tab (the component's link format), or '' when none. */
export function savedRack() {
  try {
    return window.sessionStorage.getItem(SAVED_KEY) || '';
  } catch (err) {
    return savedLink || ''; // refused: the copy in memory
  }
}

/** Keep the rack's link for the next visit to /rack in this tab. */
export function saveRack(text) {
  savedLink = text;
  try { window.sessionStorage.setItem(SAVED_KEY, text); } catch (err) { /* refused: kept in memory */ }
}

const noMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

export class RackPage extends Component {
  constructor(props) {
    super(props);
    // target: the slot whose patch the search chooses ({slot, name}, from its patch menu's Search the library...,
    // owl-gen-patches D214), else null
    this.state = { term: '', added: {}, note: '', addNote: '', failed: null, target: null, hasDevices: false, introOpen: false, sections: [] };
    this.link = { timer: 0, last: 0, text: null };
    this.hashChanged = this.hashChanged.bind(this);
  }

  componentDidMount() {
    const { patches } = this.props;
    if (patches && !patches.items.length && !patches.isFetching && this.props.fetchPatches) this.props.fetchPatches();
    addStyles();
    this.catalogue = libraryCatalogue({ api: API_END_POINT, patches: () => (this.props.patches || {}).items || [] });
    try {
      this.rack = createRack(this.host, {
        catalogue: this.catalogue,
        workletUrl,
        // the device menus' order: the page's, the generic device last
        devices: DEVICE_ORDER,
        // a slot's patch menu ends with the library's search: it chooses that slot's patch
        pickPatch: (p) => this.pickFor(p),
        pickPatchText: 'Search the library…',
        media: typeof window.matchMedia === 'function' ? (q) => window.matchMedia(q) : noMedia,
      });
    } catch (err) {
      this.setState({ failed: `The rack could not start: ${err.message || err}` });
      return;
    }
    // the test hook (test/rack-browser.mjs), as web/rack.html's window.owlRack: the rack's API; removed on unmount
    window.owlRack = this.rack;
    this.rack.addEventListener('change', (e) => { this.syncDevices(); this.writeHash(!e.detail || e.detail.now !== false); });
    window.addEventListener('hashchange', this.hashChanged);
    // /rack with no hash, after the rack was left for another route: the rack as it was
    let hash = window.location.hash;
    const saved = hash.slice(1) ? '' : savedRack();
    if (saved) {
      window.history.replaceState(window.history.state, '', '#' + saved);
      hash = '#' + saved;
    }
    // a patch page's Add to rack: taken now, so that it is added once, after the rack has opened
    const queued = takeRackAdd();
    this.syncDevices();
    this.opened = this.openLink(hash).then(() => {
      this.loaded = true;
      this.syncDevices();
      if (queued && this.rack) return this.addQueued(queued);
      return null;
    });
  }

  /** Whether the rack has devices: the library's search is shown only while it has none, or to choose a patch.
   * Also what each patch's section below the rack shows. */
  syncDevices() {
    if (!this.rack) return;
    const hasDevices = this.rack.slots().some((s) => s.kind === 'device');
    if (hasDevices !== this.state.hasDevices) this.setState({ hasDevices });
    // every patch's assignments below the rack; kept as they are while only values change
    const sections = this.rack.assignments();
    const key = JSON.stringify(sections);
    if (key !== this.sectionsKey) { this.sectionsKey = key; this.setState({ sections }); }
  }

  componentDidUpdate(prevProps, prevState) {
    // a patch menu's Search the library... shows the box (when it was hidden) and goes to it
    if (this.state.target && !prevState.target && this.searchEl) this.searchEl.focus();
  }

  /** Add the patch a patch page queued, as the search's Add; the page says what became of it. */
  addQueued(patch) {
    this.setState({ addNote: `Adding ${patch.name || patch.seoName}...` });
    return this.addPatch(patch).then((m) => {
      if (this.rack && m) this.setState({ addNote: `${patch.name || patch.seoName}: ${m.text}.` });
    });
  }

  componentWillUnmount() {
    window.removeEventListener('hashchange', this.hashChanged);
    if (this.link.timer) clearTimeout(this.link.timer);
    // the rack as it is now (a knob's last turn may not be written yet); not before its first load is done, which
    // would keep a half-built rack
    if (this.rack && this.loaded) saveRack(formatRack(this.rack.state(), DEVICES));
    if (this.rack && window.owlRack === this.rack) delete window.owlRack;
    if (this.rack) this.rack.destroy();
    this.rack = null;
  }

  /** Write the rack into the address's hash, now or within LINK_MS. */
  writeHash(now) {
    if (!this.rack) return;
    const link = this.link;
    if (link.timer) { if (!now) return; clearTimeout(link.timer); link.timer = 0; }
    const wait = now ? 0 : Math.max(0, link.last + LINK_MS - Date.now());
    const write = () => {
      link.timer = 0;
      if (!this.rack) return;
      link.last = Date.now();
      link.text = formatRack(this.rack.state(), DEVICES);
      saveRack(link.text);
      // keep the router's history state (react-router keys its entries by it)
      if (window.location.hash.slice(1) !== link.text) window.history.replaceState(window.history.state, '', '#' + link.text);
    };
    if (!wait) write(); else link.timer = setTimeout(write, wait);
  }

  /** Open a link (the address's hash): its patches described from the library; the notice says what was left out. */
  openLink(hash) {
    const text = (hash || '').replace(/^#/, '');
    if (!text) {
      // the player patched to the speaker, so that the first device added goes between them
      return this.rack.load(EMPTY).then(() => {
        const row = this.rack.slots(), player = row.find((x) => x.kind === 'player'), speaker = row.find((x) => x.kind === 'speaker');
        if (player && speaker) for (const ch of ['L', 'R']) this.rack.connect({ slot: player.slot, jack: `out${ch}` }, { slot: speaker.slot, jack: `in${ch}` });
        this.writeHash(true);
      }).catch((err) => this.setState({ note: String(err.message || err) }));
    }
    const p = parseRack(text, { colors: PALETTE.length });
    this.link.text = text;
    return this.rack.load(p.state, { notes: p.notes }).then(
      (notes) => this.setState({ note: notes && notes.length ? `This link: ${notes.join('; ')}.` : '' }),
      (err) => this.setState({ note: `This link could not be opened: ${err.message || err}` }));
  }

  hashChanged() {
    if (!this.rack || window.location.hash.slice(1) === this.link.text) return;
    this.openLink(window.location.hash);
  }

  /**
   * Add a library patch: described, then added on its default device; refused when it has no web build. Its
   * outcome ({ text, off }) is shown by its search result, and is the promise's value.
   */
  addPatch(patch) {
    const id = patch._id, ref = { library: id, seoName: patch.seoName };
    const mark = (what) => { if (this.rack) this.setState((s) => ({ added: { ...s.added, [id]: what } })); return what; };
    mark({ busy: true, text: 'Adding...' });
    return this.catalogue.details(ref)
      .then((details) => {
        if (!details.jsAvailable) return mark({ off: true, text: 'No web build' });
        const device = defaultDeviceOf(specOf(details));
        if (!this.rack) return null;
        return this.rack.addDevice({ device, patch: ref }).then(() => mark({ text: `Added on the ${device}` }));
      })
      .catch((err) => mark({ text: String(err.message || err) }));
  }

  /** A slot's patch menu asked for the library's search: its results load on that slot until one does or Cancel. */
  pickFor(p) {
    this.setState({ target: { slot: p.slot, name: p.name } });
    if (this.searchEl) this.searchEl.focus();
  }

  /** Load a library patch on the target slot in place (owl-gen-patches D214: its device, cables and the values its
   * parameters share kept); refused when it has no web build. */
  loadOn(patch) {
    const { target } = this.state;
    if (!target || !this.rack) return null;
    const id = patch._id, ref = { library: id, seoName: patch.seoName };
    const mark = (what) => this.setState((s) => ({ added: { ...s.added, [id]: what } }));
    mark({ busy: true, text: 'Loading...' });
    return this.catalogue.details(ref)
      .then((details) => {
        if (!details.jsAvailable) { mark({ off: true, text: 'No web build' }); return null; }
        return this.rack.setPatch(target.slot, ref).then((done) => {
          if (!done) { mark({ text: `Refused on the ${target.name}` }); return; }
          mark({ text: `Loaded on the ${target.name}` });
          this.setState({ target: null });
        });
      })
      .catch((err) => mark({ text: String(err.message || err) }));
  }

  render() {
    const { patches, currentUser } = this.props;
    const { term, added, note, addNote, failed, target, hasDevices, introOpen, sections } = this.state;
    const showSearch = !hasDevices || !!target;
    const all = (patches && patches.items) || [];
    const found = searchPatches(all, term, currentUser);
    const shown = found.slice(0, MAX_RESULTS);
    return (
      <div className="wrapper flexbox">
        <div className="content-container">
          <div className="owl-rack-page" id="rack-page">
            {/* the library's tile, as the device page's Device Status */}
            <div className="rack-title-tile">
              <DevicePageTile title="Rack">
                <button type="button" className="rack-intro-toggle" aria-expanded={introOpen} aria-controls="rack-intro"
                  onClick={() => this.setState((st) => ({ introOpen: !st.introOpen }))}>
                  {introOpen ? 'Hide instructions' : 'Show instructions'}
                </button>
                <p className="rack-intro" id="rack-intro" hidden={!introOpen}>
                  Several OWL devices in a row, each playing a patch from the library in the browser, patched together
                  with cables (audio, CV and gates). Search the library, add patches (each on an OWL Modular; change it
                  in the module&apos;s device menu), press <b>Play</b> and turn their knobs.
                  To change a module&apos;s patch, choose <b>Search the library…</b> in its patch menu, then <b>Load</b> a
                  result on it: its cables and the knobs the new patch shares stay.{' '}
                  <b>+ Add device</b> adds a device with no patch, passing its inputs to its outputs, until you choose
                  one in its patch menu. The address keeps the rack, so it can be linked.
                </p>
              </DevicePageTile>
            </div>
            {/* the library's search box (SearchInput) and its counter (#patch-counter) */}
            {showSearch && (<div className={`rack-search ${searchStyles['search-input']}`} role="search">
              <input type="text" value={term} placeholder="Search the library" aria-label="Search the library: name, tag or author"
                ref={(el) => { this.searchEl = el; }} onChange={(e) => this.setState({ term: e.target.value })} />
              <span className="note">
                {term ? `${found.length} patch${found.length === 1 ? '' : 'es'}${found.length > shown.length ? `, the first ${shown.length} shown` : ''}`
                  : patches && patches.isFetching ? 'Loading the library...' : `${all.length} patches in the library`}
              </span>
            </div>)}
            {target ? (
              <p className="note rack-pick" data-pick-slot={target.slot}>
                Choosing a patch for the {target.name}: search the library and press <b>Load on the {target.name}</b>.{' '}
                <button type="button" data-act="pick-cancel" onClick={() => this.setState({ target: null })}>Cancel</button>
              </p>
            ) : null}
            {showSearch && shown.length > 0 && (
              <ul className="rack-results">
                {shown.map((p) => {
                  const a = added[p._id];
                  return (
                    <li key={p._id} data-seo-name={p.seoName}>
                      <span className="rack-result-name">{p.name}</span>
                      {p.author && p.author.name ? <span className="note"> by {p.author.name}</span> : null}
                      <button type="button" disabled={!!(a && (a.busy || a.off)) || !this.rack}
                        onClick={() => this.addPatch(p)}>Add</button>
                      {target ? (
                        <button type="button" data-act="load" disabled={!!(a && (a.busy || a.off))}
                          onClick={() => this.loadOn(p)}>Load on the {target.name}</button>
                      ) : null}
                      {a ? <span className={a.off ? 'note warn' : 'note'}>{a.text}</span> : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {note ? <p className="note rack-link-note">{note}</p> : null}
            {addNote ? <p className="note rack-add-note">{addNote}</p> : null}
            {failed ? <p className="note warn">{failed}</p> : null}
            <div className="rack-host" ref={(el) => { this.host = el; }} />
            {sections.map((sec) => (
              <section key={sec.slot} className="rack-patch" data-slot={sec.slot} aria-label={`${sec.name}: ${sec.title}`}>
                <h2>
                  {sec.ref && sec.ref.seoName
                    ? <Link to={`/patch/${encodeURIComponent(sec.ref.seoName)}`}>{sec.title}</Link>
                    : sec.title}
                  <span className="note"> on the {sec.name}</span>
                </h2>
                {[['Parameter', 'Control on this device', sec.parameters], ['Button input', 'Control on this device', sec.buttons],
                  ['Output', 'Jack on this device', sec.outputs]].filter(([, , rows]) => rows.length).map(([what, where, rows]) => (
                  <table key={what} className="mapping rack-assignments">
                    <thead><tr><th>{what}</th><th>OwlProgram id</th><th>{where}</th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className={/^none/.test(r.control) ? 'none' : undefined}><td>{r.name}</td><td>{r.id}</td><td>{r.control}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ))}
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }
}

RackPage.propTypes = {
  patches: PropTypes.object,
  currentUser: PropTypes.object,
  fetchPatches: PropTypes.func,
};

const mapStateToProps = ({ patches, currentUser }) => ({ patches, currentUser });

export default connect(mapStateToProps, { fetchPatches })(RackPage);
