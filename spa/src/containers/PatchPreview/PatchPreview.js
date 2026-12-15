import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { PatchParameters, OwlControl, MidiKeyboard, PlayDisplays } from 'containers';
import { webAudio } from 'lib';
import * as owl from 'lib/owlCmd';
import { parseShareParams, parseCompareParams, buildShareUrl, sendAllParameters, shareableParameters } from 'lib/shareLink';
import * as webMidi from 'lib/webMidiInput';
import PlayButtons from './PlayButtons';
import MyDevices from './MyDevices';
import BuildStatus from './BuildStatus';
import RecordClip from './RecordClip';
import RackButton from './RackButton';
import Compare from './Compare';
import ReportRun from './ReportRun';
import TargetDevicePicker from './TargetDevicePicker';
import classNames from 'classnames';
import { audioFileInput, neighbourInput, startInput } from './audioInputs';
import MiniPlayer from './MiniPlayer';
import MinusButton from 'components/MinusButton/MinusButton';
import { modeIconStyle } from 'components/MinusButton/sideIconStyle';
import { MINIMISE_LABEL, RESTORE_LABEL } from '../PlayDisplays/PlayDisplays';
import {
  fetchPatchJavaScriptFile,
  setWebAudioPatch,
  setPatchPlaying,
  resetWebAudioPatch,
  connectToOwl,
} from 'actions';

export const PRESS_SOUND = 'Press SOUND to play';

class PatchPreview extends Component {
  constructor(props){
    super(props);
    // A shared link carries knob values and an audio input. They are applied to the page; sound and MIDI stay
    // off until the user enables them.
    const shared = parseShareParams(typeof window !== 'undefined' ? window.location.search : '', null);
    this.pendingInput = startInput(shared.input) === shared.input;
    // Whether an input was chosen (by the link or the user): the first loop, untouched, is no input in a share link.
    this.inputChosen = this.pendingInput;
    // ... and maybe the second patch of an A/B compare, which starts once the sound is on.
    this.sharedCompare = parseCompareParams(typeof window !== 'undefined' ? window.location.search : '');
    // `compareB` is the second patch's instance while it runs: the meter shows the side that is heard.
    this.handleCompareChange = (compare, compareB) => {
      if(this.unmounted) return;
      // Once the compare of the link has started, it is not started again when the tab is opened again.
      if(compare.status !== 'off') this.sharedCompare = null;
      this.setState({ compare, compareB: compareB || null });
    };
    // The second patch chosen on the Compare tab, chosen again when the tab is opened again.
    this.resumeCompare = null;
    this.state = {
      audioSelectValue: startInput(shared.input),
      inputPlaying: false,
      paramValues: shared.values,
      compare: null,
      compareB: null,
      keyboardMode: 'midi',
      shareUrl: '',
      shareMessage: '',
      pushButtonLedColour: '#ececec',
      showMidiKeyboard: false,
      playerCollapsed: false,
      soundRequested: false,
      playError: '',
      midiEnabled: false
    };
  }

  handleTestPatchButtonClick(){
    const { patch, patch: {jsAvailable}, fetchPatchJavaScriptFile } = this.props;
    if(webAudio.webAudioApiIsAvailable() && jsAvailable){
      this.setState({ soundRequested: true, playError: '' });
      fetchPatchJavaScriptFile(patch);
    }
  }

  updatePushButtonLedColour(){
    if(this.props.webAudioPatch.instance){
      const pushButtonLedColour = this.props.webAudioPatch.instance.getPushButtonLedColour();
      this.setState({ pushButtonLedColour });
    }
  }

  clearPollForPushButtonLedColour(){
    if(this.pushButtonLedTimeout){
      window.clearTimeout(this.pushButtonLedTimeout);
      this.pushButtonLedTimeout = null;
    }
  }

  pollForPushButtonLedColour(){
    this.clearPollForPushButtonLedColour();
    if(this.props.webAudioPatch.isPlaying){
      this.updatePushButtonLedColour();
    }
    this.pushButtonLedTimeout = window.setTimeout(() => this.pollForPushButtonLedColour(), 500);
  }

