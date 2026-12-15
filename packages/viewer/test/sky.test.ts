import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { shadeUnderClouds } from '../src/sky.ts';

describe('shadeUnderClouds', () => {
  const lambert = (): { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string } => ({
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  });

  it('finds every place it rewrites in the lit shader of the three.js in use', () => {
    // if a three.js upgrade renames one of these, the clouds would silently stop casting shade
    const { vertexShader, fragmentShader } = lambert();
    expect(vertexShader).toContain('#include <project_vertex>');
    expect(vertexShader).toContain('#include <common>');
    expect(fragmentShader).toContain('#include <opaque_fragment>');
  });

  it('passes each surface its place on the ground and darkens it by the cloud picture there', () => {
    const shader = lambert();
    shadeUnderClouds(shader);
    expect(shader.vertexShader).toContain('vCloud = ( modelMatrix * onGround ).xz;');
    expect(shader.vertexShader).toContain('onGround = instanceMatrix * onGround;'); // copies of one model each look up their own place
    expect(shader.fragmentShader).toContain('outgoingLight *= 1.0 - uCloudShade * texture2D( uCloudMap, vCloud * uCloudScale - uCloudShift ).r;');
    expect(shader.fragmentShader.indexOf('outgoingLight *=')).toBeLessThan(shader.fragmentShader.indexOf('#include <opaque_fragment>'));
    expect(Object.keys(shader.uniforms).sort()).toEqual(['uCloudMap', 'uCloudScale', 'uCloudShade', 'uCloudShift']);
  });

  it('gives every material the same uniforms, so one wind moves all the shadows', () => {
    const a = lambert();
    const b = lambert();
    shadeUnderClouds(a);
    shadeUnderClouds(b);
    expect(a.uniforms.uCloudShift).toBe(b.uniforms.uCloudShift);
  });
});
