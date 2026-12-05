import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import Modal from 'react-modal';
import { createNewPdPatch, NAME_MAX } from './createNewPdPatch';

// The "New Pd patch" entry (B24 L4): a tile next to "Create patch" in My Patches and a small dialog that asks
// for the name, creates the patch and opens it in the editor. Signed-out users do not see it.
export default function NewPdPatch({ hostFactory, fetchImpl }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const loggedIn = useSelector((state) => !!(state.currentUser && state.currentUser.loggedIn));
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');

  if (!loggedIn) {
    return null;
  }

  const close = () => {
    if (!busy) {
      setOpen(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    setFieldError('');
    setError('');
    try {
      const made = await dispatch(createNewPdPatch(name, { hostFactory, fetchImpl }));
      setOpen(false);
      setName('');
      setBusy(false);
      navigate(made.path);
    } catch (e) {
      setBusy(false);
      if (e && e.field === 'name') {
        setFieldError(e.message);
      } else {
        setError((e && e.message) || 'The patch could not be created.');
      }
    }
  };

  return (
    <>
      <button
        type="button"
        className="patch-tile patch-tile-new new-pd-patch-tile"
        onClick={() => {
          setFieldError('');
          setError('');
          setOpen(true);
        }}
      >
        <div className="patch-title-controls patch-title-controls-new">
          <span className="patch-title">New Pd patch</span>
        </div>
        <div className="patch-baseline"></div>
      </button>
      <Modal
        isOpen={open}
        contentLabel="New Pd patch"
        onRequestClose={close}
        ariaHideApp={false}
        style={{
          overlay: { zIndex: 9999 },
          content: { top: '50%', left: '50%', right: 'auto', bottom: 'auto', marginRight: '-50%', transform: 'translate(-50%, -50%)' },
        }}
      >
        <form className="modal-dialog new-pd-patch-dialog" onSubmit={submit} noValidate>
          <h1 className="dialog-header">New Pd patch</h1>
          <div className="dialog-body">
            <label htmlFor="new-pd-patch-name">Name</label>
            <input
              id="new-pd-patch-name"
              type="text"
              value={name}
              maxLength={NAME_MAX}
              autoFocus
              aria-invalid={fieldError ? 'true' : 'false'}
              onChange={(e) => {
                setName(e.target.value);
                setFieldError('');
              }}
            />
            {fieldError && <p className="new-pd-patch-field-error error" role="alert">{fieldError}</p>}
            {error && <p className="new-pd-patch-error error" role="alert">{error}</p>}
          </div>
          <div className="dialog-footer">
            <button type="submit" className="btn-large" disabled={busy}>{busy ? 'Creating…' : 'Create'}</button>
            <button type="button" className="btn-large" onClick={close} disabled={busy}>Cancel</button>
          </div>
        </form>
      </Modal>
    </>
  );
}
