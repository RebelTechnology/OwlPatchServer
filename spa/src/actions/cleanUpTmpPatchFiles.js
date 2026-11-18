// The API moves a new patch's uploaded files from their temporary directory into the patch
// directory when the patch is saved, so the client no longer has to ask for a cleanup (DEL3,
// docs/api.md: POST /api/uploads "makes owl-patch-file-cleanup unnecessary"). This is kept as a
// resolved no-op so callers (serverCreateOrUpdatePatch) keep their promise chain.
const cleanUpTmpPatchFiles = () => {
  return () => Promise.resolve();
}

export default cleanUpTmpPatchFiles;
