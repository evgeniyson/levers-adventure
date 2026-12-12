import { Vector2 } from 'three';

/**
 * Cutaway for the third-person camera: walls (and whatever hangs on them) in the rows behind
 * the party sink to low stubs, so the camera always sees the heroes. Everything is decided per
 * module by its anchor (the centre of the solid cell it belongs to), so a whole wall sinks
 * together, smoothly, as the party walks away from it or turns.
 */

/** Rows whose anchor is this far behind the party (metres along its facing) are full stubs... */
const CUT_FROM = -1.9;
/** ...and from here on forward they stand at full height. */
const CUT_TO = -1.1;
/** Height of a cut wall, as a fraction of the full height. */
export const CUT_STUB = 0.14;

/** Shared by every cutaway material: the party's position and facing (xz). */
export const cutUniforms = {
  uCutParty: { value: new Vector2() },
  uCutFwd: { value: new Vector2(0, -1) },
};

/** Call every frame with the party's (animated) position and facing. */
export function setCut(x: number, z: number, yaw: number): void {
  cutUniforms.uCutParty.value.set(x, z);
  cutUniforms.uCutFwd.value.set(-Math.sin(yaw), -Math.cos(yaw));
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Height scale (CUT_STUB..1) of a module anchored at (ax, az): the same formula as the shader. */
export function cutScale(ax: number, az: number): number {
  const p = cutUniforms.uCutParty.value;
  const f = cutUniforms.uCutFwd.value;
  const along = (ax - p.x) * f.x + (az - p.y) * f.y;
  return CUT_STUB + (1 - CUT_STUB) * smoothstep(CUT_FROM, CUT_TO, along);
}

/**
 * Size (0..1) of a small thing hung on a wall anchored at (ax, az) — a torch, a lever: it
 * shrinks away (towards its mount) while its wall sinks, instead of floating in the air.
 */
export function cutShrink(ax: number, az: number): number {
  return smoothstep(0.3, 0.85, cutScale(ax, az));
}

/** Vertex shader declarations (instanced: one anchor per instance). */
export const CUT_PARS = /* glsl */ `
uniform vec2 uCutParty;
uniform vec2 uCutFwd;
attribute vec2 cutAnchor;
float cutScale() {
  float along = dot(cutAnchor - uCutParty, uCutFwd);
  return mix(${CUT_STUB.toFixed(3)}, 1.0, smoothstep(${CUT_FROM.toFixed(3)}, ${CUT_TO.toFixed(3)}, along));
}
`;

/**
 * Replacement for three's <project_vertex>: squash the instance towards the floor (y = 0 in the
 * instance's parent space, which is the floor for every module).
 */
export const CUT_PROJECT = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition.y *= cutScale();
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;
