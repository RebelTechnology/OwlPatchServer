import { API_END_POINT } from 'constants';

// Maps the API's GET /api/me shape to the `currentUser` the reducers expect.
// /api/me answers { loggedIn: false } or { loggedIn: true, id, wpUserId, displayName, isAdmin }.
// The reducers and selectors use currentUser.ID (the WordPress user id, used for stars and as the
// author id), currentUser.display_name, currentUser.isAdmin and currentUser.loggedIn, so keep those
// names: ID is the wpUserId, display_name is the displayName.
const mapMeToCurrentUser = (me) => {
  if (!me || !me.loggedIn) {
    return { loggedIn: false };
  }
  return {
    loggedIn: true,
    ID: me.wpUserId,
    display_name: me.displayName,
    isAdmin: !!me.isAdmin,
    isEditor: !!me.isEditor,
    blurb: me.blurb || '',
    website: me.website || '',
    soundcloud: me.soundcloud || '',
    bandcamp: me.bandcamp || '',
    github: me.github || '',
    community: me.community || '',
    avatarUrl: me.avatarUrl || null
  };
};

const fetchCurrentUser = () => {
  return (dispatch) => {

    dispatch({
      type: 'REQUEST_CURRENT_USER'
    });

    return fetch(API_END_POINT + '/me', { credentials: 'include' })
      .then(response => {
        if (response.status >= 400) {
          throw new Error('bad status: ' + response.status);
        }
        return response.json();
      })
      .then(
        me => {
          dispatch({
            type: 'RECEIVE_CURRENT_USER',
            user: mapMeToCurrentUser(me)
          });
        },
        (err) => {
          console.error(err);
        }
      );
  }
}

export default fetchCurrentUser;
