import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { setDeviceSetting, setDeviceMidiChannel, storeDeviceSettings, resetDeviceSettings } from 'actions';
import DeviceValue from '../../OwlControl/DeviceValue';
import * as owl from '../../../lib/owlCmd';
import {
  REPORTED_SETTINGS,
  codecSupport,
  gainRange,
  formatSetting,
  supportsBlockSize,
  blockSizeChoices,
  blockLatency,
  formatLatency,
  MIDI_CHANNELS,
  midiChannelLabel
} from '../../../lib/deviceSettings';
import {
  SYSEX_CONFIGURATION_CODEC_BYPASS,
  SYSEX_CONFIGURATION_CODEC_SWAP,
  SYSEX_CONFIGURATION_CODEC_INPUT_GAIN,
  SYSEX_CONFIGURATION_CODEC_OUTPUT_GAIN,
  SYSEX_CONFIGURATION_CODEC_HIGHPASS
} from '../../../lib/openWareMidi';
import styles from './DeviceSettings.module.css';

const GROUPS = [
  { title: 'Audio', names: ['FS', 'BD', 'DF', 'BS'] },
  { title: 'Controls', names: ['PC', 'BL'] },
  { title: 'CV', names: ['IO', 'IS', 'OO', 'OS'] }
];

const definition = name => REPORTED_SETTINGS.find(s => s.name === name);

// The settings of the connected device: what it reports, read-only, and what can be set on it. See
// docs/device-page.md. A setting the device cannot report has controls here and no value; a "Sent" notice
// after a change says what was sent, and is not a reading.
class DeviceSettings extends Component {
  constructor(props) {
    super(props);

    this.state = {
      notice: null,
      inputGain: '',
      outputGain: '',
      inputChannel: '',
      outputChannel: '',
      blockSize: ''
    };
  }

  componentDidMount() {
    if (this.props.isConnected) owl.requestDeviceSettings();
  }

  componentDidUpdate(previous) {
    if (this.props.isConnected && (!previous.isConnected || previous.targetId !== this.props.targetId))
      owl.requestDeviceSettings();
  }

  sent(text) {
    this.setState({ notice: `Sent to the device: ${text}.` });
  }

  setSetting(name, value, text) {
    this.props.setDeviceSetting(name, value);
    this.sent(text);
  }

  toggle(name, label) {
    const next = this.props.settings[name] ? 0 : 1;
    this.setSetting(name, next, `${label} ${next ? 'on' : 'off'}`);
  }

  setGain(key, name, label) {
    const value = parseInt(this.state[key], 10);
    if (Number.isNaN(value)) return;
    this.setSetting(name, value, `${label} ${value}`);
  }

  setBlockSize() {
    const value = parseInt(this.state.blockSize, 10);
    if (Number.isNaN(value)) return;
    this.setSetting('BS', value, `block size ${value} samples`);
  }

  setChannel(direction) {
    const key = direction + 'Channel';
    const channel = parseInt(this.state[key], 10);
    if (Number.isNaN(channel)) return;
    this.props.setDeviceMidiChannel(direction, channel);
    this.sent(`MIDI ${direction} channel ${midiChannelLabel(channel)}`);
  }

  handleStore() {
    if (!window.confirm('Write the device settings to its flash, so that they are kept when it restarts?')) return;
    this.props.storeDeviceSettings();
    this.setState({ notice: 'Sent to the device: store settings.' });
  }

  handleReset() {
    if (!window.confirm('Return all device settings to their defaults? The patch restarts.')) return;
    this.props.resetDeviceSettings();
    this.setState({ notice: 'Sent to the device: reset settings. The settings are read again when the device answers.' });
  }

  renderValue(name) {
    const def = definition(name);
    if (name === 'BS') return this.renderBlockSize(def);
    return <tr key={name}><td>{def.label}</td><td><DeviceValue>{formatSetting(def, this.props.settings[name])}</DeviceValue></td></tr>;
  }

  // The block size is changed only on firmware that reports it; the page then shows the size the device reports
  // after the change, not the one chosen.
  renderBlockSize(def) {
    const { settings } = this.props;
    const supported = supportsBlockSize(settings);

    return (
      <tr key="BS">
        <td>{def.label}</td>
        <td>
          <DeviceValue>{formatSetting(def, settings.BS)}</DeviceValue>
          {supported && (
            <div>
              <select value={this.state.blockSize} aria-label="New block size"
                      onChange={e => this.setState({ blockSize: e.target.value })}>
                <option value="">Choose</option>
                {blockSizeChoices(settings.BS).map(size => <option key={size} value={size}>{size} samples</option>)}
              </select>
              <button onClick={() => this.setBlockSize()} disabled={this.state.blockSize === ''}>Set</button>
            </div>
          )}
        </td>
      </tr>
    );
  }

