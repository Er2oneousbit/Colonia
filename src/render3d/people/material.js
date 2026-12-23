/**
 * people/material.js
 * ----------------------------------------------------------------------------
 * The one material every person of the 3D look is drawn in, and its shadow
 * casters': the look's own (materials.js patchLook: snow settles on heads
 * and shoulders by their posed normals, rain darkens the wool, the sun's
 * shadow map, the look's clip under the ground), with:
 *
 *   - Skinning on the GPU. The clips (clips.js) are baked once into a float
 *     texture, a row a frame and three texels a bone (its 3 x 4 matrix).
 *     A vertex reads its four bones in the two frames either side of its
 *     instance's time and blends them; the time is the look's clock (one
 *     uniform for the whole city) times the instance's speed plus its phase.
 *     Nothing moves on the CPU from frame to frame.
 *   - Routes. An instance may walk a line in its building (a priest from the
 *     doors to the altar): out, a pause there in its own clip, a turn, back,
 *     a pause, a turn, all worked out from the time in the vertex shader,
 *     the clips cross-faded where one gives way to the next, the walk played
 *     at the route's speed so the feet hold the ground.
 *   - Colours by slot. A vertex carries a slot (mesher.js SLOTS: skin, hair,
 *     tunic, mantle, trim, leather, metal, the eyes, the lips...); the slot
 *     says which of its instance's eight colours it takes (packed 24-bit
 *     sRGB in two attributes) or a fixed one, how rough and metallic it is,
 *     how much the wool's woven texture shows (none on skin), how much snow
 *     and rain it takes. One program, one draw a piece and level for the
 *     whole city, a crowd of many colours.
 *   - Detail by what a slot is (mesher.js SLOTS' kind): the cloth's hanging
 *     folds and wear, the lie of a beast's coat, a head's strands of hair,
 *     drawn in the fragment by the point's place on the figure at rest, so
 *     they stay with the cloth as it moves; each fades out before it would
 *     be finer than a pixel.
 *   - A child's head: what the head's bone carries is scaled about the
 *     neck by the instance's head scale (a child is drawn at three quarters
 *     with a head nearer a grown man's).
 *
 *   - The figures of the shows' buildings (appended): a beast skinned to its
 *     own skeleton from its own baked clips (units/quadRig.js, the units'
 *     texture: units/beastTexture.js), a rigid car whose wheels
 *     turn with the ground it covers, and an orbit: a figure going round a
 *     circle (a team exercised round a stable's yard), its walking clip at
 *     the speed it goes so its feet hold the ground.
 *
 * Instance attributes (actors.js packs them):
 *   aActClip   clip index, phase (s), speed, the route's pause clips (b + 128 a)
 *   aActRoute  length (m, 0 for none), speed (m/s), pause at its end, at its start (s);
 *              an orbit: minus its radius, its speed, the figure's offset x and z
 *   aActCol0   tunic, mantle, skin, hair    (24-bit sRGB each)
 *   aActCol1   trim, leather, accent, metal
 *   aActMisc   head scale, the facing at a route's end and at its start (rad, the actor's frame),
 *              what it is: 0 a person, 1 a beast, 2 a rigid piece (a car)
 * ----------------------------------------------------------------------------
 */

import {
  MeshStandardMaterial, MeshDepthMaterial, MeshDistanceMaterial, DataTexture, RGBAFormat, FloatType, NearestFilter, Color, Vector2, Vector4, ShaderChunk,
} from 'three';
import { LOOK, patchLook, surfaceTextures, cachedMaterial } from '../materials.js';
import { bakeClips, CLIP_NAMES, CLIP_INDEX, WALK_SPEED } from './clips.js';
import { BONE, BONE_COUNT, BONES } from './rig.js';
import { SLOTS, SLOT_COUNT } from './mesher.js';
import { beastBones, beastGlsl } from '../units/beastTexture.js';

/** The clips' frames as a texture: BONE_COUNT x 3 texels a row, a row a frame. */
let BONES_TEX = null;
export function boneTexture() {
  if (BONES_TEX) return BONES_TEX;
  const b = bakeClips();
  const t = new DataTexture(b.data, BONE_COUNT * 3, b.rows, RGBAFormat, FloatType);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  t.name = 'people-bones';
  BONES_TEX = t;
  return t;
}

