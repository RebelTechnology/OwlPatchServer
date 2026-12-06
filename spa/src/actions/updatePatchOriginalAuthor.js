// The patch's original author in the create and edit form (free text, for ports of other people's work).
const updatePatchOriginalAuthor = (originalAuthor) => {
  return {
    type: 'UPDATE_PATCH_ORIGINAL_AUTHOR',
    originalAuthor
  };
}

export default updatePatchOriginalAuthor;
