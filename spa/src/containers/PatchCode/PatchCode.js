import React, { Component, Suspense, lazy } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import {
  fetchPatchSourceCodeFiles,
  updatePatchSourceCodeFile,
  serverSavePatchFiles
} from 'actions';
import classNames from 'classnames';
import { isGitHubUrl, isHostedUrl } from 'utils';
import { GenPatchFileSVG, Icon, ForkButton } from 'components';
import customHistory from '../../customHistory';
import { editorKindOf } from '../../pdEditor/eligibility';
import { fileTabLabel, sourceFileView, storedFileName, UNSAVED_WARNING } from '../../pdEditor/sourceTab';
import pdfu from 'pd-fileutils';
import AceEditor from 'react-ace';
import 'ace-builds/src-noconflict/mode-c_cpp';
import 'ace-builds/src-noconflict/theme-github';
import 'ace-builds/src-noconflict/theme-monokai';

// The Pd editor (D33 (1)), the same panel as the /patch/:patchSeoName/editor route, in its own chunk.
const PdEditorPanel = lazy(() => import('../../pdEditor/PdEditorPanel'));

class PatchCode extends Component {
  constructor(props){
    super(props);
    this.state = {
      activeTab: 0,
      editModeActive: false,
      editorNightMode: false,
      hasGenDspFile: false,
      patchSourceCodeFilesLoaded: false,
      editorDirty: false,
      editorToolbarSlot: null
    };
    this.handleEditorDirtyChange = this.handleEditorDirtyChange.bind(this);
    this.setEditorToolbarSlot = this.setEditorToolbarSlot.bind(this);
  }

  // The element the Pd editor's button row is rendered into (above the file tabs, where the C++ view has
  // its toolbar, D34 (2)). The panel mounts once it exists, so the row never shows anywhere else.
  setEditorToolbarSlot(el){
    if(el !== this.state.editorToolbarSlot){
      this.setState({ editorToolbarSlot: el });
    }
  }

  handleEditorDirtyChange(editorDirty){
    if(editorDirty !== this.state.editorDirty){
      this.setState({ editorDirty });
    }
    if(this.props.onUnsavedChange){
      this.props.onUnsavedChange(editorDirty);
    }
  }

  patchFilesConstainsGenDsp(files){
    if(!files){
      return false;
    }
    let index;
    return files.some((file, i) => {
      if(!file.fileUrl){
        return false;
      }
      const isGen = /\.gendsp$/i.test(this.getFileName(file.fileUrl));
      if(isGen){
        index = i;
      }
      return isGen;
    }) && {index};
  }

  patchSourceCodeFilesHaveLoaded(files){
    if(!files){
      return false;
    }
    return files.every(file => {
      return !file.isLoading
    });
  }

  ifPatchSourceCodeFilesContainsGenDspSetAsActiveTab({ patchSourceCodeFiles, patch }){
    const { patchSourceCodeFilesLoaded } = this.state;
    if(!patchSourceCodeFiles || !patch || this.state.hasGenDspFile || !patchSourceCodeFilesLoaded || this.state.hasGenDspFile){
      return;
    }
    const hasGenDspFile = this.patchFilesConstainsGenDsp(patchSourceCodeFiles[patch._id]);
    if(hasGenDspFile){
      this.setState({
        hasGenDspFile: true,
        activeTab: hasGenDspFile.index
      });
    }
  }

  handleTabClick(e,tabIndex){
    e.preventDefault();
    e.stopPropagation();
    this.setState({activeTab: tabIndex});
  }

  getFileName(url){
    return url.split('/').slice(-1)[0];
  }

  isGitHubfile(fileUrl){
    if(!fileUrl){
      return false;
    }

    return isGitHubUrl(fileUrl);
  }

  isHostedFile(fileUrl){
    if(!fileUrl){
      return false;
    }

    return isHostedUrl(fileUrl);
  }

  getDownloadUrl(fileUrl){
    if(this.isGitHubfile(fileUrl)){
      return fileUrl.replace('github.com', 'raw.githubusercontent.com').replace('/blob','');
    }
    return fileUrl;
  }

