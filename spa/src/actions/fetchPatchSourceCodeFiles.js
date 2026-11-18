import { parseUrl } from 'utils';

import clearPatchSourceCodeFiles from './clearPatchSourceCodeFiles';

const rebelTechDomains = [
  'hoxtonowl.com',
  'staging.hoxtonowl.com',
  'www.rebeltech.org',
  'dev.rebeltech.org',
  'rebeltech.org'
];

// A source file served by the patch library API: GET /api/patch/:id/files/:name (DEL3), or the
// legacy wp-content/uploads/patch-files path still accepted during the PH4 migration
// (docs/api.md). Matched on the path, so it covers both a stored full URL and a stored path.
// The checks use plain substrings (no regex) so the legacy path appears in the bundle with real
// slashes, as the stored-URL form does.
const LEGACY_SOURCE_PREFIX = 'wp-content/uploads/patch-files/';

const isApiHostedFile = (fileUrl) => {
  if(!fileUrl){
    return false;
  }
  const filePath = parseUrl(fileUrl).path || '';
  if(filePath.indexOf(LEGACY_SOURCE_PREFIX) > -1){
    return true;
  }
  // /api/patch/<id>/files/<name>
  return /^\/api\/patch\/[^/]+\/files\//.test(filePath);
};

const isHostedSourceFile = (fileUrl) => {
  if(!fileUrl){
    return false;
  }
  if(isApiHostedFile(fileUrl)){
    return true;
  }
  return rebelTechDomains.indexOf(parseUrl(fileUrl).authority) > -1;
};

const isGithubFile = (fileUrl) => {
  if(!fileUrl){
    return false;
  }
  return parseUrl(fileUrl).authority.indexOf('github.com') > -1;
};

const fetchHostedFile = (fileUrl) => {
  if(!fileUrl){
    throw new error('no file url specified');
  }

  // Fetch same-origin by path so a private patch's cookie is sent; the API serves the file at
  // GET /api/patch/:id/files/:name.
  return fetch(parseUrl(fileUrl).path, {method: 'GET', credentials: 'include'})
    .then(response => {
      if(response.status >= 400){
        throw new Error(response.statusText + ' ' + fileUrl);
      } else {
        return response.text();
      }
    });
};

/*
* constructGithubApiFileUrl
*
* input:
* https://github.com/pingdynasty/OwlPatches/blob/master/Contest/ConnyPatch.hpp
*                   [---owner---][--repo---]    [branch][------file path------]
* output:
* https://api.github.com/repos/pingdynasty/OwlPatches/contents/Contest/ConnyPatch.hpp?ref=master
*                             [---owner---][--repo--]         [-------file path------]   [branch]
*/

const constructGithubApiFileUrl = (fileUrl) => {
  const fragments = parseUrl(fileUrl).path.split('/');
  const owner = fragments[1];
  const repo = fragments[2];
  const filePath = fragments.slice(5).join('/');
  const branch = fragments[4];
  return `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${branch}`;
};

const fetchGithubFile = (fileUrl) => {
  if(!fileUrl){
    throw new error('no file url specified');
  }
  return fetch(constructGithubApiFileUrl(fileUrl), {method: 'GET', mode: 'cors'})
    .then(response => {
      if(response.status >= 400){
        throw new Error(response.statusText + ' ' + url);
      } else {
        return response.json();
      }
    });
};

const decodeBase64AndRemoveNewLines = (base64) => {
  return window.atob(base64.replace(/\n/g, ''));
};

const fetchPatchSourceCodeFiles = (fileUrls, patchId) => {
  return (dispatch) => {

    if(!fileUrls || !patchId){
      console.error('missing fileUrls or patchId');
      return;
    }

    dispatch(clearPatchSourceCodeFiles(patchId));

    fileUrls.forEach((fileUrl, index) => {

      if( !fileUrl || (!isHostedSourceFile(fileUrl) && !isGithubFile(fileUrl)) ){
        dispatch({
          type: 'FETCH_PATCH_SOURCE_FILE_ERROR',
          patchId,
          index,
          reason: 'file url error'
        });
        return;
      }

      if(isHostedSourceFile(fileUrl)){
        dispatch({
          type: 'FETCH_PATCH_SOURCE_FILE_REQUEST',
          patchId,
          index
        });
        fetchHostedFile(fileUrl).then( text => {
          dispatch({
            type: 'FETCH_PATCH_SOURCE_FILE_SUCCESS',
            patchId,
            index,
            fileString: text,
            fileUrl
          });
        }).catch( err => {
          console.error(err);
          dispatch({
            type: 'FETCH_PATCH_SOURCE_FILE_ERROR',
            patchId,
            index,
            reason: '// Could not fetch file.'
          });
        });
      }
      if(isGithubFile(fileUrl)){
        dispatch({
          type: 'FETCH_PATCH_SOURCE_FILE_REQUEST',
          patchId,
          index
        });
        fetchGithubFile(fileUrl).then( json => {
          if(json.content && json.encoding === 'base64'){
            dispatch({
              type: 'FETCH_PATCH_SOURCE_FILE_SUCCESS',
              patchId,
              index,
              fileString: decodeBase64AndRemoveNewLines(json.content),
              fileUrl
            });
          } else {
            dispatch({
              type: 'FETCH_PATCH_SOURCE_FILE_ERROR',
              patchId,
              index,
              reason: '// This file could not be fetched. Is it from a public GitHub repository?'
            });
          }
        }).catch( err => {
          console.error(err);
          dispatch({
            type: 'FETCH_PATCH_SOURCE_FILE_ERROR',
            patchId,
            index,
            reason: '// Could not fetch file.'
          });
        });
      }
    });

  }
}

export default fetchPatchSourceCodeFiles;