/** sRGB hex to linear [r, g, b]. */
function linear(hex) {
  const c = new Color().setHex(hex);
  // (three's Color.setHex converts from sRGB to linear when colour management is on; do it by hand to be sure.)
  const f = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return [f(((hex >> 16) & 255) / 255), f(((hex >> 8) & 255) / 255), f((hex & 255) / 255), c];
}

/** The tints of slots that take an instance's colour and shade it (the lips, the nails: the skin's, redder or paler). */
const TINTS = { LIPS: [0.8, 0.5, 0.47], NAIL: [1.12, 1.02, 0.98], BROW: [0.8, 0.8, 0.8] };

/** The shared uniforms of every people material (the clips' table and the slots'), made once. */
let SHARED = null;
function shared() {
  if (SHARED) return SHARED;
  const b = bakeClips();
  const clips = b.table.map((c) => new Vector4(c.start, c.frames, c.fps, c.stride));
  const A = [];
  const B = [];
  const C = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    A.push(new Vector4(0.8, 0, 0, 0));
    B.push(new Vector4(1, 0, 1, -1));
    C.push(new Vector2(0, 0));
  }
  for (const [name, s] of Object.entries(SLOTS)) {
    A[s.i].set(s.rough, s.metal, s.tex, s.snow);
    if (s.col < 0) {
      const [r, g, bb] = linear(s.rgb);
      B[s.i].set(r, g, bb, -1);
    } else {
      const t = TINTS[name] || [1, 1, 1];
      B[s.i].set(t[0], t[1], t[2], s.col);
    }
    C[s.i].set(s.wet, s.kind || 0);
  }
  const H = BONES[BONE.head].at;
  SHARED = {
    uPeopleBones: { value: boneTexture() },
    uPeopleClips: { value: clips },
    uPeopleSlotA: { value: A },
    uPeopleSlotB: { value: B },
    uPeopleSlotC: { value: C },
    uPeopleHead: { value: new Vector4(H[0], H[1] - 0.01, H[2], BONE.head) },
    uPeopleWalk: { value: WALK_SPEED },
    uPeopleIdle: { value: CLIP_INDEX.idle },
  };
  return SHARED;
}

const VERT_PARS = () => /* glsl */ `
#define PEOPLE_CLIPS ${CLIP_NAMES.length}
uniform highp sampler2D uPeopleBones;
uniform vec4 uPeopleClips[ PEOPLE_CLIPS ];
uniform vec4 uPeopleSlotA[ ${SLOT_COUNT} ];
uniform vec4 uPeopleSlotB[ ${SLOT_COUNT} ];
uniform vec2 uPeopleSlotC[ ${SLOT_COUNT} ];
uniform vec4 uPeopleHead;
uniform float uPeopleWalk;
attribute vec4 aBones;
attribute vec4 aWeights;
attribute vec2 aMat;
attribute vec4 aActClip;
attribute vec4 aActRoute;
attribute vec4 aActCol0;
attribute vec4 aActCol1;
attribute vec4 aActMisc;
#ifndef PEOPLE_DEPTH
varying vec3 vPeopleCol;
varying vec4 vPeopleMat;
varying vec2 vPeopleWet;
varying vec3 vPeopleRest;
#endif
mat4 peopleBone( float row, float b ) {
  ivec2 c = ivec2( int( b + 0.5 ) * 3, int( row + 0.5 ) );
  vec4 r0 = texelFetch( uPeopleBones, c, 0 );
  vec4 r1 = texelFetch( uPeopleBones, c + ivec2( 1, 0 ), 0 );
  vec4 r2 = texelFetch( uPeopleBones, c + ivec2( 2, 0 ), 0 );
  return mat4( r0.x, r1.x, r2.x, 0.0, r0.y, r1.y, r2.y, 0.0, r0.z, r1.z, r2.z, 0.0, r0.w, r1.w, r2.w, 1.0 );
}
mat4 peopleFrame( float row ) {
  mat4 m = aWeights.x * peopleBone( row, aBones.x );
  if ( aWeights.y > 0.0 ) m += aWeights.y * peopleBone( row, aBones.y );
  if ( aWeights.z > 0.0 ) m += aWeights.z * peopleBone( row, aBones.z );
  if ( aWeights.w > 0.0 ) m += aWeights.w * peopleBone( row, aBones.w );
  return m;
}
// A clip's skinning matrix at a time (s): two frames blended, the loop's last running into its first.
mat4 peopleSkin( float clip, float time ) {
  vec4 c = uPeopleClips[ int( clip + 0.5 ) ];
  float f = mod( time * c.z, c.y );
  float f0 = floor( f );
  float k = f - f0;
  mat4 a = peopleFrame( c.x + f0 );
  mat4 b = peopleFrame( c.x + mod( f0 + 1.0, c.y ) );
  return a + ( b - a ) * k;
}
float peopleChannel( int i ) {
  return i == 0 ? aActCol0.x : i == 1 ? aActCol0.y : i == 2 ? aActCol0.z : i == 3 ? aActCol0.w
    : i == 4 ? aActCol1.x : i == 5 ? aActCol1.y : i == 6 ? aActCol1.z : aActCol1.w;
}
vec3 peopleUnpack( float v ) {
  vec3 c = vec3( floor( v / 65536.0 ), mod( floor( v / 256.0 ), 256.0 ), mod( v, 256.0 ) ) / 255.0;
  return pow( c, vec3( 2.2 ) );
}
`;