  getSvgString(fileString){
    const pdPatch = pdfu.parse(fileString);
    // this badness because pdfu removes the first random svg on the body when it starts :/
    const randomSvg = document.createElement('svg');
    document.body.insertBefore(randomSvg, document.body.firstChild);
    return pdfu.renderSvg(pdPatch, {svgFile: false});
  }

  handleEditPatchCodeClick(e){
    e.preventDefault();
    e.stopPropagation();
    this.setState({ editModeActive: !this.state.editModeActive });
  }

  editorToggelDayNightMode(e){
    e.preventDefault();
    e.stopPropagation();
    this.setState({ editorNightMode: !this.state.editorNightMode });
  }

  setFlagIfPatchSourceCodeFilesHaveLoaded({ patchSourceCodeFiles, patch }){
    const { patchSourceCodeFilesLoaded } = this.state;
    if(!patch || !patchSourceCodeFiles || patchSourceCodeFilesLoaded){
      return;
    }
    if(this.patchSourceCodeFilesHaveLoaded(patchSourceCodeFiles[patch._id])){
      this.setState({
        patchSourceCodeFilesLoaded: true
      });
    }

  }

  UNSAFE_componentWillUpdate(nextProps, nextState){
    this.setFlagIfPatchSourceCodeFilesHaveLoaded(nextProps);
    this.ifPatchSourceCodeFilesContainsGenDspSetAsActiveTab(nextProps);
    if(nextProps.fileUrls && nextProps.patch && (nextProps.fileUrls !== this.props.fileUrls)){
      this.props.fetchPatchSourceCodeFiles(nextProps.fileUrls, nextProps.patch._id);
    }
  }

  getErrorIfErroredFetchingFile(patchId, activeTab){
    const { patchSourceCodeFiles } = this.props;
    if(!patchId || typeof activeTab === 'undefined' || !patchSourceCodeFiles[patchId] || !patchSourceCodeFiles[patchId][activeTab]){
      return null;
    }
    return patchSourceCodeFiles[patchId][activeTab].errorFetching;
  }

  getActiveTabFileString(patchId, activeTab){
    const { patchSourceCodeFiles } = this.props;
    if(!patchId || typeof activeTab === 'undefined' || !patchSourceCodeFiles[patchId] || !patchSourceCodeFiles[patchId][activeTab]){
      return null;
    }
    return patchSourceCodeFiles[patchId][activeTab].fileString;
  }

  getOnlyHostedFiles(fileList){
    return fileList.filter(file => {
      return this.isHostedFile(file.fileUrl);
    });
  }

  handlePatchCodeFileChange(index, newFileString){
    const { patch, updatePatchSourceCodeFile } = this.props;
    updatePatchSourceCodeFile(patch._id, index, newFileString);
  }

  handleSavePatchFiles(e){
    const { serverSavePatchFiles, patch, patchSourceCodeFiles } = this.props;
    const fileList = this.getOnlyHostedFiles(patchSourceCodeFiles[patch._id]);
    serverSavePatchFiles(patch, fileList);
  }

  handleSaveAndCompilePatchFiles(e, options={}){
    if(options.unsavedFileChanges){
      const { serverSavePatchFiles, patch, patchSourceCodeFiles } = this.props;
      const fileList = this.getOnlyHostedFiles(patchSourceCodeFiles[patch._id]);
      serverSavePatchFiles(patch, fileList, {compile: true});
    } else {
      this.props.onCompileClick(e);
    }
  }

  handleAddFileClick(){
    if(this.state.editorDirty && !window.confirm(UNSAVED_WARNING)){
      return;
    }
    customHistory.push('/edit-patch/'+ this.props.patch.seoName);
  }

  getPatchCodeHasBeenEdited(files = []){
    return files.some(file => file.edited);
  }

