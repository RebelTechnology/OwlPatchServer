import { apiRequest } from 'utils';

// Device runs (POST /runs, GET /runs/:patchId; docs/api.md). Each resolves to { ok: true, ... } or
// { ok: false, message }; none throws, so a failure never breaks the page.
const call = (path, options, pick) =>
  apiRequest(path, options)
    .then(response => response.json().then(json => {
      if (response.status >= 400 || json.success === false) {
        return { ok: false, message: json.message || 'The request failed.' };
      }
      return Object.assign({ ok: true }, pick(json));
    }))
    .catch(() => ({ ok: false, message: 'The request failed.' }));

// The reports of a patch: { runs, changes }.
export const fetchRuns = patchId => call('/runs/' + encodeURIComponent(patchId), {},
  json => ({ runs: json.result.runs || [], changes: json.result.changes || [] }));

// Reports that a patch works or fails on a device. `run` is { patchId, platform, device, firmware?, cpu?, mem?,
// result, note? }; the server adds the compiler and the time.
export const postRun = run => call('/runs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(run)
}, json => ({ run: json.result }));