/**
 * A building's beasts and cars (no variant: the units' and the walkers'
 * bring their own): the beasts' clips from the units' baked texture
 * (units/material.js), and the skinning by what a piece is (aActMisc.w).
 */
const BEAST_PARS = () => /* glsl */ `
${beastGlsl()}// A building's figure: a person's clip (aActMisc.w 0), a beast's (1); a rigid piece has none (2).
mat4 actSkin( float clip, float time ) {
  if ( aActMisc.w > 1.5 ) return mat4( 1.0 );
  return aActMisc.w > 0.5 ? beastSkin( clip, time ) : peopleSkin( clip, time );
}
vec4 actClip( float clip ) {
  return aActMisc.w > 0.5 ? uBeastClips[ int( clip + 0.5 ) ] : uPeopleClips[ int( clip + 0.5 ) ];
}
// A rigid piece's hinge (walkers/beasts.js): a wheel (1) turned by the metres rolled about its axle
// (its radius and pivot in its weights), the rest still.
mat4 actRigid( float rolled ) {
  if ( int( aBones.x + 0.5 ) != 1 ) return mat4( 1.0 );
  float a = rolled / max( 0.05, aWeights.y );
  float c = cos( a );
  float s = sin( a );
  vec2 pv = aWeights.yz;
  return mat4( 1.0, 0.0, 0.0, 0.0, 0.0, c, s, 0.0, 0.0, -s, c, 0.0, 0.0, pv.x - c * pv.x + s * pv.y, pv.y - s * pv.x - c * pv.y, 1.0 );
}
`;

/**
 * The skinning and the route, at the top of main(): pSkin (the blended
 * skinning matrix), pYaw and pAdv (the route's turn and how far along it).
 * (Its clips through actSkin and actClip: a person's, or a building's beast's.)
 */
