import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import {
  fetchPatchDetails,
  fetchTags,
  deletePatch,
  compilePatch,
  serverUpdatePatch,
  setPatchStarAndSendToSever
} from 'actions';
import classNames from 'classnames';
import { Tag, PatchStats, PatchTileSmall, PatchSoundcloud, PatchPreviewAudio, PatchDetailsTile, PatchFork, RelatedPatches, RunBadges } from 'components';
import { PatchPreview, PatchCode } from 'containers';
import customHistory from '../../customHistory';
import { useParams } from 'react-router-dom';
import AddToRack from '../RackPage/AddToRack';
import withRouter from '../../lib/withRouter';
import { TABS, tabFromHash, isLegacyTabHash } from '../../lib/patchTabs';
import { parseCompareParams } from '../../lib/shareLink';
import { canKeepClip } from '../../lib/clipRecorder';
import { publishChecks, hasSysexBuild } from '../../lib/publishCheck';
import { safeGithubUrl } from '../../lib/githubUrl';
import { TILE_BACKGROUND, TILE_COLOUR, instructionsText } from '../../lib/tileColours';


// The Fork button is hidden for now; the fork count, the "Forked from" link and POST /api/patch/:id/fork stay.
// Set to true to show it again on the Code tab.
const SHOW_FORK_BUTTON = false;

class PatchDetailsPage extends Component {

  constructor(props){
    super(props);
    const { routeParams, patchDetails } = props;
    let patch = {};

    if(routeParams && patchDetails && patchDetails.patches && routeParams.patchSeoName){
      patch = patchDetails.patches[routeParams.patchSeoName] || {};
    }

    const {
      description='',
      instructions='',
      name='',
      published,
      licence='',
      soundcloud=[],
      parameters=[],
      tags=[]
    } = patch;


    this.state = {
      activeTab: 0,
      keptPreviewUrl: undefined, // set when a clip is kept or removed on this page; undefined means the patch's own
      showingAbout: true,
      description,
      instructions,
      published,
      licence,
      name,
      editMode: false,
      soundcloud,
      parameters,
      tags,
      sourceVisited: false,
      sourceUnsaved: false
    };
    this.handleSourceUnsavedChange = sourceUnsaved => this.setState({ sourceUnsaved });
  }

  patchIsCached(patchSeoName){
    const patchDetails = this.props.patchDetails.patches[patchSeoName];
    return !!(patchDetails && patchDetails.seoName && patchDetails._id);
  }

  currentUserCanEdit(patch){
    if(!patch){
      return false;
    }
    const { currentUser: user } = this.props;
    const { author } = patch;
    if(author && (user.ID || user.display_name)){
      return author.name === user.display_name || author.wordpressId === user.ID;
    }
    return false;
  }

  getCurrentUserStarForThisPatch(patch, currentUser){
    if (!patch || !patch.starList || !currentUser){
      return false;
    }
    return patch.starList.find(star => star.userId === currentUser.ID);
  }

  handleCompileClick(e,patch){
    e.preventDefault();
    this.props.compilePatch(patch);
  }

  handleDeletePatchClick(e, patch){
    e.preventDefault();
    this.props.deletePatch(patch, {redirect: 'my-patches'});
  }

  handlePatchDetailsDescriptionChange(description){
    this.setState({
      description
    });
  }

  handlePatchDetailsInstructionsChange(instructions){
    this.setState({
      instructions
    });
  }

  handleChangeLicence(licence){
    this.setState({
      licence
    });
  }

  // The checks a private patch must pass to be published, on what is in the form now.
  currentPublishChecks(patch){
    const { description, instructions, parameters } = this.state;
    return publishChecks({ description, instructions, parameters }, { hasSysex: hasSysexBuild(patch) });
  }

  // Published only if the patch already is, or passes every check (the API refuses it otherwise).
  effectivePublished(patch){
    const { published } = this.state;
    return !!published && (!!(patch && patch.published) || this.currentPublishChecks(patch).every(check => check.ok));
  }

  handleChangePublished(published){
    this.setState({
      published
    });
  }

  handleUpdatePatchDetails(properties){
    const { routeParams: {patchSeoName}, patchDetails } = this.props;
    const patch = patchDetails.patches[patchSeoName];

    this.props.serverUpdatePatch({
      ...patch,
      ...properties
    });
  }

