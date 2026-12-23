/**
 * ground/plainGround.js
 * ----------------------------------------------------------------------------
 * The plain ground: the same map as the full ground (groundMaterial.js), read
 * from the same type and site maps, in flat colours with a little grain. No
 * textures, no light, no branches worth the name: a few hundred bytes of
 * shader that compiles in a frame and costs next to nothing.
 *
 * Two jobs:
 *   - The first picture. The full ground's shader and its painted layers take
 *     a second or two to be ready on a cold GPU cache; the city stands on
 *     this one until then (groundPass.js).
 *   - A computer without a graphics chip (SwiftShader, as on the CI), where
 *     the full ground is a slideshow: Settings > Ground > Plain, which Auto
 *     picks there.
 *
 * Colours are sRGB bytes written as they are, close to what the full ground
 * comes to after its light and tone mapping, so the swap is a sharpening and
 * not a change of scene. Its uniforms carry the full material's names
 * (ground.js sets either alike); those it has no use for are only held.
 * ----------------------------------------------------------------------------
 */

import { RawShaderMaterial, GLSL3, Vector2, Vector3 } from 'three';
import { KIND, SITE } from './groundMap.js';
import { HORIZON_RGB } from './apron.js';

/** An sRGB hex colour as a GLSL vec3. */
const c = (hex) => `vec3( ${[16, 8, 0].map((s) => (((hex >> s) & 255) / 255).toFixed(4)).join(', ')} )`;

/** Each kind's colour, and how much the season tints it (KIND order). */
const KINDS = [];
KINDS[KIND.GRASS] = [0x7f9450, 1];
KINDS[KIND.MEADOW] = [0x94a04c, 1];
KINDS[KIND.SCRUB] = [0xa9a268, 0.5];
KINDS[KIND.FOREST] = [0x5e6038, 0.4];
KINDS[KIND.ROCK] = [0x988d72, 0];
KINDS[KIND.SAND] = [0xcbb78c, 0];
KINDS[KIND.BEACH] = [0xcfbf9c, 0];
KINDS[KIND.SOIL] = [0x8a6f50, 0];
KINDS[KIND.BED] = [0xa39a7a, 0];

const VERTEX = `
in vec3 position;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec2 vP;
void main() {
  vP = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const FRAGMENT = `