const VERT_MAIN = /* glsl */ `
void main() {
  float pYaw = 0.0;
  float pAdv = 0.0;
  mat4 pSkin;
  {
    float speed = aActClip.z;
    if ( aActRoute.x < 0.0 ) {
      // An orbit: round a circle of radius R about the actor's place at v m/s, counter-clockwise from above,
      // the figure set (x, z) from the line it runs on (actors.js orbitPose is its twin); its clip played so
      // a walking one's feet hold the ground, a car's wheels turned by the metres covered.
      float R = -aActRoute.x;
      float v = aActRoute.y;
      float tc = uLookTime * speed + aActClip.y;
      vec4 oc = actClip( aActClip.x );
      float rate = oc.w > 0.0 ? v / max( 1e-3, oc.w * oc.z / oc.y ) : 1.0;
      pSkin = aActMisc.w > 1.5 ? actRigid( v * tc ) : actSkin( aActClip.x, tc * rate );
      // Turned its face (aActMisc.y) about its own feet from the circle's way, then set on the circle.
      float fc = cos( aActMisc.y );
      float fs = sin( aActMisc.y );
      pSkin = mat4( fc, 0.0, -fs, 0.0, 0.0, 1.0, 0.0, 0.0, fs, 0.0, fc, 0.0, 0.0, 0.0, 0.0, 1.0 ) * pSkin;
      pSkin[ 3 ].xyz += vec3( aActRoute.z - R, 0.0, aActRoute.w );
      pYaw = v * tc / R;
    } else if ( aActRoute.x <= 0.0 ) {
      pSkin = actSkin( aActClip.x, uLookTime * speed + aActClip.y );
    } else {
      // A route: out, a pause, a turn, back, a pause, a turn (TURN s each), round and round.
      const float TURN = 0.9;
      const float FADE = 0.35;
      float L = aActRoute.x;
      float v = aActRoute.y;
      float tw = L / v;
      float pb = aActRoute.z;
      float pa = aActRoute.w;
      float C = 2.0 * tw + pa + pb + 2.0 * TURN;
      float t = mod( uLookTime * speed + aActClip.y, C );
      float clipB = mod( aActClip.w, 128.0 );
      float clipA = floor( aActClip.w / 128.0 );
      float walk = aActClip.x;
      // The walk played so its feet keep the ground at this speed: its own stride over its loop (a laden
      // man's is shorter: clips.js carry).
      vec4 wc = actClip( walk );
      float rate = v / max( 1e-3, wc.w * wc.z / wc.y );
      float tc = uLookTime * speed + aActClip.y;
      float cur = walk;
      float curT = t * rate;
      float prev = walk;
      float prevT = t * rate;
      float since = 1e3;
      // (The walk's clock runs on through the turns, so the legs never jump; across the loop's wrap,
      // where it would, the turn's walk fades into the new one.)
      if ( t < tw ) {
        pAdv = v * t;
        prev = walk; prevT = ( t + C ) * rate; since = t;
      } else if ( t < tw + pb ) {
        // At the end: turned to what it does there (an altar beside the way), then that clip.
        float k = min( 1.0, ( t - tw ) / FADE );
        pAdv = L;
        pYaw = aActMisc.y * k * k * ( 3.0 - 2.0 * k );
        cur = clipB; curT = tc;
        prev = walk; prevT = tw * rate; since = t - tw;
      } else if ( t < tw + pb + TURN ) {
        float k = ( t - tw - pb ) / TURN;
        pAdv = L;
        // (The short way round: to +pi from a facing on the left, to -pi from one on the right.)
        pYaw = mix( aActMisc.y, aActMisc.y >= 0.0 ? 3.14159265 : -3.14159265, k * k * ( 3.0 - 2.0 * k ) );
        cur = walk; curT = t * rate;
        prev = clipB; prevT = tc; since = t - tw - pb;
      } else if ( t < 2.0 * tw + pb + TURN ) {
        float s = t - tw - pb - TURN;
        pAdv = L - v * s;
        pYaw = 3.14159265;
      } else if ( t < 2.0 * tw + pb + TURN + pa ) {
        float k = min( 1.0, ( t - 2.0 * tw - pb - TURN ) / FADE );
        pYaw = mix( 3.14159265, aActMisc.z, k * k * ( 3.0 - 2.0 * k ) );
        cur = clipA; curT = tc;
        prev = walk; prevT = t * rate; since = t - 2.0 * tw - pb - TURN;
      } else {
        float k = ( t - 2.0 * tw - pb - TURN - pa ) / TURN;
        pYaw = mix( aActMisc.z, aActMisc.z < 3.14159265 ? 0.0 : 6.2831853, k * k * ( 3.0 - 2.0 * k ) );
        cur = walk; curT = t * rate;
        prev = clipA; prevT = tc; since = t - 2.0 * tw - pb - TURN - pa;
      }
      pSkin = actSkin( cur, curT );
      if ( since < FADE ) {
        float k = since / FADE;
        pSkin = actSkin( prev, prevT ) + ( pSkin - actSkin( prev, prevT ) ) * ( k * k * ( 3.0 - 2.0 * k ) );
      }
    }
  }
`;