  renderLatency() {
    const { settings } = this.props;
    if (!supportsBlockSize(settings)) return null;

    const rate = settings.FS;
    return (
      <div className={styles['table-wrapper']}>
        <table>
          <caption>Latency</caption>
          <tbody>
            {blockSizeChoices(settings.BS).map(size => (
              <tr key={size}>
                <td>{size} samples{size === settings.BS ? ' (current)' : ''}</td>
                <td><DeviceValue>{formatLatency(blockLatency(size, rate))}</DeviceValue></td>
              </tr>
            ))}
            <tr>
              <td colSpan="2">
                <span className={styles.note}>
                  One block of output: the block size divided by the sample rate
                  {rate > 0 ? ` (${rate} Hz)` : ', which the device has not reported'}. The codec and the
                  input add to it.
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  renderCodec() {
    const { firmWareVersion, settings } = this.props;
    const support = codecSupport(firmWareVersion);

    if (!support)
      return <div className={styles.waiting}>Waiting for the device to report which codec settings it has.</div>;

    const { min, max } = gainRange(firmWareVersion);
    const rows = [];
    const flag = (name, label, note) => rows.push(
      <tr key={name}>
        <td>{label}</td>
        <td>
          <DeviceValue>{formatSetting(definition(name), settings[name])}</DeviceValue>
          <div>
            <button onClick={() => this.toggle(name, label)} disabled={settings[name] === undefined}>
              {settings[name] ? 'Switch off' : 'Switch on'}
            </button>
          </div>
          {note && <span className={styles.note}>{note}</span>}
        </td>
      </tr>
    );
    const gain = (key, name, label) => rows.push(
      <tr key={name}>
        <td>{label}</td>
        <td>
          <input type="number" min={min} max={max} step="1" value={this.state[key]} aria-label={label}
                 onChange={e => this.setState({ [key]: e.target.value })} />
          <button onClick={() => this.setGain(key, name, label)} disabled={this.state[key] === ''}>Set</button>
          <span className={styles.note}>{min} to {max}. The device does not report its {label.toLowerCase()}.</span>
        </td>
      </tr>
    );

    if (support.bypass) flag(SYSEX_CONFIGURATION_CODEC_BYPASS, 'Codec bypass', 'Passes the input straight to the output.');
    if (support.swap) flag(SYSEX_CONFIGURATION_CODEC_SWAP, 'Codec left/right swap');
    if (support.inputGain) gain('inputGain', SYSEX_CONFIGURATION_CODEC_INPUT_GAIN, 'Input gain');
    if (support.outputGain) gain('outputGain', SYSEX_CONFIGURATION_CODEC_OUTPUT_GAIN, 'Output gain');
    if (support.highPass) rows.push(
      <tr key="HP">
        <td>Input high-pass filter</td>
        <td>
          <button onClick={() => this.setSetting(SYSEX_CONFIGURATION_CODEC_HIGHPASS, 1, 'high-pass filter on')}>Enable</button>
          <button onClick={() => this.setSetting(SYSEX_CONFIGURATION_CODEC_HIGHPASS, 0, 'high-pass filter off')}>Disable</button>
          <span className={styles.note}>The device does not report whether the filter is on.</span>
        </td>
      </tr>
    );

    if (rows.length === 0)
      return <div className={styles.waiting}>This device has no codec settings.</div>;

    return (
      <div className={styles['table-wrapper']}>
        <table>
          <caption>Codec</caption>
          <tbody>{rows}</tbody>
        </table>
      </div>
    );
  }

  renderChannel(direction, label) {
    const key = direction + 'Channel';

    return (
      <tr key={direction}>
        <td>{label}</td>
        <td>
          <select value={this.state[key]} aria-label={label} onChange={e => this.setState({ [key]: e.target.value })}>
            <option value="">Choose</option>
            {MIDI_CHANNELS.map(c => <option key={c} value={c}>{midiChannelLabel(c)}</option>)}
          </select>
          <button onClick={() => this.setChannel(direction)} disabled={this.state[key] === ''}>Set</button>
          <span className={styles.note}>The device does not report its MIDI channels.</span>
        </td>
      </tr>
    );
  }

  render() {
    const { isConnected, settings } = this.props;

    if (!isConnected) return null;

    return (
      <div className={styles['device-settings']}>
        {this.state.notice && <div className={styles.notice} role="status">{this.state.notice}</div>}

        {GROUPS.map(group => (
          <div className={styles['table-wrapper']} key={group.title}>
            <table>
              <caption>{group.title}</caption>
              <tbody>{group.names.map(name => this.renderValue(name))}</tbody>
            </table>
          </div>
        ))}
        {Object.keys(settings).length === 0 && (
          <div className={styles.waiting}>Waiting for the device to report its settings. Refresh asks again.</div>
        )}

        {this.renderLatency()}

        {this.renderCodec()}

        <div className={styles['table-wrapper']}>
          <table>
            <caption>MIDI</caption>
            <tbody>
              {this.renderChannel('input', 'MIDI input channel')}
              {this.renderChannel('output', 'MIDI output channel')}
            </tbody>
          </table>
        </div>

        <div className={styles['table-wrapper']}>
          <table>
            <caption>Keep or reset</caption>
            <tbody>
              <tr>
                <td>Store settings</td>
                <td>
                  <button onClick={() => this.handleStore()}>Store</button>
                  <span className={styles.note}>Writes the settings the device holds now to its flash, so they are kept when it restarts.</span>
                </td>
              </tr>
              <tr>
                <td>Reset settings</td>
                <td>
                  <button onClick={() => this.handleReset()}>Reset</button>
                  <span className={styles.note}>Returns every setting to its default and restarts the patch. The defaults are not stored until you store them.</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }
}

DeviceSettings.propTypes = {
  isConnected: PropTypes.bool,
  targetId: PropTypes.any,
  settings: PropTypes.object,
  firmWareVersion: PropTypes.string
};

const mapStateToProps = ({ owlState: { isConnected, targetId, settings, firmWareVersion } }) => ({
  isConnected, targetId, settings: settings || {}, firmWareVersion
});

export default connect(mapStateToProps, {
  setDeviceSetting,
  setDeviceMidiChannel,
  storeDeviceSettings,
  resetDeviceSettings
})(DeviceSettings);
