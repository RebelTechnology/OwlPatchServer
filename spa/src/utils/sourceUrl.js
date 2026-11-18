import parseUrl from './parseUrl';

// Classifies a stored source file URL. A URL without a host (a relative path such as
// /api/patch/<id>/files/Flow.hpp, which is what the API stores for an uploaded file) is served by
// this site, so it is hosted and not a GitHub file. parseUrl gives such a URL no authority.

const hostedDomains = ['rebeltech.org', 'hoxtonowl.com'];

const getAuthority = (fileUrl) => (parseUrl(fileUrl).authority || '').toLowerCase();

export const isGitHubUrl = (fileUrl) => {
  if(!fileUrl){
    return false;
  }
  return getAuthority(fileUrl).indexOf('github.com') > -1;
};

export const isHostedUrl = (fileUrl) => {
  if(!fileUrl){
    return false;
  }
  const authority = getAuthority(fileUrl);
  if(!authority){
    // relative path (or protocol-less, hostless URL): same origin
    return true;
  }
  return hostedDomains.some(domain => authority.indexOf(domain) > -1);
};
