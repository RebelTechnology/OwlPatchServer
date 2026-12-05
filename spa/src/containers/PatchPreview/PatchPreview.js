import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { PatchParameters, OwlControl, MidiKeyboard, PlayDisplays } from 'containers';
import { webAudio } from 'lib';
import * as webMidi from 'lib/webMidiInput';
import PlayButtons from './PlayButtons';
import MyDevices from './MyDevices';
import BuildStatus from './BuildStatus';
import ReportRun from './ReportRun';
import TargetDevicePicker from './TargetDevicePicker';
import classNames from 'classnames';
import { AUDIO_FILE_INPUTS, audioFileInput } from './audioInputs';
import {
  fetchPatchJavaScriptFile,
  setWebAudioPatch,
  setPatchPlaying,
  resetWebAudioPatch,
  connectToOwl,
} from 'actions';

class PatchPreview extends Component {
  constructor(props){
    super(props);
    this.state = {
      audioSelectValue: 'none',
      pushButtonLedColour: '#ececec',
      showMidiKeyboard: false,
      soundRequested: false,
      midiEnabled: false
    };
  }

  handleTestPatchButtonClick(){
    const { patch, patch: {jsAvailable}, fetchPatchJavaScriptFile } = this.props;
    if(webAudio.webAudioApiIsAvailable() && jsAvailable){
      this.setState({ soundRequested: true });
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

    if (!detailsState.showingPlay) return;

    const patchInstance = webAudio.initPatchAudio();

    // The patch runs in an AudioWorklet: it is ready once the worklet has loaded it.
    patchInstance.ready.then(() => {
      this.props.setWebAudioPatch({
        instance: patchInstance,
        isReady: true
      });
    }, err => {
      console.error(err);
      this.props.resetWebAudioPatch();
    });
  }

  initAudioDomNode(audioNode){
    this.audioNode = audioNode;
  }

  handleChangeAudioSource(e){
    const audioSelectValue = e.target.value;
    this.setState({audioSelectValue});

    if(audioSelectValue === 'none'){
      this.props.webAudioPatch.instance.clearInput();
      return;
    }

    if(audioSelectValue === 'mic'){
      this.props.webAudioPatch.instance.useMicrophoneInput();
      return;
    }

    this.audioNode.load();
    this.audioNode.play();
    this.props.webAudioPatch.instance.useFileInput(this.audioNode);
  }

  startPatchAudio(instance){
    const { webAudioPatch, webAudioPatchParameters, patch } = this.props;
    instance = instance || webAudioPatch.instance;
    if(instance){
      instance.connectToOutput({outputs: patch.outputs});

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
        const value = nextParam.type === 'float' ? nextParam.value / 100 : nextParam.value; // floats 0 - 1, bool 0 or 4095 ?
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

  renderPlaySection(){
    const {
      webAudioPatch,
      patch
    } = this.props;

    const {
      audioSelectValue,
    } = this.state;

    const playAudioFile = !!audioFileInput(audioSelectValue);
    const audioSampleBasePath = import.meta.env.BASE_URL + 'audio/';

    return (
      <div className="patch-preview-buttons">
        { webAudioPatch.isReady && (
          <button
            onClick={() => this.togglePatchAudio()} >
            { webAudioPatch.isPlaying ? 'Stop Audio' : 'Start Audio' }
          </button>
        )}

        { webAudioPatch.isReady && webAudioPatch.instance && (
          <PlayDisplays instance={webAudioPatch.instance} />
        )}

        { webAudioPatch.isPlaying && (
          <div className="audio-input-selector">
            <label htmlFor="patch-test-source">Audio Input:</label>
            <select
              id="patch-test-source"
              onChange={e => this.handleChangeAudioSource(e)}
              value={audioSelectValue} >
              <option value="none">No Input</option>
              <option value="mic">Microphone</option>
              <option disabled>──────────</option>
              { AUDIO_FILE_INPUTS.map(i => <option key={i.value} value={i.value}>{i.label}</option>) }
            </select>

            <audio
              id="patch-test-audio"
              controls
              loop
              preload="auto"
              ref={(node) => this.initAudioDomNode(node)}>
              { playAudioFile && <source src={audioSampleBasePath + audioSelectValue + '.' + audioFileInput(audioSelectValue).ext} type={audioFileInput(audioSelectValue).type} /> }
            </audio>
          </div>
        )}

      </div>
    );

  }

  handleEnableMidi(){
    webMidi.enableMidi(() => this.props.webAudioPatch.instance).then(midi => {
      if(this.unmounted){
        midi.close();
        return;
      }
      this.midi = midi;
      this.setState({ midiEnabled: true });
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

  renderPlayTab() {
    const {
      patch,
      webAudioPatch,
      editMode,
      isSaving,
      parameters,
      owlState,
    } = this.props;
    const { soundRequested, midiEnabled } = this.state;

    return (
      <div>
        <PlayButtons
          soundEnabled={webAudioPatch.isReady}
          soundLoading={soundRequested && !webAudioPatch.isReady}
          soundDisabled={!patch.jsAvailable || !webAudio.webAudioApiIsAvailable()}
          midiEnabled={midiEnabled}
          midiDisabled={!webMidi.midiIsAvailable()}
          deviceConnected={!!owlState.isConnected}
          deviceConnecting={!!owlState.isConnecting}
          onEnableSound={() => this.handleTestPatchButtonClick()}
          onEnableMidi={() => this.handleEnableMidi()}
          onConnectDevice={() => this.handleConnectDevice()}
        />

        <TargetDevicePicker />

        <MyDevices />

        <PatchParameters
          stopAudio={_ => this.stopPatchAudio()}
          patchIsActive={webAudioPatch.isPlaying}
          deviceIsConnected={owlState.isConnected}
          editMode={editMode}
          onChangeParameters={params => this.props.onChangeParameters(params)}
          isSaving={isSaving}
          parameters={parameters}
        />

        <MidiKeyboard />

        { this.renderPlaySection() }

        <BuildStatus patch={patch} />

        <ReportRun patch={patch} />

        <OwlControl patch={patch} storeButton loadButton connectButton={false} />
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
              stopAudio={_ => this.stopPatchAudio()}
              patchIsActive={webAudioPatch.isPlaying}
              editMode={editMode}
              onChangeParameters={params => this.props.onChangeParameters(params)}
              isSaving={isSaving}
              parameters={parameters}
            />
        }

        {
          detailsState.showingPlay &&
            this.renderPlayTab()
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
  onCompileClick: PropTypes.func
}

PatchPreview.defaultProps = {
  onChangeParameters: () => {},
  onCompileClick: () => {}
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
