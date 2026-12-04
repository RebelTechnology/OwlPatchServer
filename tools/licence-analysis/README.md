# Licence analysis

A one-off tool (DEL18, "Patch licence"). It reads the patch records, each patch's source files, description and
GitHub links, and proposes a licence for each patch with the evidence, for the operator to review. It only reads:
it has no database or network code, and writes one report file. Nothing is written to the data until the operator
approves a licence.

```sh
node tools/licence-analysis/analyse.js \
  --input migrate-source/dump/patches.json \
  --files migrate-source/patch-files \
  --github github-licences.json \
  --out build/licences.csv
```

Needs only Node (no packages).

## Options

- `--input PATH` (repeatable): the patch records. A mongodump `patches.bson`, a mongoexport `patches.json` (lines or
  an array), an API response (`{"result": ...}`), or a directory of such files, searched recursively (the fixtures
  in `test/fixtures/api` work).
- `--files DIR`: the patch source files, as in the migration's source (`patch-files/<patchId>/<name>`, the API's
  `UPLOAD_PATH`). Each `github` entry of the form `/api/patch/<id>/files/<name>` or
  `.../wp-content/uploads/patch-files/<dir>/<name>` is looked up there (also under the sanitised name, and in the
  patch's own directory). Files that are missing, binary or over 2 MB are skipped and noted. Without `--files`
  only the description is analysed.
- `--github FILE`: pre-fetched GitHub data, `{ "owner/repo": { "license": { "spdx_id": "MIT" } } }` (what
  `GET /repos/<owner>/<repo>` returns, keyed by repository). The tool never fetches it; `NOASSERTION` and `OTHER`
  are ignored.
- `--out FILE`, `--format csv|json`: the report. CSV or JSON by extension; JSON on stdout without `--out`.

## What it detects

In source files, and (as weaker evidence) in the description and instructions:

- `SPDX-License-Identifier:` lines (deprecated ids such as `GPL-3.0+` become `GPL-3.0-or-later`; an expression such
  as `MIT OR Apache-2.0` is kept whole).
- Licence text and names: GPL, LGPL and AGPL (with version and "or later"), MIT, ISC, zlib, BSD 2/3/4-clause,
  Apache 2.0, MPL, Boost, Unlicense, WTFPL, CC0 and the Creative Commons Attribution variants (BY, BY-SA, BY-NC,
  BY-ND, BY-NC-SA, BY-NC-ND, with version).
- GitHub licence metadata, when given.

A licence whose version or variant is not stated is not guessed: it is reported as
`LicenseRef-<family>-unspecified` (for example `LicenseRef-GPL-unspecified`).

## The report

One row per patch: `patch_id`, `name`, `proposed_licence` (an SPDX id, or `unknown`), `confidence`, `conflict`,
`candidates`, `evidence` and `notes` (JSON: `patchId`, `proposedLicence`, ..., `evidence` as a list of
`{licence, source, file, line, quote}`).

- One licence found: that licence. Confidence `high` when a source file has the SPDX tag or the licence text,
  `medium` for GitHub metadata or a description that speaks of the licence ("released under ...", "licence"), `low`
  for a bare name in the description.
- Two or more different licences (in two files, or the description against the source): `unknown`, confidence
  `low`, `conflict` yes, and all of them under `candidates` with their evidence. The operator decides.
- No evidence: `unknown`, confidence `none`. The default is never GPL; the editor field's default (GPL v3) is a
  different thing, applied when an author saves a patch.

Third-party code in a patch (a library header with its own licence) shows up as a conflict, which is what the
operator should look at.

## Tests

`node --test tools/licence-analysis/test/*.test.js`; `ci/quick.d/15-licence-analysis.sh` runs them and the tool
over the fixtures.
