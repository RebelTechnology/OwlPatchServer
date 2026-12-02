import { RunController, createRunCompiler, loadPlayer } from '@pd-editor/run';

// Run mode (B24 L2): the run controller of @pd-editor/run over one session's files. The compiler is the
// in-browser pdlang, whose artefact the site serves at /pdlang/ (an absolute path: the editor's page is
// /patch/<name>/editor, so the package's default would look under /patch/). Signed-in users may fall back
// to the compile proxy (`online`, D30); a signed-out visitor compiles in the browser only, since an
// anonymous online compile would be a public endpoint (D9). The player, the Worker and pdlang load on
// the first Run (the package imports them lazily, D12). No React here.
export const PDLANG_INDEX_URL = '/pdlang/version.json';

// `{ source, online, signedIn, say, print }` -> `{ controller, chooser, setSignedIn(), dispose() }`.
// The panel takes another one as a prop, so its tests use a fake controller.
export function createRun({ source, online, signedIn, say, print }) {
  const compiler = createRunCompiler({
    online,
    indexUrl: PDLANG_INDEX_URL,
    choice: signedIn ? 'auto' : 'in-browser',
    say: (level, text) => say(level, text),
  });
  const controller = new RunController({
    source,
    compiler,
    chooser: compiler,
    createPlayer: loadPlayer,
    say,
    print,
  });
  return {
    controller,
    chooser: compiler,
    setSignedIn: (value) => compiler.setChoice(value ? 'auto' : 'in-browser'),
    dispose: () => {
      controller.dispose();
      compiler.dispose();
    },
  };
}