  render(){
    const { fileUrls, patchSourceCodeFiles, patch, canEdit, signedIn } = this.props;
    const { activeTab, editModeActive, editorNightMode } = this.state;

    if(!fileUrls){
      return null;
    }

    const errorFetchingFile = this.getErrorIfErroredFetchingFile(patch._id, activeTab);
    const activeTabFileString = this.getActiveTabFileString(patch._id, activeTab);
    const isGitHubfile = this.isGitHubfile(fileUrls[activeTab]);
    const activeTabFileName = fileUrls.length && this.getFileName(fileUrls[activeTab]);
    const filesAreSaving = patchSourceCodeFiles[patch._id] && patchSourceCodeFiles[patch._id].some(file => file.isSaving);
    const views = fileUrls.map(fileUrl => sourceFileView(patch, fileUrl));
    const activeView = views[activeTab];
    // One editor for the patch's whole stored Pd set, mounted from the first time a Pd file tab shows and
    // kept mounted (hidden) on the other tabs, so its unsaved edits survive a file tab change. A Pd file
    // tab shows that file in it: the main file, or an abstraction opened on top of it. Its layout is the
    // C++ view's (D34 (2)): its button row (Save, Compile or Sign in to compile, the note) under the
    // heading, then the file tabs, then the editor in the tab content, without its own canvas tabs
    // (D34 (5)).
    const editorKind = editorKindOf(patch);
    const showsEditor = activeView === 'editor';
    if(showsEditor){
      this.editorFile = storedFileName(patch, fileUrls[activeTab]);
    }
    const mountEditor = !!this.editorFile && views.includes('editor');
    const isPdFile = activeView === 'pd-drawing';
    const isGenFile = /\.gendsp$/i.test(activeTabFileName); //  || /\.maxpat$/i.test(activeTabFileName) || /\.maxproj$/i.test(activeTabFileName); fix GenPatchFileSVG to support maxpat and maxproj structures
    const isBinFile = /\.wav$/i.test(activeTabFileName) || /\.bin$/i.test(activeTabFileName);
    const unsavedFileChanges = patchSourceCodeFiles[patch._id] && this.getPatchCodeHasBeenEdited(patchSourceCodeFiles[patch._id]);
    const isHostedFile = this.isHostedFile(fileUrls[activeTab]);
    const editorReadOnly = !canEdit || filesAreSaving || !isHostedFile || !editModeActive;
    let pdPatchSvg = null;
    let genFileJson;
    const showPatchCodeEditControls = !isPdFile && !showsEditor && !isGenFile && !isBinFile;

    if(isPdFile && typeof activeTabFileString === 'string' && activeTabFileString !== 'Loading...'){
      pdPatchSvg = <div dangerouslySetInnerHTML={{__html: this.getSvgString(activeTabFileString)}} />
    }

    if(isGenFile && activeTabFileString){
      genFileJson = JSON.parse(activeTabFileString);
    }

    const tabNavItems = fileUrls.map((fileUrl, i )=> {
      const fileName = this.getFileName(fileUrl);
      return (
        <li onClick={(e) => this.handleTabClick(e,i)} key={i} className={ classNames({active: (i === activeTab)}) }>
          <span>{fileTabLabel(fileUrl)}</span>
          { i === activeTab && (
            <a onClick={(e)=> e.stopPropagation()} target="_blank" download={fileName} className="file-download-link" href={this.getDownloadUrl(fileUrl)}></a>
          )}
        </li>
      )
    });

    return (
      <div id="git-code">
          <h2 className="bolder">Patch code</h2>
          { mountEditor && (
            <div
              ref={this.setEditorToolbarSlot}
              className="pd-editor-toolbar-slot"
              style={showsEditor ? {marginBottom: '10px'} : {display: 'none'}}
            />
          )}
          { (canEdit || signedIn) && !showsEditor && (
            <h6 className="patchcode-toolbar" style={{marginBottom: '10px'}}>
              { canEdit && showPatchCodeEditControls && (
                <button
                  onClick={e => this.handleEditPatchCodeClick(e)}
                  disabled={filesAreSaving}
                  style={ editModeActive ? {backgroundColor: '#c52374', borderBottomColor: '#86154e'} : {} }
                  className="btn-large edit-patch-code">
                  { editModeActive ? 'EDITING' : 'EDIT'}
                </button>
              )}
              { canEdit && showPatchCodeEditControls && (
                <button
                  onClick={e => this.handleSavePatchFiles(e)}
                  disabled={filesAreSaving || !unsavedFileChanges}
                  className="btn-large save-patch-code">
                  {filesAreSaving ? '. . . SAVING': 'SAVE'}
                  {filesAreSaving && <i className="loading-spinner"></i>}
                </button>
              )}
              { canEdit && (
                <button
                  onClick={e => this.handleSaveAndCompilePatchFiles(e, {unsavedFileChanges})}
                  disabled={filesAreSaving || patch.isCompiling}
                  className="btn-large save-and-compile-patch-code">
                  {unsavedFileChanges ? 'SAVE & COMPILE' : 'COMPILE' }
                  { (filesAreSaving || patch.isCompiling) && <i className="loading-spinner"></i> }
                </button>
              )}
              { signedIn && <ForkButton patch={patch} className="btn-large fork-button" /> }
              <button
                onClick={e => this.editorToggelDayNightMode(e)}
                className="btn-large">
                {editorNightMode ? 'DAY': 'NIGHT'}
              </button>
            </h6>
          )}

          <div id="github-files" className={ classNames({'edit-mode': editModeActive }) }>
            <ul className="tab-nav">
              {tabNavItems}
              {canEdit && (
                <li onClick={ e => this.handleAddFileClick()}>
                  <Icon name="edit" size={14} />
                </li>
              )}
            </ul>
            <div className="tab-content" style={editorNightMode ? {backgroundColor: '#272822'} : {}}>
              { errorFetchingFile }

              { isGitHubfile && <a href={fileUrls[activeTab]} target="_blank" className="github-link">Open this file on GitHub</a> }

              { showPatchCodeEditControls && (activeTabFileString === '' || activeTabFileString) && (
                <AceEditor
                  mode="c_cpp"
                  theme={ editorNightMode ? 'monokai' : 'github'}
                  width="100%"
                  height="800px"
                  readOnly={editorReadOnly}
                  onChange={ val => this.handlePatchCodeFileChange(activeTab, val)}
                  value={activeTabFileString}
                  name="ace-editor-unique-id"
                  className="ace-editor"
                  style={{zIndex: '0'}}
                  editorProps={{$blockScrolling: 'Infinity'}}
                />)
              }

              { isPdFile && pdPatchSvg }

              { isGenFile && genFileJson && <GenPatchFileSVG data={genFileJson} /> }

              { mountEditor && this.state.editorToolbarSlot && (
                <div className="patch-source-pd-editor" style={showsEditor ? {} : {display: 'none'}}>
                  <Suspense fallback={<p className="pd-editor-loading">Loading the editor…</p>}>
                    <PdEditorPanel
                      patch={patch}
                      kind={editorKind}
                      file={this.editorFile}
                      returnTo={'/patch/' + patch.seoName + '#Source'}
                      onDirtyChange={this.handleEditorDirtyChange}
                      toolbarTarget={this.state.editorToolbarSlot}
                      canvasTabs={false}
                      controls={signedIn ? <ForkButton patch={patch} className="btn-large fork-button" /> : null}
                      frameStyle={{ height: '70vh', minHeight: 480 }}
                    />
                  </Suspense>
                </div>
              )}

            </div>
          </div>
      </div>
    );
  }

  componentDidMount(){
    const {
      fileUrls,
      patch
    } = this.props;
    if(patch && fileUrls){
      this.props.fetchPatchSourceCodeFiles(fileUrls, patch._id);
    }
    this.setFlagIfPatchSourceCodeFilesHaveLoaded(this.props);
    this.ifPatchSourceCodeFilesContainsGenDspSetAsActiveTab(this.props);
  }

}

PatchCode.propTypes = {
  fileUrls: PropTypes.array,
  patch: PropTypes.object,
  canEdit: PropTypes.bool,
  // Signed in: the FORK button, between COMPILE and NIGHT.
  signedIn: PropTypes.bool,
  onCompileClick: PropTypes.func,
  onUnsavedChange: PropTypes.func
}

const mapStateToProps = ({ patchSourceCodeFiles }) => {
  return {
    patchSourceCodeFiles
  }
}

export default connect(mapStateToProps, {
  fetchPatchSourceCodeFiles,
  updatePatchSourceCodeFile,
  serverSavePatchFiles
})(PatchCode);
