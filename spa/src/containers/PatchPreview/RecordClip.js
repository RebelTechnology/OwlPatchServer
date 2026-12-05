import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { createClipRecorder, recordingIsAvailable, MAX_CLIP_SECONDS } from 'lib/clipRecorder';
import { keepPreviewAudio } from 'actions/previewAudio';

// The file name of a saved clip: the patch's name and the extension of what the browser recorded.
export const clipFileName = (base, blob) => {
  const type = (blob && blob.type) || '';
  const ext = /ogg/.test(type) ? 'ogg' : /mp4|aac/.test(type) ? 'm4a' : 'webm';
  return (base || 'patch') + '-clip.' + ext;
};

// Writes the clip to a file by downloading it.
export const downloadClip = ({ url, name }) => {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// RECORD on the Play tab (DEL15): records the emulator's output as it is (input and knobs included), up to
// MAX_CLIP_SECONDS. While recording it offers Save, which ends the recording and writes the clip to a file, and
// Discard, which drops it. Nothing is kept or uploaded without Save. The patch's author or an admin can then keep the
// saved clip as the patch's preview; anybody else can save and listen only. Needs the sound to be on, and is off
// while comparing.
export const RecordClip = ({
  instance, soundOn, comparing, canKeep, patchId, fileBase, onKept,
  keep = keepPreviewAudio, save = downloadClip, Recorder, maxSeconds = MAX_CLIP_SECONDS
}) => {
  const [clip, setClip] = useState({ status: 'idle', seconds: 0, blob: null, url: '', capped: false, message: '' });
  const [keeping, setKeeping] = useState(null); // null, 'sending', { ok, message }
  const [saved, setSaved] = useState(null); // the file name once the clip is saved
  const wantSave = useRef(false);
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
  // Stopping the sound, or starting a compare, ends a recording and throws it away: it would be silence or both patches.
  const off = !soundOn || !!comparing;
  useEffect(() => { if (off && clip.status === 'recording') recorder.current.abort(); }, [off, clip.status]);

  // Save was pressed while recording: the file is written once the recorder has delivered the clip.
  useEffect(() => {
    if (wantSave.current && clip.status === 'recorded') {
      wantSave.current = false;
      writeFile();
    } else if (wantSave.current && clip.status !== 'recording') {
      wantSave.current = false;
    }
  });

  const writeFile = () => {
    const name = clipFileName(fileBase, clip.blob);
    save({ url: clip.url, blob: clip.blob, name });
    setSaved(name);
  };

  const recording = clip.status === 'recording';
  const start = () => { setKeeping(null); setSaved(null); wantSave.current = false; recorder.current.start(); };
  const saveClip = () => {
    if (recording) { wantSave.current = true; recorder.current.stop(); } else writeFile();
  };
  const discard = () => { wantSave.current = false; setKeeping(null); setSaved(null); recorder.current.discard(); };
  const keepClip = () => {
    setKeeping('sending');
    keep(patchId, clip.blob).then(answer => {
      setKeeping(answer.ok ? { ok: true, message: 'Saved as the preview of this patch.' } : { ok: false, message: answer.message });
      if (answer.ok && onKept) onKept(answer.previewAudioUrl);
    });
  };

  return (
    <div className={'record-clip' + (recording ? ' recording' : '')}>
      <button className="record-start" aria-pressed={recording} disabled={off || !available || recording} onClick={start}>RECORD</button>
      { recording && <button className="record-save" onClick={saveClip}>Save</button> }
      { recording && <button className="record-discard" onClick={discard}>Discard</button> }
      { recording && (
        <span className="record-state" role="status">
          <span className="record-dot" aria-hidden="true" /> Recording {clip.seconds} s of {maxSeconds} s
        </span>
      )}
      { !available && <span className="record-message">This browser cannot record audio.</span> }
      { available && !soundOn && clip.status !== 'recording' && <span className="record-message">Turn SOUND on to record.</span> }
      { available && soundOn && comparing && <span className="record-message">RECORD is off while comparing.</span> }
      { clip.status === 'error' && <span className="record-message error">{clip.message}</span> }
      { clip.status === 'recorded' && (
        <div className="record-result">
          { clip.capped && <span className="record-message">Stopped at the {maxSeconds} s limit.</span> }
          { !saved && <button className="record-save" onClick={saveClip}>Save</button> }
          { !saved && <button className="record-discard" onClick={discard}>Discard</button> }
          { saved && <span className="record-message ok record-saved">Saved as {saved}.</span> }
          { saved && <audio className="record-audio" controls src={clip.url} /> }
          { saved && canKeep && (
            <button className="record-keep" disabled={keeping === 'sending'} onClick={keepClip}>Keep as preview</button>
          )}
          { saved && <button className="record-close" onClick={discard}>Close</button> }
          { keeping && keeping !== 'sending' && <span className={'record-message ' + (keeping.ok ? 'ok' : 'error')}>{keeping.message}</span> }
        </div>
      )}
    </div>
  );
};

RecordClip.propTypes = {
  instance: PropTypes.object,
  soundOn: PropTypes.bool,
  comparing: PropTypes.bool,
  canKeep: PropTypes.bool,
  fileBase: PropTypes.string,
  patchId: PropTypes.string,
  onKept: PropTypes.func,
  keep: PropTypes.func,
  save: PropTypes.func,
  Recorder: PropTypes.func,
  maxSeconds: PropTypes.number
};

export default RecordClip;
