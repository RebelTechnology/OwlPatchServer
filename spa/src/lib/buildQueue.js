import { apiRequest } from 'utils';

// Asks the API for a patch's build on a platform and waits for it (docs/api.md, "On-demand OWL3 build").
//
// GET /builds/:id?platform=OWL3 answers 200 with the file when it exists. For a signed-in user with no
// build it queues a compile and answers 202 with the job and Retry-After; this polls
// GET /builds/:id/status every Retry-After seconds until the state is `ready` and resolves. A failed job
// rejects with the failure message (error.code 'failed'); a build that does not exist and cannot be
// queued rejects with error.code 'unavailable'. `onState(job)` is called with each job state
// ({ state: 'queued'|'compiling'|'waiting', attempts, message }).

const DEFAULT_RETRY_SECONDS = 10;
const MAX_WAIT_MS = 30 * 60 * 1000;

const fail = (code, message) => Object.assign(new Error(message), { code });

const retrySeconds = response => {
  const n = parseInt(response.headers && response.headers.get && response.headers.get('Retry-After'), 10);
  return n > 0 ? Math.min(n, 60) : DEFAULT_RETRY_SECONDS;
};

const readJson = response => response.json().catch(() => ({}));

export const buildUrl = (patchId, platform) =>
  '/builds/' + encodeURIComponent(patchId) + '?format=sysex&platform=' + platform + '&download=0';

export const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function waitForBuild(patchId, platform, { onState, request = apiRequest, sleep = defaultSleep, maxWaitMs = MAX_WAIT_MS } = {}) {
  const notify = job => { if (onState && job) onState(job); };
  const started = Date.now();

  // The build itself, or the job that makes it.
  const ask = () => request(buildUrl(patchId, platform)).then(response => {
    if (response.status === 200) {
      if (response.body && response.body.cancel) response.body.cancel();
      return { ready: true };
    }
    return readJson(response).then(json => {
      if (response.status === 202) return { job: json.build, seconds: retrySeconds(response) };
      if (json.build && json.build.state === 'failed') {
        throw fail('failed', json.message || 'The ' + platform + ' build failed.');
      }
      throw fail('unavailable', json.message || 'There is no ' + platform + ' build of this patch.');
    });
  });

  const poll = seconds => {
    if (Date.now() - started > maxWaitMs) return Promise.reject(fail('failed', 'The ' + platform + ' build is taking too long.'));
    return sleep(seconds * 1000)
      .then(() => request('/builds/' + encodeURIComponent(patchId) + '/status?platform=' + platform))
      .then(response => readJson(response).then(json => {
        if (response.status >= 400) throw fail('unavailable', json.message || 'The build status is not available.');
        const next = response.headers && response.headers.get && response.headers.get('Retry-After') ? retrySeconds(response) : seconds;
        if (json.state === 'ready') return null;
        if (json.state === 'failed') throw fail('failed', json.message || 'The ' + platform + ' build failed.');
        // `none`: the job is gone; asking again says why (finished, cooling down after a failure) or queues it.
        if (json.state === 'none') return ask().then(step, e => { throw e; });
        notify(json);
        return poll(next);
      }));
  };

  const step = answer => {
    if (answer.ready) return null;
    notify(answer.job || { state: 'queued' });
    return poll(answer.seconds);
  };

  return ask().then(step);
}
