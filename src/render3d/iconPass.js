/**
 * iconPass.js
 * ----------------------------------------------------------------------------
 * The build menu's pictures: each building's own 3D model, taken once in
 * plain noon light from the game's angle, so an icon is always what will
 * stand on the map (ui/icons.js asks and scales it down).
 *
 * The model is drawn on the game's own WebGL canvas between two frames (its
 * programs are compiled for that output: a render target of its own would
 * need another set) in a corner of it, and read back at once; the next frame
 * covers it. That canvas has no alpha, so the picture is taken twice, over
 * black and over white: where the two differ the background shows through,
 * by just that much (alpha = 1 - (white - black)).
 * ----------------------------------------------------------------------------
 */

import { Group, InstancedMesh, Matrix4, OrthographicCamera, Color, Box3, Vector3 } from 'three';
import { BUILDINGS } from '../data/buildings.js';
import { MODELS, partShows, TILE_M } from './models.js';
import { LOOK } from './materials.js';
import { BACK } from './projection.js';

/** The picture's side in px (scaled down by the menu: about three times its size there). */
const SIZE = 192;
/** Where the model stands while it is taken (tiles): far off the map, out of the sun's shadow map, inside the look's fade (materials.js uLookFade). */
const FAR = -400;

/** Kits that show a tool better than its bare variant would. */
const SHOWN = Object.freeze({
  house: ['house:cottage:0', 'open'],
  wall: ['wall:tufa:straight:0', 'always'],
  aqueduct: ['aqueduct:tufa:a-a-', 'always'],
});

export class IconPass {
  /** @param {import('./webglBackend.js').WebGLBackend} be */
  constructor(be) {
    this.be = be;
    this.group = new Group();
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  }

  /** The kits of tool `key`: [{ key, state, ice, m }] (m its place, metres from the building's middle), or null. */
  kitsOf(key) {
    if (SHOWN[key]) return [{ key: SHOWN[key][0], state: SHOWN[key][1], m: new Matrix4() }];
    const def = BUILDINGS[key];
    if (!def || !Object.prototype.hasOwnProperty.call(MODELS, key)) return null;
    const out = [];
    const S = def.size || 1;
    // (A hippodrome is a row of sections, each a model of its own.)
    const n = def.span || 1;
    for (let s = 0; s < n; s++) {
      const type = s && BUILDINGS[`${key}_part`] ? `${key}_part` : key;
      const b = { id: null, type, def: BUILDINGS[type] || def, x: 0, y: 0, size: S, turn: 0, hasWater: true, efficiency: 1, section: s };
      const at = new Matrix4().makeTranslation((s - (n - 1) / 2) * S * TILE_M, 0, 0);
      const v = MODELS[type].variant(b, { snow: 0 }, this.be.models);
      out.push({ key: v.key, state: v.state, ice: v.ice, m: at });
      for (const it of v.more || []) {
        for (let j = 0; j < it.n; j++) out.push({ key: it.key, state: it.state || 'always', m: at.clone().multiply(new Matrix4().fromArray(it.mats, j * 16)) });
      }
    }
    return out;
  }

  /** Take tool `key`'s picture: a SIZE px canvas, transparent round the model, or null (no model). */
  take(key) {
    const { be, group, camera } = this;
    const kits = this.kitsOf(key);
    if (!kits) return null;
    const place = new Matrix4().makeTranslation(FAR, 0, FAR).scale(new Vector3(1 / TILE_M, 1 / TILE_M, 1 / TILE_M));
    const box = new Box3();
    const made = [];
    for (const k of kits) {
      const kit = be.models.kitFor(k.key, 1).kit;
      const m = place.clone().multiply(k.m);
      for (const part of kit.parts) {
        if (!partShows(part.when, k.state, k.ice)) continue;
        const im = new InstancedMesh(part.geometry, part.material, 1);
        im.setMatrixAt(0, m);
        im.receiveShadow = true;
        im.frustumCulled = false;
        group.add(im);
        made.push(im);
        part.geometry.computeBoundingBox();
        box.union(part.geometry.boundingBox.clone().applyMatrix4(m));
      }
    }
    if (!made.length || box.isEmpty()) return null;
    box.min.y = Math.max(box.min.y, 0);
    this.aim(box);
    try {
      return this.shoot(camera);
    } finally {
      for (const im of made) {
        group.remove(im);
        im.dispose(); // (its instance buffer; the geometry and the material are the kit's)
      }
    }
  }

