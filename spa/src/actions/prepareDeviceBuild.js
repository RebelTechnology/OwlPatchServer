import { waitForBuild } from 'lib/buildQueue';

// Builds in progress, so that a second request for the same patch and platform joins the first.
const pending = new Map();

export const hasBuild = (patch, platform) =>
  platform !== 'OWL3' || !!(patch && patch.builds && patch.builds[platform]);

// Make sure the build a device needs exists. Only OWL3 builds are made on demand, and only for a
// signed-in user (the API never queues for anonymous requests, and neither does this). Resolves when the
// file can be downloaded; rejects with the failure message when it cannot.
const prepareDeviceBuild = (patch, platform, options = {}) => (dispatch, getState) => {
  if (!patch || hasBuild(patch, platform)) return Promise.resolve();
  const { currentUser } = getState();
  if (!(currentUser && currentUser.loggedIn)) return Promise.resolve();

  const key = patch._id + ':' + platform;
  if (pending.has(key)) return pending.get(key);

  const record = (state, extra) => dispatch({ type: 'DEVICE_BUILD_STATE', patchId: patch._id, platform, state, ...extra });
  record('compiling', { detail: 'queued' });

  const promise = waitForBuild(patch._id, platform, {
    ...options,
    onState: job => record('compiling', { detail: job.state, message: job.message })
  }).then(() => {
    record('ready');
  }, err => {
    record(err.code === 'failed' ? 'failed' : 'unavailable', { message: err.message });
    throw err;
  }).finally(() => pending.delete(key));

  pending.set(key, promise);
  return promise;
};

export default prepareDeviceBuild;