  handleStarClick(e, patch, starForThisPatch){
    e.stopPropagation();
    const { currentUser, setPatchStarAndSendToSever } = this.props;
    const star = starForThisPatch || { userId: currentUser.ID };
    setPatchStarAndSendToSever({
      star,
      add: !starForThisPatch,
      patchSeoName: patch.seoName,
      patchId: patch._id
    });
  }

  handleOnEditPatchClick(){
    this.handleChangeTab(null, 0, "About");

    this.setState({
      editMode: true
    });
  }

  handleOnCancelEditPatchClick(){
    //revert state
    const { routeParams, patchDetails } = this.props;
    const patch = patchDetails.patches[routeParams.patchSeoName] || {};

    const {
      description='',
      instructions='',
      name='',
      published,
      licence='',
      soundcloud=[],
      parameters=[],
      tags=[]
    } = patch;

    this.setState({
      description,
      instructions,
      published,
      licence,
      name,
      editMode: false,
      soundcloud,
      parameters,
      tags
    });
  }

  handleOnSavePatchClick(){
    const {
      instructions,
      description,
      name,
      licence,
      soundcloud,
      parameters,
      tags
    } = this.state;
    const { routeParams: { patchSeoName }, patchDetails } = this.props;
    const saved = patchDetails.patches[patchSeoName] || {};
    const published = this.effectivePublished(saved);

    const filteredSoundcloudUrls = soundcloud.filter(url => /^https:\/\/soundcloud\.com\/.+\/.+/.test(url));

    this.setState({
      soundcloud: filteredSoundcloudUrls
    });

    this.handleUpdatePatchDetails({
      instructions,
      description,
      name,
      published,
      soundcloud: filteredSoundcloudUrls,
      parameters,
      tags,
      // A patch with no licence is not given one by an edit that leaves the field empty.
      ...(licence !== (saved.licence || '') ? { licence } : {})
    });

  }

  handlePatchNameChange(name){
    if (!name.match("^[a-zA-Z0-9\\[\\]._ -]+$")) {
      alert("Invalid patch name. Alphanumeric characters and . _ - and [ ] are accepted.");
      return false;
    }

    this.setState({
      name
    });
  }
    
  handleChangeSoundCloudArr(soundcloud){
    this.setState({
      soundcloud
    });
  }

  handleChangeParameters(parameters){
    this.setState({
      parameters
    });
  }

  handleChangeTab(_,activeTab,name,replace){
    let showingAbout, showingCode, showingEdit, showingPlay, showingCompare = false;

    const { routeParams: { patchSeoName }, location } = this.props;

    switch (name) {
    case 'Code':
      showingCode = true;
      break;

    case 'Edit':
      showingEdit = true;
      break;

    case 'Play':
      showingPlay = true;
      break;

    case 'Compare':
      showingCompare = true;
      break;

    default:
    case 'About':
      showingAbout = true;
      break;
    }

    this.setState({
      showingAbout,
      showingCode,
      showingPlay,
      showingCompare,
      showingEdit,
      activeTab,
      sourceVisited: this.state.sourceVisited || !!showingCode,
    });

    // The query string stays with the page.
    const search = (location && location.search) || '';
    const path = '/patch/' + patchSeoName + search + '#' + name;
    if(replace){
      customHistory.replace(path);
    } else {
      customHistory.push(path);
    }
  }

  handleChangeTags(tags){
    this.setState({
      tags
    });
  }

  componentDidUpdate(prevProps){
    const hash = this.props.location && this.props.location.hash;
    const prevHash = prevProps.location && prevProps.location.hash;
    // Back and forward buttons, and links to old tab names, change only the hash.
    if(hash !== prevHash && tabFromHash(hash) && tabFromHash(hash) !== TABS[this.state.activeTab]){
      this.openTabFromHash(hash);
    }
  }

