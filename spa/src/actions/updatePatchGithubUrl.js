// The patch's own GitHub link in the create and edit form (not a source file: see gitHubURLFieldChange).
const updatePatchGithubUrl = (githubUrl) => {
  return {
    type: 'UPDATE_PATCH_GITHUB_URL',
    githubUrl
  };
}

export default updatePatchGithubUrl;
