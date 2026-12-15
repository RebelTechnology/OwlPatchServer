import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import * as owl from 'lib/owlCmd';
import FloatParameter from './FloatParameter/FloatParameter';
import BoolParameter from './BoolParameter/BoolParameter';
import { setWebAudioPatchParameter, setMIDIPatchParameter } from 'actions';
import AddParameterButton from './AddParameterButton/AddParameterButton';
import availableParameterIds from './availableParameterIds';

class PatchParameters extends Component {

  handleEditedParam = (oldParam, editedParam) => {
    const {
      parameters
    } = this.props;

    this.props.onChangeParameters(parameters.map(parameter => {
      if(parameter.id === oldParam.id){
        return {
          ...parameter,
          ...editedParam
        };
      }
      return parameter;
    }));
  }

  handleDeleteParam = id => {
    const {
      parameters
    } = this.props;

    this.props.onChangeParameters(parameters.filter(param => param.id !== id));
  }

  getDisplayNameFromId = (type, fromId) => {
    const idEntry = availableParameterIds[type].filter(({ id }) => id === fromId )[0];
    return idEntry ? idEntry.displayName : undefined;
  }

  handleAddParameterclick = (options={}) => {
    const {
      type,
      availableIds
    } = options;

    if(!availableIds || (type !== 'float' && type !== 'bool')){
      window.alert('unable to add parameter');
      return;
    }

    const availableId = availableIds[0];

    if(typeof availableId === 'undefined'){
      window.alert('unable to add parameter');
      return;
    }

    const parameters = [
      ...this.props.parameters,
      {
        id: availableId.id,
        name: availableId.displayName.split('_')[1],
        io: 'input',
        type
      }
    ];

    this.props.onChangeParameters(parameters);
  }

  // The assignment letter of a parameter id (0 is A, 1 is B, 8 is AA): what the patch calls it, without PARAMETER_.
  letterOf(id) {
    const name = this.getDisplayNameFromId('float', id);
    return name ? name.replace(/^PARAMETER_/, '') : undefined;
  }

  // The emulated patch gets value (a float's percent, 0 to 100; a button's state, 1 or 0) and a connected device
  // gets deviceValue (a float's MIDI value, 0 to 127; a button's 4095 or 0). With onSend (the second patch of the
  // Compare tab) the value goes to onSend instead, and nowhere else.
  sendValue(parameter, value, deviceValue = value) {
    if (this.props.onSend) {
      this.props.onSend(parameter, value);
      return;
    }
    if (this.props.deviceIsConnected) {
      const devParameter = { ...parameter, value: deviceValue };
      this.props.setMIDIPatchParameter(devParameter);
      owl.setParameter(devParameter);
    }
    if (this.props.patchIsActive)
      this.props.setWebAudioPatchParameter({ ...parameter, value });
  }

  consumeParam(p) {
    let r = null;

    if (this.props.param && this.props.param.id === p.id) {
      r = Object.assign({}, this.props.param)

      this.props.param.id = null;
      this.props.param.value = null;
    }

    return r;
  }

  render(){

    const {
      stopAudio,
      patchIsActive,
      deviceIsConnected,
      isSaving,
      editMode,
      parameters,
      showLetters,
    } = this.props;

    const availableFloatIds = availableParameterIds.float.filter(e => parameters.find(p => p.type === 'float' && p.id !== e.id));
    const availableBoolIds = availableParameterIds.bool.filter(e => parameters.find(p => p.type === 'bool' && p.id !== e.id));

    if (this.props.param) {
      const p = parameters.find(x => x.id === this.props.param.id);
      if (p) p.value = this.props.param.value;
    }

    const renderFloatParameters = parameters
      .filter(p => p.type === 'float')
      .sort((a,b) => a.id - b.id)
      .map((p,i) => {
        const available_ids = availableFloatIds.concat([availableParameterIds.float.find(x => x.id === p.id)]);

        return (
          <FloatParameter
            active={patchIsActive || deviceIsConnected}
            value={this.props.values ? (this.props.values[p.id] || 0) : undefined}
            onParamValueChange={ (v, percent) => { this.props.onValueChange(p.id, percent); this.sendValue(p, percent, v); }}
            key={i}
            id={p.id}
            letter={showLetters ? this.letterOf(p.id) : undefined}
            io={p.io}
            isSaving={isSaving}
            name={p.name}
            editMode={editMode}
            onDelete={ () => this.handleDeleteParam(p.id) }
            onEdit={ e => this.handleEditedParam(p,e) }
            availableIds={available_ids}
            min={0}
            max={100}
            param={this.consumeParam(p)}
          />);
      });

    const renderBoolParameters = parameters
      .filter(p => p.type === 'bool')
      .sort((a,b) => a.id - b.id)
      .map((p,i) => {
        const available_ids = availableBoolIds.concat([availableParameterIds.bool.find(x => x.id === p.id)]);

        return (
          <BoolParameter
            key={i}
            isActive={patchIsActive || deviceIsConnected || p.value > 0}
            io={p.io}
            id={p.id}
            name={p.name}
            editMode={editMode}
            isSaving={isSaving}
            onDelete={ () => this.handleDeleteParam(p.id) }
            onEdit={ e => this.handleEditedParam(p,e) }
            availableIds={available_ids}
            onPushButtonDown={() => this.sendValue({ ...p, press: 1 }, 1, 4095)}
            onPushButtonUp={() => this.sendValue({ ...p, press: 0 }, 0, 0)}
            param={this.consumeParam(p)}
          />);
      });

    return (
      <div>
        <div className="flexbox flex-center">
          { renderFloatParameters }
          { editMode && (
            <AddParameterButton
              text="add parameter"
              onClick={ () => this.handleAddParameterclick({ type: 'float', availableIds: availableFloatIds }) }
            />
          )}
        </div>
        <div className="flexbox flex-center">
          { renderBoolParameters }
          { editMode && (
            <AddParameterButton
              text="add button"
              onClick={ () => this.handleAddParameterclick({ type: 'bool', availableIds: availableBoolIds }) }
            />
          )}
        </div>
      </div>
    );
  }

  componentWillUnmount(){
    if (this.props.stopAudio) this.props.stopAudio();
  }
}

PatchParameters.propTypes = {
  stopAudio: PropTypes.func,
  patchIsActive: PropTypes.bool,
  editMode: PropTypes.bool,
  isSaving: PropTypes.bool,
  onChangeParameters: PropTypes.func,
  parameters: PropTypes.array,
  showLetters: PropTypes.bool,
  onSend: PropTypes.func,
  ignoreDevice: PropTypes.bool
};

PatchParameters.defaultProps = {
  onChangeParameters: () => {},
  onValueChange: () => {}
};

// A connected device's parameter changes show on the Play tab's patch, not on the Compare tab's second patch.
const mapStateToProps = ({ owlState: { param } }, { ignoreDevice }) => {
  return {
    param: ignoreDevice ? null : param
  }
};

export default connect(mapStateToProps, { setWebAudioPatchParameter, setMIDIPatchParameter })(PatchParameters);