  UNSAFE_componentWillReceiveProps(nextProps){
    const {
      patchDetails,
      patchDetails: {
        patchSeoNameChanged
      },
      routeParams: { patchSeoName }
    } = this.props;

    const {
      patchDetails: nextPatchDetails,
      routeParams: { patchSeoName: nextPatchSeoName }
    } = nextProps;

    const thisPatch = patchDetails.patches[patchSeoName];
    const nextPatch = nextPatchDetails.patches[nextPatchSeoName];

    if(nextProps.patchDetails.patchSeoNameChanged && !patchSeoNameChanged){
      this.props.router.push('/patch/' + nextProps.patchDetails.patchSeoNameChanged);
    }

    if(nextPatch && thisPatch){
      if(nextPatch.description !== thisPatch.description){
        this.setState({
          description: nextPatch.description
        });
      }

      if(nextPatch.instructions !== thisPatch.instructions){
        this.setState({
          instructions: nextPatch.instructions
        });
      }

      if(nextPatch.name !== thisPatch.name){
        this.setState({
          name: nextPatch.name
        });
      }

      if(nextPatch.licence !== thisPatch.licence){
        this.setState({
          licence: nextPatch.licence || ''
        });
      }

      if(nextPatch.published !== thisPatch.published){
        this.setState({
          published: nextPatch.published
        });
      }

    } else if(nextPatch && !thisPatch){
      this.setState({
        instructions: nextPatch.instructions,
        description: nextPatch.description,
        name: nextPatch.name,
        published: nextPatch.published,
        licence: nextPatch.licence || '',
        soundcloud: nextPatch.soundcloud || [],
        parameters: nextPatch.parameters || [],
        tags: nextPatch.tags || []
      });
    }

    if(!nextProps.patchDetails.isSaving && this.props.patchDetails.isSaving){
      this.setState({
        editMode: false
      });
    }
  }