  createPatchInstance(){
    const {
      detailsState,
    } = this.props;

    if (!detailsState.showingPlay && !detailsState.showingCompare) return;

    let patchInstance;
    try {
      patchInstance = webAudio.initPatchAudio();
    } catch (err) {
      console.error(err);
      this.failToPlay('The sound could not be started', err);
      return;
    }

    // The patch runs in an AudioWorklet: it is ready once the worklet has loaded it.
    patchInstance.ready.then(() => {
      this.props.setWebAudioPatch({
        instance: patchInstance,
        isReady: true
      });
    }, err => {
      console.error(err);
      if(!this.unmounted) this.failToPlay('The patch failed to load in the browser', err);
      this.props.resetWebAudioPatch();
    });
  }

  // The message box beside SHARE says why the patch did not load or play, in plain words.
  failToPlay(what, err){
    const reason = err && err.message ? ': ' + err.message : '';
    this.setState({ soundRequested: false, playError: what + reason + '.' });
  }

  initAudioDomNode(audioNode){
    this.audioNode = audioNode;
  }

  // The mini player's previous and next: the input changes, and goes on playing when one was playing.
  handleStepAudioSource(delta){
    this.handleSelectAudioSource(neighbourInput(this.state.audioSelectValue, delta));
  }

  // The input chosen (by previous and next, or from the drop-down on the mini player's title).
  handleSelectAudioSource(audioSelectValue){
    this.inputChosen = true;
    if(this.state.inputPlaying){
      this.applyAudioSource(audioSelectValue);
    } else {
      this.setState({ audioSelectValue });
    }
  }

  // The mini player's stop: the input is disconnected and the loop paused; the input stays selected.
  stopAudioSource(){
    const { instance } = this.props.webAudioPatch;
    if(instance) instance.clearInput();
    if(this.audioNode) this.audioNode.pause();
    this.setState({ inputPlaying: false });
  }

  applyAudioSource(audioSelectValue){
    this.inputChosen = true;
    const { instance } = this.props.webAudioPatch;
    if(!instance){
      this.setState({ audioSelectValue });
      return;
    }
    this.setState({ audioSelectValue, inputPlaying: true });
    if(this.audioNode && !audioFileInput(audioSelectValue)) this.audioNode.pause();

    if(audioSelectValue === 'mic'){
      const asking = instance.useMicrophoneInput();
      if(asking && asking.catch){
        asking.catch(err => {
          if(this.unmounted) return;
          this.setState({ inputPlaying: false });
          this.failToPlay('The microphone could not be used', err);
        });
      }
      return;
    }

    if(this.audioNode){
      this.audioNode.load();
      const playing = this.audioNode.play();
      if(playing && playing.catch) playing.catch(() => {});
    }
    this.props.webAudioPatch.instance.useFileInput(this.audioNode);
  }

  startPatchAudio(instance){
    const { webAudioPatch, webAudioPatchParameters, patch } = this.props;
    instance = instance || webAudioPatch.instance;
    if(instance){
      if(this.state.playError) this.setState({ playError: '' });
      try {
        instance.connectToOutput({outputs: patch.outputs});
      } catch (err) {
        console.error(err);
        this.failToPlay('The sound could not be started', err);
        return;
      }

      // The values that were set before the sound was enabled (a shared link, or the knobs).
      const { paramValues } = this.state;
      shareableParameters(this.props.parameters).forEach(p => {
        if(paramValues[p.id] !== undefined) instance.update(p.id, paramValues[p.id] / 100);
      });

      webAudioPatchParameters.forEach( (param, i) => {
        param.value = instance.getParameter(i) * 100;
        // instance.update(i, param.value / 100);
      });

      this.props.setPatchPlaying(true);
      this.pollForPushButtonLedColour();
    }
  }

