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

// The memory a patch uses, short: 939KB, or 1.2MB from a megabyte on.
export const formatMem = bytes => (bytes >= 1024 * 1024
  ? (Math.round(bytes / 104857.6) / 10) + 'MB'
  : Math.round(bytes / 1024) + 'KB');

// What the target device runs, in one line: "ModalPlate loaded on Lich v22.6.1", or "ModalPlate loaded" when the
// firmware is not known.
export const loadedLine = (patchName, firmware) => patchName + ' loaded' + (firmware ? ' on ' + firmware : '');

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

  // In the header (`inHeader`) the buttons are small and inline, before the star, and the platform question is a
  // dark box on a line of its own under them.
  renderButtons(inHeader){
    const { owlState, storeButton, loadButton } = this.props;
    const buttonStyle = inHeader ? { marginRight: 8, padding: '4px 10px' } : undefined;
    const { isConnected, patchIsLoading, patchIsStoring } = owlState;
    return (
      <>
        { loadButton && isConnected && (
          <button
            className="device-load"
            style={buttonStyle}
            onClick={() => this.withPlatform('loadAndRunPatchOnDevice')}
            disabled={patchIsLoading}>
            {patchIsLoading ? 'Loading ... ' : 'Load'}
            {patchIsLoading && <i className="loading-spinner"></i> }
          </button>
        )}

        { storeButton && isConnected && (
          <button
            className="device-store"
            style={buttonStyle}
            onClick={() => this.withPlatform('handleStorePatchButtonClick')}
            disabled={patchIsStoring}>
            {patchIsStoring ? 'Storing ... ' : 'Store'}
            {patchIsStoring && <i className="loading-spinner"></i> }
          </button>
        )}

        { this.state.askPlatformFor && isConnected && (
          inHeader ? (
            <div style={{ order: 1, flexBasis: '100%', display: 'flex', justifyContent: 'flex-end' }}>
              <div style={{ maxWidth: 360, marginTop: 8, padding: '8px 10px', textAlign: 'left',
                             background: 'rgba(0,0,0,0.75)', color: '#fff', fontSize: 13 }}>
                <PlatformQuestion onChoose={p => this.choosePlatform(p)} />
              </div>
            </div>
          ) : <PlatformQuestion onChoose={p => this.choosePlatform(p)} />
        )}
      </>
    );
  }

  render(){
    const { owlState, connectButton, disconnectButton, style, buttonsOnly, compact } = this.props;

    const {
      firmWareVersion,
      status,
      usage,
      programMessage,
      programError,
      noReply,
      isConnecting,
      isConnected,
      presets,
      activePresetSlot,
      uuid,
    } = owlState;

    // Only Load and Store (and the platform question they may ask), as in the patch page's header.
    if (buttonsOnly) {
      return <div className="owl-device-buttons" style={{ display: 'contents', ...style }}>{this.renderButtons(true)}</div>;
    }

    // Asked for also when it is not shown: My devices records a device by it.
    if (!uuid && isConnected) owl.deviceUUID();

    const loadedPreset = presets.length && presets.find(preset => preset.slot === activePresetSlot);
    const loadedPatchName = !!loadedPreset && loadedPreset.name;
    const label = text => <span className={styles['device-label']}>{text}</span>;
    // Compact (the Play tab): one line for the patch and the firmware, one for CPU and memory, no UUID.
    const otherStatus = (status || []).filter(t => !(compact && usage && (t[0] === 'CPU' || t[0] === 'MEMORY')));

    return (
      <div className="owl-device-control" style={style}>
        { this.renderButtons() }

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
          { compact && loadedPatchName && (<p className="owl-device-loaded"><DeviceValue>{loadedLine(loadedPatchName, firmWareVersion)}</DeviceValue></p>) }
          { compact && !loadedPatchName && firmWareVersion && (<p>{label('Firmware:')}<DeviceValue>{firmWareVersion}</DeviceValue></p>) }
          { !compact && loadedPatchName && (<p>{label('Loaded Patch:')}<DeviceValue>{loadedPatchName}</DeviceValue></p>) }
          { !compact && firmWareVersion && (<p>{label('Firmware:')}<DeviceValue>{firmWareVersion}</DeviceValue></p>) }
          { compact && usage && (<p className="owl-device-usage">{label('CPU/MEM:')}<DeviceValue>{usage.cpu}% / {formatMem(usage.mem)}</DeviceValue></p>) }
          { otherStatus.map((t,i) => { return (<p key={i}>{label(t[0] + ':')}<DeviceValue>{t[1]}</DeviceValue></p>) }) }
          { programMessage && (<p>{label(programMessage[0] + ':')}<DeviceValue>{programMessage[1]}</DeviceValue></p>) }
          { programError && (<p>{label('Error:')}<DeviceValue>{programError}</DeviceValue></p>) }
          { noReply && (<p className="owl-no-reply">{label('No reply:')}<DeviceValue>The device does not answer on any MIDI channel. Check that no other program is using its MIDI port, then disconnect and connect again.</DeviceValue></p>) }
          { !compact && uuid && (<p>{label('Device UUID:')}<DeviceValue>{uuid}</DeviceValue></p>) }
        </div>
      </div>
    );
  }

  // The header's buttons do not poll the device's status; the Play tab and the device page do.
  componentDidMount(){
    if(this.props.owlState.isConnected && !this.props.buttonsOnly){
      owl.pollStatus();
    }
  }

  componentWillUnmount(){
    if(!this.props.buttonsOnly) owl.pollStatusStop();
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
  // Only the Load and Store buttons (the patch page's header).
  buttonsOnly: PropTypes.bool,
  // The Play tab's short form of the device's state.
  compact: PropTypes.bool,
  style: PropTypes.object
}

const mapStateToProps = ({ owlState }) => {
  return {
    owlState
  }
}

export default connect(mapStateToProps, { connectToOwl, disconnectFromOwl, loadAndRunPatchOnDevice, storePatchInDeviceSlot, setDevicePlatform })(OwlControl);
