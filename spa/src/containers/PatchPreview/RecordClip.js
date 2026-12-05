import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { createClipRecorder, recordingIsAvailable, MAX_CLIP_SECONDS } from 'lib/clipRecorder';
import { keepPreviewAudio } from 'actions/previewAudio';

// RECORD on the Play tab (DEL15): records the emulator's output as it is (input and knobs included), up to
// MAX_CLIP_SECONDS, and plays the result back. The patch's author or an admin can keep the clip as the patch's
// preview; anybody else can record and listen only. Needs the sound to be on.
export const RecordClip = ({ instance, soundOn, canKeep, patchId, onKept, keep = keepPreviewAudio, Recorder, maxSeconds = MAX_CLIP_SECONDS }) => {
  const [clip, setClip] = useState({ status: 'idle', seconds: 0, blob: null, url: '', capped: false, message: '' });
  const [keeping, setKeeping] = useState(null); // null, 'sending', { ok, message }
  const recorder = useRef(null);
  const instanceRef = useRef(instance);
  instanceRef.current = instance;
  const available = Recorder ? true : recordingIsAvailable();

  if (!recorder.current) {
    recorder.current = createClipRecorder({
      openStream: () => instanceRef.current.createRecordingStream(),
      onChange: setClip, maxSeconds, Recorder: Recorder || (typeof MediaRecorder !== 'undefined' ? MediaRecorder : null)
    });
  }
  useEffect(() => () => recorder.current.dispose(), []);
  // Stopping the sound ends a recording and throws it away: it would be silence.
  useEffect(() => { if (!soundOn && clip.status === 'recording') recorder.current.abort(); }, [soundOn, clip.status]);

  const recording = clip.status === 'recording';
  const start = () => { setKeeping(null); recorder.current.start(); };
  const keepClip = () => {
    setKeeping('sending');
    keep(patchId, clip.blob).then(answer => {
      setKeeping(answer.ok ? { ok: true, message: 'Saved as the preview of this patch.' } : { ok: false, message: answer.message });
      if (answer.ok && onKept) onKept(answer.previewAudioUrl);
    });
  };

  return (
    <div className={'record-clip' + (recording ? ' recording' : '')}>
      { !recording && (
        <button className="record-start" disabled={!soundOn || !available} onClick={start}>RECORD</button>
      )}
      { recording && <button className="record-stop" onClick={() => recorder.current.stop()}>Stop recording</button> }
      { recording && (
        <span className="record-state" role="status">
          <span className="record-dot" aria-hidden="true" /> Recording {clip.seconds} s of {maxSeconds} s
        </span>
      )}
      { !available && <span className="record-message">This browser cannot record audio.</span> }
      { available && !soundOn && clip.status !== 'recording' && <span className="record-message">Turn SOUND on to record.</span> }
      { clip.status === 'error' && <span className="record-message error">{clip.message}</span> }
      { clip.status === 'recorded' && (
        <div className="record-result">
          <audio className="record-audio" controls src={clip.url} />
          { clip.capped && <span className="record-message">Stopped at the {maxSeconds} s limit.</span> }
          { canKeep && (
            <button className="record-keep" disabled={keeping === 'sending'} onClick={keepClip}>Keep as preview</button>
          )}
          <button className="record-discard" onClick={() => { setKeeping(null); recorder.current.discard(); }}>Discard</button>
          { keeping && keeping !== 'sending' && <span className={'record-message ' + (keeping.ok ? 'ok' : 'error')}>{keeping.message}</span> }
        </div>
      )}
    </div>
  );
};

RecordClip.propTypes = {
  instance: PropTypes.object,
  soundOn: PropTypes.bool,
  canKeep: PropTypes.bool,
  patchId: PropTypes.string,
  onKept: PropTypes.func,
  keep: PropTypes.func,
  Recorder: PropTypes.func,
  maxSeconds: PropTypes.number
};

export default RecordClip;