  stopPatchAudio(){
    const { instance } = this.props.webAudioPatch;
    if(instance){
      instance.disconnectFromOutput();
      this.props.setPatchPlaying(false);
      this.clearPollForPushButtonLedColour();
    }
  }

  // PatchParameters stops the sound when it unmounts. Going between the Play and Compare tabs keeps the sound on.
  stopAudioUnlessStillPlaying(){
    const { detailsState } = this.props;
    if(detailsState && (detailsState.showingPlay || detailsState.showingCompare)) return;
    this.stopPatchAudio();
  }

  // SOUND: the first press loads the patch (the sound starts once it is ready), after that it switches the output.
  handleToggleSound(){
    if(!this.props.webAudioPatch.isReady){
      this.handleTestPatchButtonClick();
    } else {
      this.togglePatchAudio();
    }
  }

  togglePatchAudio(){
    const { isPlaying } = this.props.webAudioPatch;
    if(isPlaying){
      this.stopPatchAudio();
    } else {
      this.startPatchAudio();
    }
  }

  toggleMidiKeyboardVisibility(){
    this.setState({
      showMidiKeyboard: !this.state.showMidiKeyboard
    });
  }

  updateWebAudioPatchParameters(nextParams){
    const { webAudioPatchParameters: currentParams, webAudioPatch: {instance} } = this.props;

    if(!instance){
      return;
    }

    nextParams.forEach((nextParam, i) => {
      const existingParam = currentParams.filter(param => param.id === nextParam.id)[0];
      if(!existingParam || (existingParam.value !== nextParam.value)){
        const value = nextParam.type === 'float' ? nextParam.value / 100 : (nextParam.value ? 1 : 0); // floats 0 - 1, buttons 0 or 1
        console.log('[sending data to patch] parameter id:', nextParam.id, 'value:', value);
        instance.update(nextParam.id, value);
      }
    });
  }

  patchJavaScriptWillLoad(nextProps){
    const { patchJavaScript: {loadedPatch: nextLoadedPatch} } = nextProps;
    const { patchJavaScript: { loadedPatch }, patch } = this.props;
    return loadedPatch !== nextLoadedPatch && nextLoadedPatch === patch._id;
  }

  patchParametersWillChange(nextProps){
    const { webAudioPatchParameters: nextParameters } = nextProps;
    const { webAudioPatchParameters: currentParameters } = this.props;
    if(nextParameters.length !== currentParameters.length){
      return true;
    }
    return nextParameters.some((nextParam, i) => {
      const existingParam = currentParameters.filter(param => param.id === nextParam.id)[0];
      return !existingParam || (existingParam.value !== nextParam.value);
    });
  }

  patchInstanceWillBeReady(nextProps){
    const { webAudioPatch: {isReady} } = this.props;
    const { webAudioPatch: {isReady: willBeReady} } = nextProps;
    return !isReady && willBeReady;
  }

  handleParamValue(id, percent){
    this.setState(state => state.paramValues[id] === percent ? null : { paramValues: { ...state.paramValues, [id]: percent } });
  }

  // Send every parameter value to the target device (the newest connection, or the one picked).
  syncParametersToDevice(){
    if(!this.props.owlState.isConnected) return;
    sendAllParameters(this.props.parameters, this.state.paramValues, owl.setParameter);
  }