  render(){
    const {
      patchDetails,
      currentUser ,
      routeParams: { patchSeoName },
      availableTags
    } = this.props;

    const {
      activeTab,
      instructions,
      description,
      editMode,
      name,
      published,
      licence,
      soundcloud,
      parameters,
      tags,
      showingAbout,
      showingPlay,
      showingCode,
      showingEdit,
      sourceVisited,
    } = this.state;

    const patch = patchDetails.patches[patchSeoName];
    const canEdit = currentUser.isAdmin || this.currentUserCanEdit(patch);
    const keepClip = canKeepClip(currentUser, patch);
    const previewAudioUrl = this.state.keptPreviewUrl === undefined ? (patch && patch.previewAudioUrl) : (this.state.keptPreviewUrl || undefined);
    const starForThisPatch = this.getCurrentUserStarForThisPatch(patch, currentUser);
    const starred = !!starForThisPatch;
    const tab = null;

    if(!patch){
      return <div />
    }

    return (
      <div className="wrapper flexbox">
        <div className="content-container">

          <div className="patch-library">
            <PatchTileSmall
              patch={patch}
              patchName={name}
              canEdit={canEdit}
              editMode={editMode}
              tags={tags}
              description={description}
              availableTagList={availableTags.items}
              onChangeTags={tags => this.handleChangeTags(tags)}
              isSaving={patchDetails.isSaving}
              onEditClick={() => this.handleOnEditPatchClick()}
              onSaveClick={() => this.handleOnSavePatchClick()}
              onCancelClick={() => this.handleOnCancelEditPatchClick()}
              onDeletePatchClick={(e)=>this.handleDeletePatchClick(e,patch)}
              onPatchNameChange={patchName => this.handlePatchNameChange(patchName)}
              onDescriptionChange={description => this.handlePatchDetailsDescriptionChange(description)}
              onChangePublished={published => this.handleChangePublished(published)}
              onStarClick={(e)=> this.handleStarClick(e,patch, starForThisPatch)}
              starred={starred}
              published={this.effectivePublished(patch)}
              publishChecks={editMode ? this.currentPublishChecks(patch) : undefined}
              licence={editMode ? licence : (patch.licence || '')}
              onLicenceChange={licence => this.handleChangeLicence(licence)}
            />

            <ul className="tab-nav">
              {
                TABS
                  .concat(canEdit ? [] : [])
                  .map((t,i) => (
                    <li onClick={(e) => this.handleChangeTab(e,i,t)}
                        key={i}
                        className={ classNames({active: (i === activeTab)}) }>
                      <span>{t}</span>
                    </li>
                  ))
              }
            </ul>

            <PatchFork patch={patch} signedIn={!!currentUser.ID} showButton={SHOW_FORK_BUTTON && showingCode} />

            { safeGithubUrl(patch.githubUrl) && (
              <p id="patch-github" style={{ margin: '8px 10px', fontSize: '14px' }}>
                <a href={safeGithubUrl(patch.githubUrl)} rel="noopener noreferrer" target="_blank">GitHub: {safeGithubUrl(patch.githubUrl)}</a>
              </p>
            )}

            <div className="white-box2">
              <PatchPreview
                onCompileClick={(e) => this.handleCompileClick(e,patch)}
                editMode={editMode}
                isSaving={patchDetails.isSaving}
                parameters={parameters}
                detailsState={this.state}
                onChangeParameters={parameters => this.handleChangeParameters(parameters)}
                canKeepClip={keepClip}
                onPreviewKept={url => this.setState({ keptPreviewUrl: url })}
                patch={patch} />

              {showingAbout && (
                <div>
                  <PatchPreviewAudio
                    url={previewAudioUrl}
                    canEdit={keepClip}
                    patchId={patch._id}
                    onRemoved={() => this.setState({ keptPreviewUrl: null })} />

                  <PatchSoundcloud
                    soundcloud={soundcloud}
                    editMode={editMode}
                    isSaving={patchDetails.isSaving}
                    savedSuccess={patchDetails.savedSuccess}
                    onChangeSoundCloudArr={ soundcloudArr => this.handleChangeSoundCloudArr(soundcloudArr)} />

                  { (patch.instructions || patch.description || canEdit) &&
                    <PatchDetailsTile
                      style={{background: TILE_BACKGROUND, color: TILE_COLOUR}}
                      title="Instructions"
                      text={editMode ? instructions : instructionsText(instructions, patch.description)}
                      onTextChange={instructions => this.handlePatchDetailsInstructionsChange(instructions)}
                      isSaving={patchDetails.isSaving}
                      editMode={editMode}
                    />
                  }

                  <RunBadges patch={patch} />

                  <PatchStats
                    isSaving={patchDetails.isSaving}
                    editMode={editMode}
                    patch={patch}
                    isSaving={patchDetails.isSaving}
                  />

                  { !editMode && <AddToRack patch={patch} /> }

                  <RelatedPatches patchId={patch._id} />
                </div>
              )}

              {(showingCode || sourceVisited) && (
                // Kept mounted (hidden) once shown, so the Pd editor's unsaved edits survive a tab change.
                <div className="patch-source-tab" style={showingCode ? {} : {display: 'none'}}>
                  <PatchCode
                    onCompileClick={(e) => this.handleCompileClick(e,patch)}
                    onUnsavedChange={this.handleSourceUnsavedChange}
                    canEdit={canEdit}
                    patch={patch}
                    fileUrls={patch.github} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Opens the tab named by the location hash. A link to an old tab name (Device, Emulate, Source)
  // is replaced by the current one, keeping the query string. `opening` is the page opening on a link:
  // a link to the Play tab that carries a compare (a shared link made before the Compare tab) opens Compare.
  openTabFromHash(hash, replace, opening){
    let name = tabFromHash(hash);
    if(!name) return;
    let moved = false;
    if(opening && name === 'Play' && parseCompareParams(this.props.location ? this.props.location.search : window.location.search)){
      name = 'Compare';
      moved = true;
    }
    this.handleChangeTab(null, TABS.indexOf(name), name, replace || moved || isLegacyTabHash(hash));
  }

  componentDidMount(){
    this.openTabFromHash(this.props.location ? this.props.location.hash : window.location.hash, true, true);

    const { fetchPatchDetails, routeParams: {patchSeoName}, availableTags } = this.props;
    // Always fetched, a cached patch too: its fork count and builds change without this page knowing.
    if(patchSeoName){
      this.props.fetchPatchDetails(patchSeoName);
    }

    if(!availableTags.items || !availableTags.items.length){
      this.props.fetchTags();
    }
  }
};

const mapStateToProps = ({ patchDetails, currentUser, tags }) => ({
    patchDetails,
    currentUser,
    availableTags: tags
});

const ConnectedPatchDetailsPage = withRouter(connect(mapStateToProps, {
  fetchPatchDetails,
  fetchTags,
  deletePatch,
  compilePatch,
  setPatchStarAndSendToSever,
  serverUpdatePatch
})(PatchDetailsPage));

// A link from one patch to another (More like this, a fork and its original) changes only the route parameter, which
// would keep this page's state and not fetch the new patch: the page is mounted afresh for each patch.
const KeyedPatchDetailsPage = props => {
  const { patchSeoName } = useParams();
  return <ConnectedPatchDetailsPage key={patchSeoName} {...props} />;
};

export default KeyedPatchDetailsPage;
