import React, { useEffect } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { prepareDeviceBuild } from 'actions';
import { devicePlatform } from 'lib/devicePlatform';

const DETAIL = {
  queued: 'waiting in the queue',
  compiling: 'compiling',
  waiting: 'waiting for the compiler to be free'
};

// What the Play tab says about the build the connected device needs. Nothing, unless it is made on demand.
export const BuildStatusView = ({ platform, entry }) => {
  if (!entry) return null;
  if (entry.state === 'compiling') {
    return (
      <div className="build-status compiling">
        Compiling this patch for {platform} ({DETAIL[entry.detail] || 'compiling'}) ...
        <i className="loading-spinner"></i>
      </div>
    );
  }
  if (entry.state === 'ready') {
    return <div className="build-status ready">The {platform} build is ready.</div>;
  }
  if (entry.state === 'failed') {
    return <div className="build-status failed">The {platform} build failed: {entry.message}</div>;
  }
  return <div className="build-status unavailable">{entry.message}</div>;
};

BuildStatusView.propTypes = {
  platform: PropTypes.string,
  entry: PropTypes.object
};

// A signed-in user with an OWL3 device connected and a patch with no OWL3 build starts the compile here;
// anonymous users see nothing and never queue one.
export const BuildStatus = ({ patch, owlState, loggedIn, deviceBuild, prepareDeviceBuild }) => {
  const platform = devicePlatform(owlState);
  const entry = patch && platform ? deviceBuild[patch._id + ':' + platform] : null;
  const needsBuild = !!patch && platform === 'OWL3' && !(patch.builds && patch.builds.OWL3);

  useEffect(() => {
    if (loggedIn && needsBuild && !entry) prepareDeviceBuild(patch, platform).catch(() => {});
  }, [loggedIn, needsBuild, !!entry, patch && patch._id, platform]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!loggedIn || !needsBuild) return null;
  return <BuildStatusView platform={platform} entry={entry} />;
};

const mapStateToProps = ({ owlState, currentUser, deviceBuild }) => ({
  owlState, deviceBuild, loggedIn: !!(currentUser && currentUser.loggedIn)
});

export default connect(mapStateToProps, { prepareDeviceBuild })(BuildStatus);
