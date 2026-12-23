/**
 * units/beastTexture.js
 * ----------------------------------------------------------------------------
 * The beasts' baked clips (quadRig.js bakeBeasts) as a float texture and its
 * table of clips, made once and shared: the units' material skins the
 * battlefield's beasts from it (units/material.js), the people's material
 * the beasts of the buildings (people/material.js: the menagerie's lion,
 * the stable's horses). One copy on the GPU; its own module so neither
 * material imports the other.
 * ----------------------------------------------------------------------------
 */

import { DataTexture, RGBAFormat, FloatType, NearestFilter, Vector4 } from 'three';
import { bakeBeasts, QBONE_COUNT } from './quadRig.js';

let SHARED = null;

/** { uBeastBones, uBeastClips }: the texture (QBONE_COUNT x 3 texels a row, a row a frame) and the clips' table. */
export function beastBones() {
  if (SHARED) return SHARED;
  const b = bakeBeasts();
  const t = new DataTexture(b.data, QBONE_COUNT * 3, b.rows, RGBAFormat, FloatType);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  t.name = 'beast-bones';
  SHARED = {
    uBeastBones: { value: t },
    uBeastClips: { value: b.table.map((c) => new Vector4(c.start, c.frames, c.fps, c.stride)) },
  };
  return SHARED;
}

/** The beasts' skinning for a vertex shader (after the people's attributes): beastSkin(clip, time), two frames blended. */
export const beastGlsl = () => /* glsl */ `
uniform highp sampler2D uBeastBones;
uniform vec4 uBeastClips[ ${bakeBeasts().table.length} ];
mat4 beastBone( float row, float b ) {
  ivec2 c = ivec2( int( b + 0.5 ) * 3, int( row + 0.5 ) );
  vec4 r0 = texelFetch( uBeastBones, c, 0 );
  vec4 r1 = texelFetch( uBeastBones, c + ivec2( 1, 0 ), 0 );
  vec4 r2 = texelFetch( uBeastBones, c + ivec2( 2, 0 ), 0 );
  return mat4( r0.x, r1.x, r2.x, 0.0, r0.y, r1.y, r2.y, 0.0, r0.z, r1.z, r2.z, 0.0, r0.w, r1.w, r2.w, 1.0 );
}
mat4 beastFrame( float row ) {
  mat4 m = aWeights.x * beastBone( row, aBones.x );
  if ( aWeights.y > 0.0 ) m += aWeights.y * beastBone( row, aBones.y );
  if ( aWeights.z > 0.0 ) m += aWeights.z * beastBone( row, aBones.z );
  if ( aWeights.w > 0.0 ) m += aWeights.w * beastBone( row, aBones.w );
  return m;
}
mat4 beastSkin( float clip, float time ) {
  vec4 c = uBeastClips[ int( clip + 0.5 ) ];
  float f = mod( time * c.z, c.y );
  float f0 = floor( f );
  float k = f - f0;
  mat4 a = beastFrame( c.x + f0 );
  mat4 b = beastFrame( c.x + mod( f0 + 1.0, c.y ) );
  return a + ( b - a ) * k;
}
`;
