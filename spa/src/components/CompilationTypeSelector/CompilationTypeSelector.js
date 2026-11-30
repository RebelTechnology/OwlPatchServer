import React, { Component } from 'react';
import PropTypes from 'prop-types';

// Every type the API takes (api/lib/patch-field-validators.js). `pdlang` is a Pd patch for the pdlang compiler,
// built by the pd-editor in the browser; the compiler service has no device build for it yet
// (PUT /builds/:id answers 501).
const ALL_COMPILATION_TYPES = ['cpp', 'pd', 'heavy', 'faust', 'gen', 'maximilian', 'soul', 'pdlang'];
const NO_DEVICE_BUILD = ['pdlang'];

class CompilationTypeSelector extends Component {

  /** Whether patches of this type can be compiled for the device (the "Compile" buttons). */
  static hasDeviceBuild(compilationType){
    return !NO_DEVICE_BUILD.includes(String(compilationType || '').toLowerCase());
  }

  getFileExtension(fileName){
    const dotIndex = fileName.lastIndexOf('.');
    if( dotIndex === -1){
      return null;
    } else {
      return fileName.substr(dotIndex + 1);
    }
  }

  getCompilationTypeFromMainFileName(mainFileName){
    switch(this.getFileExtension(mainFileName)){
      case 'gendsp':
        return 'gen';
      case 'genexpr':
        return 'gen';
      case 'maxpat':
        return 'gen';
      case 'maxproj':
        return 'gen';
      case 'dsp':
        return 'faust';
      case 'soul':
        return 'soul';
      case 'soulpatch':
        return 'soul';
      case 'pd':
        return 'pd';
      default:
        return 'cpp';
    };
  }

  checkAndUpdateCompilatonType(mainFileName){
    // todo: find out why this is not called
    const newCompilationType = this.getCompilationTypeFromMainFileName(mainFileName);
    this.props.onCompilationTypeChange(newCompilationType);
  }

  UNSAFE_componentWillReceiveProps(nextProps){
    if(this.props.compilationType === 'cpp' && !this.props.mainSourceFile && nextProps.mainSourceFile && nextProps.mainSourceFile.name){
      this.checkAndUpdateCompilatonType(nextProps.mainSourceFile.name);
    }
  }

  render(){
    const { onCompilationTypeChange, compilationType, mainSourceFile } = this.props;
    const allCompilationTypes = ALL_COMPILATION_TYPES;

    return (
      <fieldset>
        <legend>Compilation Type</legend>
        <div className="row">
          <label>Type</label>
          <select
            style={{fontSize: '18px'}}
            name="compilationtype"
            onChange={(e) => onCompilationTypeChange(e.target.value)}
            value={compilationType}>
            { allCompilationTypes.map(type => {
                return (<option key={type} value={type}>{type}</option>);
              })
            }
          </select>
        </div>
        { CompilationTypeSelector.hasDeviceBuild(compilationType) ? null : (
          <div className="info-message no-device-build" style={{ marginBottom: '15px' }}>
            A {compilationType} patch has no device build yet: it is compiled in the browser by the Pd editor.
          </div>
        ) }
      </fieldset>
    );
  }

  componentDidMount(){
    const {
      compilationType,
      mainSourceFile
    } = this.props;

    if(!compilationType && mainSourceFile && mainSourceFile.name){
      this.checkAndUpdateCompilatonType(mainSourceFile.name);
    }
  }

}

CompilationTypeSelector.propTypes = {
  compilationType: PropTypes.string,
  mainSourceFile: PropTypes.object,
  onCompilationTypeChange: PropTypes.func
};

export default CompilationTypeSelector;
