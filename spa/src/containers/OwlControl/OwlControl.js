import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';

import * as owl from 'lib/owlCmd';

import { connectToOwl, loadAndRunPatchOnDevice, storePatchInDeviceSlot, setDevicePlatform } from 'actions';
// Not from 'actions': the Play tab's tests replace that module and do not need this.
import disconnectFromOwl from 'actions/disconnectFromOwl';
import { devicePlatform } from 'lib/devicePlatform';
import PlatformQuestion from './PlatformQuestion';
import DeviceChoice from './DeviceChoice';
import DeviceValue from './DeviceValue';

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
    const { owlState, storeButton, loadButton, connectButton, disconnectButton, style } = this.props;

    const {
      firmWareVersion,
      status,
      programMessage,
      programError,
      noReply,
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

        { disconnectButton && isConnected && (
          <button className="disconnect-device" onClick={() => this.props.disconnectFromOwl()}>Disconnect</button>
        )}

        <DeviceChoice />

        <div className={'owl-device-stats ' + styles['device-stats']}>
          { loadedPatchName && (<p><span className={styles['device-label']}>Loaded Patch:</span><DeviceValue>{loadedPatchName}</DeviceValue></p>) }
          { firmWareVersion && (<p><span className={styles['device-label']}>Firmware:</span><DeviceValue>{firmWareVersion}</DeviceValue></p>) }
          { status && status.map((t,i) => { return (<p key={i}><span className={styles['device-label']}>{t[0]}:</span><DeviceValue>{t[1]}</DeviceValue></p>) }) }
          { programMessage && (<p><span className={styles['device-label']}>{programMessage[0]}:</span><DeviceValue>{programMessage[1]}</DeviceValue></p>) }
          { programError && (<p><span className={styles['device-label']}>Error:</span><DeviceValue>{programError}</DeviceValue></p>) }
          { noReply && (<p className="owl-no-reply"><span className={styles['device-label']}>No reply:</span><DeviceValue>The device does not answer on any MIDI channel. Check that no other program is using its MIDI port, then disconnect and connect again.</DeviceValue></p>) }
          { uuid && (<p><span className={styles['device-label']}>Device UUID:</span><DeviceValue>{uuid}</DeviceValue></p>) }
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
  disconnectButton: PropTypes.bool,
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

export default connect(mapStateToProps, { connectToOwl, disconnectFromOwl, loadAndRunPatchOnDevice, storePatchInDeviceSlot, setDevicePlatform })(OwlControl);
