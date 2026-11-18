import { apiRequest } from 'utils';

const serverRemovePatchStar = (patchId) => {
  return (dispatch) => {
    return apiRequest('/patch/' + patchId + '/star', {
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      method: 'DELETE',
    })
    .then(response => {
      return response.json();
    })
    .then( response => {
      if (response.status >= 400) {
        throw new Error('bad server status: ' + response.status);
      }
    });
  }
}

export default serverRemovePatchStar;
