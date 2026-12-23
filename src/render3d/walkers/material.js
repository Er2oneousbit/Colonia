/**
 * walkers/material.js
 * ----------------------------------------------------------------------------
 * The walkers' material: the people's (people/material.js: the look's light,
 * snow and rain, the clips baked into the bone texture, colours by slot),
 * with the top of its vertex shader in place of the route a building's actor
 * walks, since a walker's place, facing and clips change every frame.
 *
 * Every figure a walker is drawn with (the man, his wife and child behind
 * him, the mule he leads, the horses of a chariot) has a cell of FIGURE_TEXELS
 * texels in one float texture (FIGURES_ROW figures a row), written each frame
 * by the pass (pass.js) and uploaded as the rows it used: the only thing sent
 * to the GPU a frame, however many pieces each figure wears.
 *
 *   texel 0   x, y, z (metres in the view's tiles x TILE_M), facing (rad)
 *   texel 1   the clip playing and its time (s), the clip faded from and its time
 *   texel 2   the fade (1: all the clip playing), metres rolled (a cart's
 *             wheels)
 *   texel 3   a rope's length and the rise of its far end (m)
 *
 * A piece's instance names its figure (aActMisc.w); aActRoute.x holds its own
 * scale (a child's), aActRoute.w what it is: 0 a person, 1 a vehicle, 2 a
 * rope, 3 a beast on its own skeleton (units/quadRig.js: the mule he leads,
 * the oxen, a street dog), playing its clips as a person does his. A vehicle
 * is not skinned: its vertices name a hinge (aBones.x, walkers/beasts.js),
 * 1 a wheel: turned by the metres rolled over its radius about the axle at
 * height aWeights.y, z aWeights.z.
 * ----------------------------------------------------------------------------
 */

import { beastBones, beastGlsl } from '../units/beastTexture.js';
import { makeFigureTexture, figureMaterial, figureDepthMaterial } from '../figures/figureMaterial.js';

/** Figures a row of the figures' texture, and texels a figure. */
export const FIGURES_ROW = 256;
export const FIGURE_TEXELS = 4;
/** Floats a figure takes in the texture. */
export const FIGURE_FLOATS = FIGURE_TEXELS * 4;

/** The figures' texture's uniform (the pass swaps in a taller texture as more figures are wanted). */
const FIGURES = { value: null };

/** The figures' texture for `rows` rows (a new one: the uniform is pointed at it). */
export function figureTexture(rows) {
  return makeFigureTexture(FIGURES, 'walker-figures', rows, FIGURES_ROW, FIGURE_TEXELS);
}

const PARS = () => /* glsl */ `
uniform highp sampler2D uWalkers;
${beastGlsl()}`;

const MAIN = /* glsl */ `
void main() {
  float pYaw = 0.0;
  float pAdv = 0.0;
  mat4 pSkin = mat4( 1.0 );
  vec3 pWalk = vec3( 0.0 );
  {
    int fi = int( aActMisc.w + 0.5 );
    ivec2 fc = ivec2( ( fi % ${FIGURES_ROW} ) * ${FIGURE_TEXELS}, fi / ${FIGURES_ROW} );
    vec4 f0 = texelFetch( uWalkers, fc, 0 );
    vec4 f1 = texelFetch( uWalkers, fc + ivec2( 1, 0 ), 0 );
    vec4 f2 = texelFetch( uWalkers, fc + ivec2( 2, 0 ), 0 );
    pWalk = f0.xyz;
    pYaw = f0.w;
    if ( aActRoute.w < 0.5 ) {
      // A person: the clip playing, faded in over the one before.
      pSkin = peopleSkin( f1.x, f1.y );
      if ( f2.x < 0.999 ) {
        mat4 q = peopleSkin( f1.z, f1.w );
        pSkin = q + ( pSkin - q ) * f2.x;
      }
    } else if ( aActRoute.w > 2.5 ) {
      // A beast, as a person.
      pSkin = beastSkin( f1.x, f1.y );
      if ( f2.x < 0.999 ) {
        mat4 q = beastSkin( f1.z, f1.w );
        pSkin = q + ( pSkin - q ) * f2.x;
      }
    } else if ( aActRoute.w > 1.5 ) {
      // A rope: its metre stretched to the length asked (texel 3), its far end raised or lowered.
      vec4 f3 = texelFetch( uWalkers, fc + ivec2( 3, 0 ), 0 );
      pSkin = mat4( 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, f3.y, f3.x, 0.0, 0.0, 0.0, 0.0, 1.0 );
    } else if ( int( aBones.x + 0.5 ) == 1 ) {
      // A wheel turned by the metres rolled, about its axle.
      float a = f2.y / max( 0.05, aWeights.y );
      float c = cos( a );
      float s = sin( a );
      vec2 pv = aWeights.yz;
      pSkin = mat4( 1.0, 0.0, 0.0, 0.0, 0.0, c, s, 0.0, 0.0, -s, c, 0.0,
        0.0, pv.x - c * pv.x + s * pv.y, pv.y - s * pv.x - c * pv.y, 1.0 );
    }
  }
`;

/** After the rest pose is placed and turned: the figure's own scale, and its place. */
const BEGIN = /* glsl */ `
transformed = transformed * aActRoute.x + pWalk;
`;

/** The variant handed to the people's patch (made once: the beasts' table is baked on first use). */
let VARIANT = null;
const variant = () => (VARIANT ??= Object.freeze({ uniforms: { uWalkers: FIGURES, ...beastBones() }, pars: PARS(), main: MAIN, begin: BEGIN }));

/** The walkers' material (the people's, placed by the figures' texture). */
export function walkerMaterial() {
  return figureMaterial('walkers', variant);
}

/** The walkers' shadow casters: the sun's depth and a lamp's distance, placed alike. */
export function walkerDepthMaterial(kind = 'depth') {
  return figureDepthMaterial('walkers', kind, variant);
}