precision highp float;
precision highp int;
uniform sampler2D uTypes;
uniform sampler2D uSites;
uniform vec2 uMapSize;
uniform vec3 uGVeg;
uniform float uGVegAmt, uGSnow, uGWet, uGApron;
uniform vec3 uGHorizon;
in vec2 vP;
out vec4 outColor;
const vec4 K[${KINDS.length}] = vec4[${KINDS.length}]( ${KINDS.map(([h, s]) => `vec4( ${c(h)}, ${s.toFixed(2)} )`).join(', ')} );
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float noise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
vec4 tile( sampler2D t, ivec2 i ) { return floor( texelFetch( t, clamp( i, ivec2( 0 ), ivec2( uMapSize ) - 1 ), 0 ) * 255.0 + 0.5 ); }
void main() {
  vec2 p = vP;
  bool apron = p.x < 0.0 || p.y < 0.0 || p.x >= uMapSize.x || p.y >= uMapSize.y;
  float n = noise( p * 1.3 ), m = noise( p * 0.17 + 5.0 );
  // The four tile middles round the point: their kinds' colours, and the shore between them.
  vec2 b = p - 0.5;
  ivec2 i0 = ivec2( floor( b ) );
  vec2 f = b - floor( b );
  vec4 T[4] = vec4[4]( tile( uTypes, i0 ), tile( uTypes, i0 + ivec2( 1, 0 ) ), tile( uTypes, i0 + ivec2( 0, 1 ) ), tile( uTypes, i0 + ivec2( 1, 1 ) ) );
  vec4 w = vec4( ( 1.0 - f.x ) * ( 1.0 - f.y ), f.x * ( 1.0 - f.y ), ( 1.0 - f.x ) * f.y, f.x * f.y );
  float shore = dot( w, vec4( T[0].b, T[1].b, T[2].b, T[3].b ) ) / 16.0 - 8.0 + ( n - 0.5 ) * 0.2;
  vec4 s = max( w - 0.18 + ( n - 0.5 ) * 0.12, 0.0 );
  s /= max( s.x + s.y + s.z + s.w, 1e-4 );
  vec4 k = K[int( T[0].r )] * s.x + K[int( T[1].r )] * s.y + K[int( T[2].r )] * s.z + K[int( T[3].r )] * s.w;
  vec3 col = k.rgb * ( 0.93 + 0.14 * n );
  float l = dot( col, vec3( 0.3, 0.59, 0.11 ) );
  vec3 veg = pow( uGVeg, vec3( 0.4545 ) );
  col = mix( col, veg * l / max( dot( veg, vec3( 0.3, 0.59, 0.11 ) ), 1e-3 ), k.a * uGVegAmt * 0.6 );
  col *= mix( vec3( 1.0 ), mix( vec3( 0.86, 0.95, 0.84 ), vec3( 1.12, 1.04, 0.92 ), m ), k.a );
  float clear = 0.0; // (what is walked or worked: thin snow)
  if ( !apron ) {
    ivec2 ti = ivec2( floor( p ) );
    vec2 q = p - floor( p );
    vec4 own = tile( uTypes, ti );
    vec4 st = tile( uSites, ti );
    int site = int( st.r );
    if ( site != 0 ) {
      float row = 0.5 + 0.5 * sin( ( ( int( st.a ) >> 6 & 1 ) == 1 ? p.x : p.y ) * 50.0 );
      vec3 soil = ${c(0x8a6a4c)} * ( 0.88 + 0.2 * row );
      float grown = smoothstep( 0.05, 0.6, st.g / 255.0 );
      if ( site == ${SITE.YARD} || site == ${SITE.PEN} ) col = ${c(0xab9673)} * ( 0.94 + 0.12 * n );
      else if ( site == ${SITE.FOOTING} || site == ${SITE.PADDOCK} ) col = mix( col, ${c(0xab9673)}, 0.45 );
      else if ( site == ${SITE.SOIL} ) col = soil;
      else if ( site == ${SITE.GRAIN} ) col = mix( soil, mix( ${c(0x93a04a)}, ${c(0xd0a951)}, smoothstep( 0.6, 0.95, st.g / 255.0 ) ) * ( 0.9 + 0.15 * row ), grown );
      else if ( site == ${SITE.VEG} ) col = mix( soil, ${c(0x6f8a42)}, grown * row );
      else if ( site == ${SITE.FLAX} ) col = mix( soil, ${c(0x8798a8)}, grown * row );
      clear = 0.35;
    }
    int g = int( own.g );
    int surf = ( g >> 4 ) & 3;
    if ( surf != 0 && ( g & 128 ) == 0 ) {
      // The road: a middle square and an arm to each side it goes on to.
      float a = surf == 1 ? 0.12 : 0.04;
      bvec4 on = bvec4( ( g & 1 ) != 0, ( g & 2 ) != 0, ( g & 4 ) != 0, ( g & 8 ) != 0 );
      bool inX = q.x > a && q.x < 1.0 - a, inY = q.y > a && q.y < 1.0 - a;
      bool road = surf == 3 || ( inX && inY ) || ( inX && ( ( on.x && q.y < 0.5 ) || ( on.z && q.y > 0.5 ) ) ) || ( inY && ( ( on.w && q.x < 0.5 ) || ( on.y && q.x > 0.5 ) ) );
      if ( road ) col = surf == 1 ? ${c(0xcdbb9b)} * ( 0.94 + 0.1 * n ) : surf == 2 ? ${c(0x6d655e)} * ( 0.86 + 0.28 * hash( floor( p * 7.0 ) ) ) : ${c(0xc9bb9c)} * ( 0.92 + 0.14 * hash( floor( p * 3.0 ) ) );
      if ( road ) clear = 0.7;
    }
    if ( ( g & 64 ) != 0 ) col = mix( ( int( own.a ) & 8 ) != 0 ? ${c(0x4a443f)} : ${c(0x9a8e7e)}, col, smoothstep( 0.55, 0.8, hash( floor( p * 9.0 ) ) ) );
  }
  col *= 1.0 - uGWet * 0.22;
  float snow = smoothstep( 1.0 - uGSnow * 1.15, 1.15 - uGSnow * 1.15, n * 0.6 + m * 0.4 ) * step( 0.01, uGSnow ) * ( 1.0 - clear );
  col = mix( col, vec3( 0.88, 0.91, 0.95 ), snow );
  // Water: pale over the shallows, its own colour out from the shore.
  if ( shore < 0.0 ) {
    float sea = step( 1.5, dot( w, vec4( float( ( int( T[0].a ) & 3 ) == 2 ), float( ( int( T[1].a ) & 3 ) == 2 ), float( ( int( T[2].a ) & 3 ) == 2 ), float( ( int( T[3].a ) & 3 ) == 2 ) ) ) * 2.0 );
    vec3 deep = mix( ${c(0x4a7a78)}, ${c(0x2f6188)}, sea ) * ( 0.94 + 0.12 * m );
    col = mix( mix( ${c(0x9ab3a0)}, ${c(0x7fb0ae)}, sea ), deep, smoothstep( 0.0, 1.4, -shore ) );
    col = mix( vec3( 0.86, 0.9, 0.88 ), col, smoothstep( 0.02, 0.07, -shore + ( 1.0 - sea ) ) );
  }
  if ( apron ) {
    float d = length( max( max( -p, p - uMapSize ), 0.0 ) );
    col *= 0.8 + 0.2 * smoothstep( 0.0, 2.5, d );
    col = mix( col, uGHorizon, smoothstep( 0.2, 1.0, d / max( uGApron, 1.0 ) ) );
  }
  outColor = vec4( col, 1.0 );
}`;

/** The plain ground's material on a map's type and site textures (`userData.ground`: its uniforms, as groundMaterial's). */
export function plainGroundMaterial(types, sites) {
  const u = {
    uTypes: { value: types }, uSites: { value: sites },
    uMapSize: { value: new Vector2(types.image.width, types.image.height) },
    uGVeg: { value: new Vector3(1, 1, 1) }, uGVegAmt: { value: 0 }, uGDry: { value: 0 }, uGFlowers: { value: 1 }, uGLeaves: { value: 0 },
    uGSnow: { value: 0 }, uGWet: { value: 0 }, uGRain: { value: 0 }, uGTime: { value: 0 },
    uGSkyColor: { value: new Vector3() }, uGSkyRefl: { value: 0 }, uGSun: { value: 1 }, uGApron: { value: 0 },
    uGHorizon: { value: new Vector3(HORIZON_RGB[0] / 255, HORIZON_RGB[1] / 255, HORIZON_RGB[2] / 255) },
  };
  const mat = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: u, depthTest: false, depthWrite: false });
  mat.name = 'ground-plain';
  mat.userData.ground = u;
  return mat;
}