  componentDidUpdate(prevProps){
    const { owlState, webAudioPatch } = this.props;
    // A device that connected: send it everything.
    const known = (prevProps.owlState.connections || []);
    const added = (owlState.connections || []).some(c => !known.some(k => k.id === c.id && k.connectedMidiInputPort === c.connectedMidiInputPort));
    if(added && this.props.detailsState.showingPlay) this.syncParametersToDevice();

    const was = prevProps.detailsState || {};
    const now = this.props.detailsState || {};
    // Leaving the Compare tab ends the compare; the first patch goes on playing on the Play tab.
    if(was.showingCompare && !now.showingCompare){
      const wasComparing = this.compareRunning();
      const { compare } = this.state;
      this.resumeCompare = compare && compare.other ? { seoName: compare.other.seoName, name: compare.other.name, side: compare.side } : null;
      this.setState({ compare: null, compareB: null });
      if(wasComparing && now.showingPlay && webAudioPatch.isPlaying && webAudioPatch.instance){
        webAudioPatch.instance.connectToOutput({ outputs: this.props.patch.outputs });
      }
    }
    // The sound went off: the input is stopped (the player itself stays on the Play tab).
    if(prevProps.webAudioPatch.isPlaying && !webAudioPatch.isPlaying && this.state.inputPlaying){
      this.stopAudioSource();
    }
    // The audio input element belongs to the tab; the other tab's element takes over the input.
    if(webAudioPatch.isPlaying && webAudioPatch.instance && !this.pendingInput && this.state.inputPlaying
        && !!was.showingPlay !== !!now.showingPlay && (now.showingPlay || now.showingCompare) && (was.showingPlay || was.showingCompare)){
      this.applyAudioSource(this.state.audioSelectValue);
    }

    // The audio input of a shared link is applied once the sound is on.
    // The patch's build did not load: SOUND is not waiting any more, and the message box says so.
    if(this.props.patchJavaScript && this.props.patchJavaScript.error
        && this.props.patchJavaScript.error !== (prevProps.patchJavaScript || {}).error && this.state.soundRequested){
      this.setState({ soundRequested: false });
    }

    if(this.pendingInput && webAudioPatch.isPlaying && !prevProps.webAudioPatch.isPlaying){
      this.pendingInput = false;
      this.applyAudioSource(this.state.audioSelectValue);
    }
  }

  // The compare to put in a shared link: the one that runs, else the one the opened link asked for.
  currentCompare(){
    const { compare } = this.state;
    if(compare && compare.status !== 'off' && compare.other) return { seoName: compare.other.seoName, side: compare.side };
    if(this.props.detailsState.showingCompare && !this.props.webAudioPatch.isPlaying && this.sharedCompare) return this.sharedCompare;
    return null;
  }

  currentShareUrl(){
    const { patch, parameters } = this.props;
    return buildShareUrl({
      origin: window.location.origin,
      seoName: patch.seoName,
      parameters,
      values: this.state.paramValues,
      input: this.inputChosen ? this.state.audioSelectValue : 'none',
      compare: this.currentCompare()
    });
  }

