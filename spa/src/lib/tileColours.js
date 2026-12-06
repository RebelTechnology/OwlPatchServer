// The colours of the grey boxes on the About tab: the Instructions box and the More like this row use the same
// background and text colours (issue108). The background matches .patch-details-tile in PatchDetailsTile.module.css.
export const TILE_BACKGROUND = '#5d5d5d';
export const TILE_COLOUR = '#fff';

// What the Instructions box shows when not editing: the patch's instructions, else (when they are empty) its
// description, which is where usage text is for patches whose instructions were never filled in (issue109).
export const instructionsText = (instructions, description) => (instructions && instructions.trim() ? instructions : (description || ''));