/** The rest position, a child's head scaled about the neck; the slot's colour and material for the fragment. */
const VERT_BEGIN = /* glsl */ `
vec3 pRest = position;
{
  float hw = ( abs( aBones.x - uPeopleHead.w ) < 0.5 ? aWeights.x : 0.0 ) + ( abs( aBones.y - uPeopleHead.w ) < 0.5 ? aWeights.y : 0.0 )
    + ( abs( aBones.z - uPeopleHead.w ) < 0.5 ? aWeights.z : 0.0 ) + ( abs( aBones.w - uPeopleHead.w ) < 0.5 ? aWeights.w : 0.0 );
  pRest = mix( pRest, uPeopleHead.xyz + ( pRest - uPeopleHead.xyz ) * aActMisc.x, hw );
}
vec3 transformed = ( pSkin * vec4( pRest, 1.0 ) ).xyz;
{
  float c = cos( pYaw );
  float s = sin( pYaw );
  transformed = vec3( c * transformed.x + s * transformed.z, transformed.y, -s * transformed.x + c * transformed.z + pAdv );
}
`;

const VERT_NORMAL = /* glsl */ `
vec3 objectNormal = normalize( mat3( pSkin ) * normal );
{
  float c = cos( pYaw );
  float s = sin( pYaw );
  objectNormal = vec3( c * objectNormal.x + s * objectNormal.z, objectNormal.y, -s * objectNormal.x + c * objectNormal.z );
}
#ifdef USE_TANGENT
  vec3 objectTangent = vec3( tangent.xyz );
#endif
{
  int si = int( aMat.x + 0.5 );
  vec4 sb = uPeopleSlotB[ si ];
  vec3 col = sb.w < 0.0 ? sb.rgb : peopleUnpack( peopleChannel( int( sb.w + 0.5 ) ) ) * sb.rgb;
  vPeopleCol = col * aMat.y;
  vPeopleMat = uPeopleSlotA[ si ];
  vPeopleWet = uPeopleSlotC[ si ];
  vPeopleRest = position;
}
`;

const FRAG_PARS = /* glsl */ `
varying vec3 vPeopleCol;
varying vec4 vPeopleMat;
varying vec2 vPeopleWet; // how much rain darkens it, its kind
varying vec3 vPeopleRest;
`;