  handleShare(){
    const shareUrl = this.currentShareUrl();
    const done = shareMessage => { if(!this.unmounted) this.setState({ shareUrl, shareMessage }); };
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(shareUrl).then(() => done('Link copied to the clipboard'), () => done('Copy the link above'));
    } else {
      done('Copy the link above');
    }
  }

  UNSAFE_componentWillReceiveProps(nextProps){
    if(this.patchJavaScriptWillLoad(nextProps)){
      this.createPatchInstance();
    }

    if(this.patchInstanceWillBeReady(nextProps)){
      this.startPatchAudio(nextProps.webAudioPatch.instance);
    }

    if(this.patchParametersWillChange(nextProps)){
      this.updateWebAudioPatchParameters(nextProps.webAudioPatchParameters);
    }
  }

  compareRunning(){
    const { compare } = this.state;
    return !!compare && compare.status === 'active';
  }

  // The audio input of the emulator: a mini player, on the Play and Compare tabs, whether the sound is on or off. The
  // minus beside the meter hides it (collapsed): the input goes on playing, and stops with its own controls.
  renderAudioInput(collapsed){
    const { audioSelectValue, inputPlaying } = this.state;

    const playAudioFile = !!audioFileInput(audioSelectValue);
    const audioSampleBasePath = import.meta.env.BASE_URL + 'audio/';

    return (
      <div className="audio-input-selector">
        { !collapsed && <MiniPlayer
          value={audioSelectValue}
          playing={inputPlaying}
          onPrevious={() => this.handleStepAudioSource(-1)}
          onNext={() => this.handleStepAudioSource(1)}
          onSelect={value => this.handleSelectAudioSource(value)}
          onPlay={() => this.applyAudioSource(audioSelectValue)}
          onStop={() => this.stopAudioSource()} /> }

        <audio
          id="patch-test-audio"
          loop
          preload="auto"
          hidden
          ref={(node) => this.initAudioDomNode(node)}>
          { playAudioFile && <source src={audioSampleBasePath + audioSelectValue + '.' + audioFileInput(audioSelectValue).ext} type={audioFileInput(audioSelectValue).type} /> }
        </audio>
      </div>
    );
  }

  // The instance the meter shows: on the Compare tab, the side that is heard.
  meterInstance(){
    const { compare, compareB } = this.state;
    if(this.props.detailsState.showingCompare && this.compareRunning() && compare.side === 'B' && compareB) return compareB;
    return this.props.webAudioPatch.instance;
  }

  togglePlayerCollapsed(){
    this.setState(state => ({ playerCollapsed: !state.playerCollapsed }));
  }

  // The row under the keyboard, the same on the Play and Compare tabs: the audio player on the left
  // and the meter to its right. Collapsed, the row folds to the right and leaves only its restore button, a plus, as the
  // keyboard does.
  renderPlaySection(){
    const {
      webAudioPatch
    } = this.props;
    const { playerCollapsed } = this.state;
    const instance = this.meterInstance();

    // The audio element stays at one place in the tree, collapsed or not, so the input goes on playing.
    return (
      <div className="patch-preview-buttons">
        <div className={'play-meter-row' + (playerCollapsed ? ' play-meter-collapsed' : '')}
          style={playerCollapsed ? {justifyContent: 'flex-end'} : undefined}>
          { this.renderAudioInput(playerCollapsed) }

          { playerCollapsed ? (
            <MinusButton
              className="play-display-minimise"
              collapsed
              minimiseLabel={MINIMISE_LABEL}
              restoreLabel={RESTORE_LABEL}
              style={modeIconStyle(false)}
              onClick={() => this.togglePlayerCollapsed()} />
          ) : (
            <PlayDisplays instance={instance} collapsed={false} soundOn={!!webAudioPatch.isPlaying}
              onMinimise={() => this.togglePlayerCollapsed()} />
          )}
        </div>
      </div>
    );

  }

  // The connected devices' own MIDI ports, by id or name: a controller input is never one of them.
  isDevicePort(input){
    if(!input) return false;
    return (this.props.owlState.connections || []).some(c => [c.connectedMidiInputPort, c.connectedMidiOutputPort]
      .some(p => p && ((p.id && p.id === input.id) || (p.name && p.name === input.name))));
  }

  // A controller's note, control change or pitch bend goes on to the connected device, but not on the Compare tab.
  sendMidiToDevice(status, d1, d2){
    const { owlState, detailsState } = this.props;
    if(!owlState.isConnected || (detailsState && detailsState.showingCompare)) return;
    switch(status & 0xF0){
      case 0x90:
        if(d2 > 0){ owl.sendNoteOn(d1, d2); } else { owl.sendNoteOff(d1, 0); }
        break;
      case 0x80: owl.sendNoteOff(d1, d2); break;
      case 0xB0: owl.sendControlChange(d1, d2); break;
      case 0xE0: owl.sendPitchBend((d2 << 7) | d1); break;
      default: break;
    }
  }

  handleToggleMidi(){
    if(this.state.midiEnabled){
      if(this.midi) this.midi.close();
      this.midi = null;
      this.setState({ midiEnabled: false });
      return;
    }
    webMidi.enableMidi(() => this.props.webAudioPatch.instance, {
      isDevicePort: input => this.isDevicePort(input),
      sendToDevice: (status, d1, d2) => this.sendMidiToDevice(status, d1, d2)
    }).then(midi => {
      if(this.unmounted){
        midi.close();
        return;
      }
      this.midi = midi;
      this.setState({ midiEnabled: true });
      this.syncParametersToDevice();
    }, err => {
      console.error(err);
      window.alert('Web MIDI could not be enabled: ' + (err && err.message ? err.message : err));
    });
  }

  handleConnectDevice(){
    if(navigator.requestMIDIAccess){
      this.props.connectToOwl();
    } else {
      window.alert('Please use a Web MIDI enabled browser (e.g. Chrome) to connect to your OWL');
    }
  }

  renderShareButton(){
    return <button className="share-button" onClick={() => this.handleShare()}>SHARE</button>;
  }

  // The link and what was done with it, below the buttons.
  renderShareLink(){
    return (
      <div className="share-link">
        { this.state.shareUrl && (
          <input className="share-url" type="text" readOnly value={this.state.shareUrl}
            onFocus={e => e.target.select()} aria-label="Link to this patch with these settings" />
        )}
        { this.state.shareMessage && <span className="share-message">{this.state.shareMessage}</span> }
      </div>
    );
  }

  // The last item of the row of buttons, at the far right. An error (the patch failed to load or to play) replaces the
  // default, 'Press SOUND to play', which is shown while the sound is off and not loading.
  renderPlayMessage(){
    const { patchJavaScript, webAudioPatch } = this.props;
    const error = this.state.playError || (patchJavaScript && patchJavaScript.error) || '';
    const loading = this.state.soundRequested && !webAudioPatch.isReady;
    const waiting = !webAudioPatch.isPlaying && !loading;
    const message = error || (waiting ? PRESS_SOUND : '');
    return <div className={'play-message' + (error ? ' error' : '')} role="status" aria-live="polite">{message}</div>;
  }

  renderParameters(){
    const { webAudioPatch, editMode, isSaving, parameters, owlState } = this.props;
    return (
      <PatchParameters
        stopAudio={_ => this.stopAudioUnlessStillPlaying()}
        patchIsActive={webAudioPatch.isPlaying}
        deviceIsConnected={owlState.isConnected}
        editMode={editMode}
        onChangeParameters={params => this.props.onChangeParameters(params)}
        isSaving={isSaving}
        parameters={parameters}
        values={this.state.paramValues}
        onValueChange={(id, percent) => this.handleParamValue(id, percent)}
      />
    );
  }

  renderPlayButtons(soundOnly){
    const { patch, webAudioPatch, owlState } = this.props;
    const { soundRequested, midiEnabled } = this.state;
    return (
      <PlayButtons
        soundOnly={soundOnly}
        soundOn={!!webAudioPatch.isPlaying}
        soundLoading={soundRequested && !webAudioPatch.isReady}
        soundDisabled={!patch.jsAvailable || !webAudio.webAudioApiIsAvailable()}
        midiOn={midiEnabled}
        midiDisabled={!webMidi.midiIsAvailable()}
        deviceConnected={!!owlState.isConnected}
        deviceConnecting={!!owlState.isConnecting}
        onToggleSound={() => this.handleToggleSound()}
        onToggleMidi={() => this.handleToggleMidi()}
        onConnectDevice={() => this.handleConnectDevice()}
      >
        { !soundOnly && (
          <RecordClip
            instance={webAudioPatch.instance}
            soundOn={!!webAudioPatch.isPlaying && !!webAudioPatch.instance}
            comparing={this.compareRunning()}
            fileBase={patch.seoName}
            canKeep={!!this.props.canKeepClip}
            patchId={patch._id}
            onKept={url => this.props.onPreviewKept(url)} />
        )}
        { !soundOnly && <RackButton patch={patch} /> }
        { !soundOnly && this.renderShareButton() }
        { this.renderPlayMessage() }
      </PlayButtons>
    );
  }

  // The keyboard's mode (MIDI, Sine or Saw) is the page's, so it is the same on the Play and Compare tabs.
  renderKeyboard(emulatorOnly){
    return (
      <MidiKeyboard emulatorOnly={emulatorOnly} mode={this.state.keyboardMode}
        onModeChange={keyboardMode => this.setState({ keyboardMode })} />
    );
  }

  renderPlayTab() {
    const { patch } = this.props;

    return (
      <div>
        { this.renderPlayButtons(false) }

        { this.renderShareLink() }

        <TargetDevicePicker />

        {/* Records a device when it connects; the list of the user's devices is on the Device page. */}
        <MyDevices listed={false} />

        { this.renderParameters() }

        { this.renderKeyboard(false) }

        { this.renderPlaySection() }

        <BuildStatus patch={patch} />

        {/* Load and Store are in the patch page's header, beside the star. */}
        <OwlControl patch={patch} connectButton={false} compact />

        <ReportRun patch={patch} />
      </div>
    )
  }

  // The A/B compare: SOUND, the two patches (the first one's parameters, and a second patch with its own), the keyboard
  // and the row of the audio input and the meter, as on the Play tab. No MIDI or CONNECT, SHARE or RECORD.
  renderCompareTab() {
    const { patch, webAudioPatch } = this.props;

    return (
      <div className="compare-tab">
        { this.renderPlayButtons(true) }

        <Compare
          instance={webAudioPatch.instance}
          patch={patch}
          soundOn={!!webAudioPatch.isPlaying && !!webAudioPatch.instance}
          initial={this.resumeCompare || this.sharedCompare}
          onChange={this.handleCompareChange}
          Parameters={PatchParameters}
          sideA={this.renderParameters()} />

        { this.renderKeyboard(true) }

        { this.renderPlaySection() }
      </div>
    )
  }

  render(){

    const {
      showMidiKeyboard
    } = this.state;

    const {
      patch,
      patchJavaScript,
      webAudioPatch,
      editMode,
      isSaving,
      owlState,
      detailsState,
      parameters
    } = this.props;

    return (
      <div>
        {
          detailsState.showingAbout &&
            <PatchParameters
              stopAudio={_ => this.stopAudioUnlessStillPlaying()}
              patchIsActive={webAudioPatch.isPlaying}
              editMode={editMode}
              onChangeParameters={params => this.props.onChangeParameters(params)}
              isSaving={isSaving}
              parameters={parameters}
              showLetters
            />
        }

        {
          detailsState.showingPlay &&
            this.renderPlayTab()
        }

        {
          detailsState.showingCompare &&
            this.renderCompareTab()
        }

        { !webAudio.webAudioApiIsAvailable() &&
          <div className="error-msg">
            <p><strong>Error:</strong> Your browser does not support the HTML5 Web Audio API.</p>
            <p>consider upgrading your browser. Here's a
              <a target="_blank" href="http://caniuse.com/#feat=audio-api">list</a>
              of browsers that do support the Web Audio API.
            </p>
          </div>
        }
      </div>
    );
  }

  componentWillUnmount(){
    this.unmounted = true;
    if(this.midi) this.midi.close();
    this.stopPatchAudio();
    const { instance } = this.props.webAudioPatch;
    if(instance && instance.close){
      instance.close();
    }
    this.props.resetWebAudioPatch();
  }
}

PatchPreview.propTypes = {
  patch: PropTypes.object,
  editMode: PropTypes.bool,
  isSaving: PropTypes.bool,
  parameters: PropTypes.array,
  onChangeParameters: PropTypes.func,
  onCompileClick: PropTypes.func,
  canKeepClip: PropTypes.bool,
  onPreviewKept: PropTypes.func
}

PatchPreview.defaultProps = {
  onChangeParameters: () => {},
  onCompileClick: () => {},
  onPreviewKept: () => {}
};

const mapStateToProps = ({ patchJavaScript, webAudioPatchParameters, webAudioPatch, owlState }) => {
  return {
    owlState,
    patchJavaScript,
    webAudioPatchParameters,
    webAudioPatch
  }
}

export default connect(mapStateToProps, {
  fetchPatchJavaScriptFile,
  setWebAudioPatch,
  setPatchPlaying,
  resetWebAudioPatch,
  connectToOwl
})(PatchPreview);