  /** Aim the camera at `box` from the game's angle, the whole of it in the square. */
  aim(box) {
    const { camera } = this;
    const mid = box.getCenter(new Vector3());
    camera.position.copy(mid).addScaledVector(new Vector3(...BACK), 50);
    camera.up.set(0, 1, 0);
    camera.lookAt(mid);
    camera.updateMatrixWorld(true);
    const p = new Vector3();
    let r = 0;
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(camera.matrixWorldInverse);
      r = Math.max(r, Math.abs(p.x), Math.abs(p.y));
    }
    r *= 1.02;
    camera.left = -r;
    camera.right = r;
    camera.top = r;
    camera.bottom = -r;
    camera.updateProjectionMatrix();
  }

  /** Draw the group over black and over white in the canvas's corner and make the one picture of the two. */
  shoot(camera) {
    const { be, group } = this;
    const { gl, rig } = be;
    const u = LOOK.uniforms;
    const was = { snow: u.uLookSnow.value, wet: u.uLookWet.value, clear: gl.getClearColor(new Color()), alpha: gl.getClearAlpha(), sun: rig.sun.position.clone(), aim: rig.sun.target.position.clone() };
    const slots = [rig.groundSlot, rig.modelSlot, rig.ghostSlot];
    const shown = slots.map((s) => s.visible);
    const n = Math.min(SIZE, gl.domElement.width, gl.domElement.height);
    const ctx = gl.getContext();
    const px = [new Uint8Array(n * n * 4), new Uint8Array(n * n * 4)];
    try {
      for (const s of slots) s.visible = false;
      rig.scene.add(group);
      // Plain noon, no snow or wet.
      rig.ensureEnv();
      rig.light({});
      rig.sun.target.position.set(0, 0, 0);
      rig.sun.position.copy(rig.sunDir).multiplyScalar(100);
      rig.sun.target.updateMatrixWorld();
      rig.sun.updateMatrixWorld();
      u.uLookSnow.value = 0;
      u.uLookWet.value = 0;
      rig.sun.shadow.needsUpdate = !rig.sun.shadow.map; // (a map never drawn would be no texture at all)
      gl.setScissorTest(true);
      gl.setScissor(0, 0, n, n);
      gl.setViewport(0, 0, n, n);
      [0x000000, 0xffffff].forEach((c, i) => {
        gl.setClearColor(c, 1);
        gl.clear(true, true, true);
        rig.render(camera);
        ctx.readPixels(0, 0, n, n, ctx.RGBA, ctx.UNSIGNED_BYTE, px[i]);
      });
    } finally {
      gl.setScissorTest(false);
      gl.setViewport(0, 0, gl.domElement.width, gl.domElement.height);
      gl.setClearColor(was.clear, was.alpha);
      u.uLookSnow.value = was.snow;
      u.uLookWet.value = was.wet;
      rig.scene.remove(group);
      rig.sun.position.copy(was.sun);
      rig.sun.target.position.copy(was.aim);
      slots.forEach((s, i) => { s.visible = shown[i]; });
    }
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d');
    const img = g.createImageData(n, n);
    const [black, white] = px;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const s = ((n - 1 - y) * n + x) * 4; // (WebGL's rows run up the picture)
        const d = (y * n + x) * 4;
        const a = 255 - Math.max(0, Math.min(255, white[s + 1] - black[s + 1]));
        if (!a) continue;
        for (let k = 0; k < 3; k++) img.data[d + k] = Math.min(255, (black[s + k] * 255) / a);
        img.data[d + 3] = a;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }
}