const FRAG_MAP = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  diffuseColor.rgb *= mix( vec3( 1.0 ), sampledDiffuseColor.rgb, vPeopleMat.z );
#endif
diffuseColor.rgb *= vPeopleCol;
float peopleH = 0.0; // the detail's height (metres), for the normal
{
  vec3 r = vPeopleRest;
  // Metres of the figure a pixel covers: a detail fades as its waves near two pixels.
  float px = max( length( dFdx( r ) ), length( dFdy( r ) ) );
  float kind = floor( vPeopleWet.y + 0.5 );
  if ( kind == 1.0 ) {
    // Cloth hangs in folds, broad ones and the creases between, dustier toward the hem and worn unevenly.
    float broad = lookNoise( vec3( r.x * 17.0 + r.y * 3.0, r.y * 2.0, r.z * 17.0 ) );
    float fine = lookNoise( vec3( r.x * 41.0 - r.y * 6.0, r.y * 5.0, r.z * 41.0 ) + 9.0 ) - 0.5;
    fine *= 1.0 - smoothstep( 0.008, 0.02, px );
    peopleH = 0.02 * broad + 0.007 * fine;
    diffuseColor.rgb *= 0.74 + 0.42 * broad + 0.2 * fine + 0.12 * ( lookNoise( r * 5.0 + 3.0 ) - 0.5 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.16, 0.11 ), 0.16 * smoothstep( 0.6, 0.1, r.y ) );
  } else if ( kind == 2.0 || kind == 3.0 ) {
    // Hair lies back and down along a beast; a mane, a tail and a man's head in thicker locks.
    float lie = r.z * 0.75 + r.y * 0.65;
    float over = r.y * 0.75 - r.z * 0.65;
    float f = kind == 2.0 ? 75.0 : 55.0;
    float lock = lookNoise( vec3( r.x * f, over * f, lie * f * 0.16 ) ) - 0.5;
    lock *= 1.0 - smoothstep( 0.45, 1.1, px * f );
    float patchy = lookNoise( r * 7.0 + 2.0 ) - 0.5;
    peopleH = ( kind == 2.0 ? 0.0016 : 0.006 ) * lock + ( kind == 2.0 ? 0.008 * lookNoise( r * 5.0 ) : 0.0 );
    diffuseColor.rgb *= 1.0 + ( kind == 2.0 ? 0.3 : 0.75 ) * lock + 0.22 * patchy;
    if ( kind == 2.0 ) diffuseColor.rgb = mix( vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), diffuseColor.rgb, 0.8 );
  } else if ( kind == 4.0 ) {
    // Skin: a little ruddier here, sallower there.
    diffuseColor.rgb *= mix( vec3( 1.05, 0.95, 0.92 ), vec3( 0.97, 1.0, 1.0 ), lookNoise( r * 14.0 ) );
  } else if ( kind == 5.0 ) {
    // An elephant's hide: a net of wrinkles, paler with dust along the back.
    float w1 = abs( lookNoise( vec3( r.x * 12.0 + r.y * 8.0, r.y * 17.0 - r.z * 9.0, r.z * 12.0 + r.x * 6.0 ) ) - 0.5 ) * 2.0;
    float w2 = abs( lookNoise( vec3( r.x * 27.0 - r.y * 17.0, r.y * 33.0 + r.z * 21.0, r.z * 27.0 - r.x * 13.0 ) + 5.0 ) - 0.5 ) * 2.0;
    w2 = mix( 0.5, w2, 1.0 - smoothstep( 0.01, 0.022, px ) );
    peopleH = 0.004 * smoothstep( 0.0, 0.5, w1 ) + 0.0015 * smoothstep( 0.0, 0.5, w2 );
    diffuseColor.rgb *= 0.8 + 0.14 * smoothstep( 0.0, 0.3, w1 ) + 0.1 * smoothstep( 0.0, 0.4, w2 ) + 0.12 * ( lookNoise( r * 3.0 ) - 0.5 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.29, 0.2 ), 0.28 * smoothstep( 1.9, 2.6, r.y ) * lookNoise( r * 4.0 ) );
  } else if ( kind == 6.0 ) {
    // A fleece in curled locks.
    float c1 = lookNoise( r * 24.0 );
    float c2 = lookNoise( r * 55.0 + 4.0 ) - 0.5;
    c2 *= 1.0 - smoothstep( 0.007, 0.017, px );
    peopleH = 0.02 * c1 + 0.008 * c2;
    diffuseColor.rgb *= 0.7 + 0.45 * c1 + 0.25 * c2;
  }
}
`;

/** The detail's bumps on the normal (after Mikkelsen: the height's slope across the screen), in the figure's own metres. */
const FRAG_BUMP = /* glsl */ `
{
  vec3 dx = dFdx( - vViewPosition );
  vec3 dy = dFdy( - vViewPosition );
  float unit = length( dx ) / max( 1e-6, length( dFdx( vPeopleRest ) ) );
  vec3 r1 = cross( dy, normal );
  vec3 r2 = cross( normal, dx );
  float det = dot( dx, r1 );
  vec3 slope = sign( det ) * ( dFdx( peopleH ) * r1 + dFdy( peopleH ) * r2 ) * min( unit, 4.0 );
  float most = abs( det ) * 0.9;
  // (None across the edge of two kinds: the step from one's height to the other's is no bump.)
  slope *= 1.0 - step( 1e-4, fwidth( vPeopleWet.y ) );
  normal = normalize( abs( det ) * normal - slope * min( 1.0, most / max( 1e-9, length( slope ) ) ) );
}
`;

const FRAG_ROUGH = /* glsl */ `
float roughnessFactor = vPeopleMat.x;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= mix( 1.0, texture2D( roughnessMap, vRoughnessMapUv ).g, vPeopleMat.z );
#endif
`;

const FRAG_METAL = /* glsl */ `
float metalnessFactor = vPeopleMat.y;
`;

/** Replace `what` in `text`, loudly if it is not there (a newer three, or the look's patch changed). */
function swap(text, what, by, where) {
  if (!text.includes(what)) throw new Error(`people material: "${what.trim().slice(0, 50)}" not found in the ${where} shader`);
  return text.replace(what, by);
}

/**
 * Patch a shader (already through patchLook for the colour one) for the people: `depth` for a shadow caster's.
 * `variant` (the walkers', render3d/walkers/material.js) may bring its own uniforms, declarations (`pars`), the
 * top of main() in place of the route's (`main`: it must set pYaw, pAdv and pSkin) and lines after the rest
 * pose is placed (`begin`: `transformed` may be moved further).
 */
export function patchPeopleShader(shader, depth, variant = null) {
  Object.assign(shader.uniforms, shared(), depth ? { uLookTime: LOOK.uniforms.uLookTime } : {}, variant ? variant.uniforms : beastBones());
  let v = shader.vertexShader;
  v = swap(v, '#include <common>', `#include <common>\n${depth ? '#define PEOPLE_DEPTH\nuniform float uLookTime;\n' : ''}${VERT_PARS()}${variant ? variant.pars : BEAST_PARS()}`, 'vertex');
  v = swap(v, 'void main() {', variant ? variant.main : VERT_MAIN, 'vertex');
  v = swap(v, '#include <begin_vertex>', VERT_BEGIN + (variant ? variant.begin : ''), 'vertex');
  if (!depth) v = swap(v, '#include <beginnormal_vertex>', VERT_NORMAL, 'vertex');
  shader.vertexShader = v;
  if (!depth) {
    let f = shader.fragmentShader;
    f = swap(f, '#include <common>', `#include <common>\n${FRAG_PARS}`, 'fragment');
    f = swap(f, '#include <map_fragment>', FRAG_MAP, 'fragment');
    f = swap(f, '#include <roughnessmap_fragment>', FRAG_ROUGH, 'fragment');
    f = swap(f, '#include <metalnessmap_fragment>', FRAG_METAL, 'fragment');
    // (The normal map's chunk is still an include here: its text, with the slot's share of the weave.)
    f = swap(f, '#include <normal_fragment_maps>', swap(ShaderChunk.normal_fragment_maps, 'mapN.xy *= normalScale;', 'mapN.xy *= normalScale * vPeopleMat.z;', 'normal map') + FRAG_BUMP, 'fragment');
    // The look's snow and wet (materials.js FRAG_SURFACE) by the slot: none on a face, all on a mantle.
    f = swap(f, 'float cover = uLookSnow * uLookSnowMul;', 'float cover = uLookSnow * uLookSnowMul * vPeopleMat.w;', 'fragment');
    f = swap(f, 'float wet = uLookWet * uLookWetMul * ( 1.0 - lookSnowAmt );', 'float wet = uLookWet * uLookWetMul * vPeopleWet.x * ( 1.0 - lookSnowAmt );', 'fragment');
    shader.fragmentShader = f;
  }
}

/** The people's material: the look's (wool's texture for the cloth), skinned and coloured by slot. */
export function peopleMaterial() {
  return cachedMaterial('people', () => {
    const wool = surfaceTextures('wool');
    const m = new MeshStandardMaterial({
      color: 0xffffff, roughness: 1, metalness: 1, vertexColors: false,
      map: wool.map, normalMap: wool.normalMap, normalScale: new Vector2(0.8, 0.8), roughnessMap: wool.orm, metalnessMap: wool.orm,
    });
    m.name = 'people';
    patchLook(m, { snow: 1, wet: 1 });
    const look = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      look(shader, renderer);
      patchPeopleShader(shader, false);
    };
    m.customProgramCacheKey = () => 'people2';
    return m;
  });
}

/** The people's shadow casters: the sun's depth (and a lamp's distance, the lab's torch), skinned alike. */
export function peopleDepthMaterial(kind = 'depth') {
  return cachedMaterial(`people-${kind}`, () => {
    const m = kind === 'depth' ? new MeshDepthMaterial() : new MeshDistanceMaterial();
    m.onBeforeCompile = (shader) => patchPeopleShader(shader, true);
    m.customProgramCacheKey = () => `people-${kind}1`;
    return m;
  });
}

export { CLIP_INDEX };
