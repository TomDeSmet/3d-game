/** Physical dimensions of the diorama, in metres. Shared by geometry and textures. */

export const WOOD_HEIGHT = 0.018;
/** Height of the cut-away earth block above the wood, where the valley floor sits. */
export const STRATA_HEIGHT = 0.032;
export const PLINTH_TOP_Y = WOOD_HEIGHT + STRATA_HEIGHT;
/** Tallest a mountain may rise above the valley floor. */
export const MOUNTAIN_MAX_HEIGHT = 0.06;
/** Open ground between the outermost tiles and the plinth edge, where the mountains stand. */
export const TERRAIN_MARGIN = 0.055;
/** How far the wooden base sticks out beyond the terrain block. */
export const WOOD_LIP = 0.007;
