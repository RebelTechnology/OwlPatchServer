// The one check for a GitHub link in the SPA, shared by the author page and the patch page: the address to link
// (the URL when it is https on github.com, no user name or password), else null. The API applies the same rule.
export const safeGithubUrl = value => {
  if(typeof value !== 'string' || !value){
    return null;
  }
  try {
    const url = new URL(value);
    const hostOk = url.hostname === 'github.com' || url.hostname === 'www.github.com';
    return (url.protocol === 'https:' && !url.username && !url.password && hostOk) ? url.href : null;
  } catch(e) {
    return null;
  }
};
