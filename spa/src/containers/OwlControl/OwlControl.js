import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';

import * as owl from 'lib/owlCmd';

import { connectToOwl, loadAndRunPatchOnDevice, storePatchInDeviceSlot, setDevicePlatform } from 'actions';
import { devicePlatform } from 'lib/devicePlatform';
import PlatformQuestion from './PlatformQuestion';

import { askSlotsStore } from 'utils';

import styles from './OwlControl.module.css';

class OwlControl extends Component {

  constructor(props){
    super(props);
    this.state = { askPlatformFor: null };
  }

  // Load and Store need the build for the device's platform. When the device does not say, ask first.
  withPlatform(action){
    if(devicePlatform(this.props.owlState)){
      this[action]();
    } else {
      this.setState({ askPlatformFor: action });
    }
  }

  choosePlatform(platform){
    const action = this.state.askPlatformFor;
    this.setState({ askPlatformFor: null });
    this.props.setDevicePlatform(platform);
    if(action) this[action]();
  }

  connectToOwl(){
    if(navigator.requestMIDIAccess){
      this.props.connectToOwl();
    } else {
      window.alert('Please use a Web MIDI enabled browser (e.g. Chrome) to connect to your OWL');
    }
  }

  loadAndRunPatchOnDevice(){
    if(!this.props.patch){
      alert('no patch specified');
      return;
    }

    if(navigator.requestMIDIAccess){
      this.props.loadAndRunPatchOnDevice(this.props.patch);
    } else {
      window.alert('Please use a Web MIDI enabled browser (e.g. Chrome) to connect to your OWL');
    }
  }

  handleStorePatchButtonClick(){
    if(!this.props.patch){
      alert('no patch specified');
      return;
    }

    if(navigator.requestMIDIAccess){
      askSlotsStore.call(this);
    } else {
      window.alert('Please use a Web MIDI enabled browser (e.g. Chrome) to connect to your OWL');
    }
  }

  render(){
    const { owlState, storeButton, loadButton, connectButton, style } = this.props;

    const {
      firmWareVersion,
      status,
      programMessage,
      programError,
      isConnecting,
      isConnected,
      patchIsLoading,
      patchIsStoring,
      presets,
      activePresetSlot,
      uuid,
    } = owlState;

    if (!uuid && isConnected) owl.deviceUUID();

    const loadedPreset = presets.length && presets.find(preset => preset.slot === activePresetSlot);
    const loadedPatchName = !!loadedPreset && loadedPreset.name;

    return (
      <div className="owl-device-control" style={style}>
        { loadButton && isConnected && (
          <button
            onClick={() => this.withPlatform('loadAndRunPatchOnDevice')}
            disabled={patchIsLoading}>
            {patchIsLoading ? 'Loading ... ' : 'Load'}
            {patchIsLoading && <i className="loading-spinner"></i> }
          </button>
        )}

        { storeButton && isConnected && (
          <button
            onClick={() => this.withPlatform('handleStorePatchButtonClick')}
            disabled={patchIsStoring}>
            {patchIsStoring ? 'Storing ... ' : 'Store'}
            {patchIsStoring && <i className="loading-spinner"></i> }
          </button>
        )}

        { this.state.askPlatformFor && isConnected && (
          <PlatformQuestion onChoose={p => this.choosePlatform(p)} />
        )}

        { connectButton && !isConnected && (
          <button
            onClick={() => this.connectToOwl()}
            disabled={isConnecting}>
              {isConnecting ? 'Connecting ... ' : 'Connect to Device'}
              {isConnecting && <i className="loading-spinner"></i>}
          </button>
        )}

        <div className="owl-device-stats">
          { loadedPatchName && (<p><span>Loaded Patch:</span> <code>{loadedPatchName}</code></p>) }
          { firmWareVersion && (<p><span>Firmware:</span> <code>{firmWareVersion}</code></p>) }
          { status && status.map((t,i) => { return (<p key={i}><span>{t[0]}:</span> <code>{t[1]}</code></p>) }) }
          { programMessage && (<p><span>{programMessage[0]}:</span> <code>{programMessage[1]}</code></p>) }
          { programError && (<p><span>Error:</span> <code>{programError}</code></p>) }
          { uuid && (<p><span>Device UUID:</span> <code>{uuid}</code></p>) }
        </div>
      </div>
    );
  }

  componentDidMount(){
    if(this.props.owlState.isConnected){
      owl.pollStatus();
    }
  }

  componentWillUnmount(){
    owl.pollStatusStop();
  }
}

OwlControl.defaultProps = {
  connectButton: true
};

OwlControl.propTypes = {
  connectButton: PropTypes.bool,
  patch: PropTypes.object,
  storeButton: PropTypes.bool,
  loadButton: PropTypes.bool,
  style: PropTypes.object
}

const mapStateToProps = ({ owlState }) => {
  return {
    owlState
  }
}

export default connect(mapStateToProps, { connectToOwl, loadAndRunPatchOnDevice, storePatchInDeviceSlot, setDevicePlatform })(OwlControl);
