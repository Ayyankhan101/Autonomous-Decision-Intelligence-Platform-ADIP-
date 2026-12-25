import * as THREE from 'three';

/**
 * Windows, shutters and shop signs are drawn in the shader from the world position, so every wall gets
 * floors at true scale. Works for single meshes and for instanced meshes. The look is the approved mockup's.
 */
export function facadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;').replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 wq = vec4(transformed, 1.); vec3 nq = objectNormal;
      #ifdef USE_INSTANCING
        wq = instanceMatrix * wq; nq = mat3(instanceMatrix) * (nq / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)));
      #endif
      vWp = (modelMatrix * wq).xyz; vWn = normalize(nq);`,
    );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vWp; varying vec3 vWn;
      float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      if (abs(vWn.y) < .5) {
        vec2 tg = normalize(vec2(-vWn.z, vWn.x));
        vec2 g = vec2(dot(vWp.xz, tg) / 2.9, vWp.y / 3.2), f = fract(g), c = floor(g), aa = fwidth(g) + 1e-4;
        float fade = 1. - smoothstep(.3, .8, max(aa.x, aa.y)), r = h1(c + floor(vWn.xz * 7.));
        vec3 wall = diffuseColor.rgb;
        if (g.y > 1.) {
          float w = smoothstep(.26 - aa.x, .26, f.x) * smoothstep(.76 + aa.x, .76, f.x) * smoothstep(.28 - aa.y, .28, f.y) * smoothstep(.78 + aa.y, .78, f.y);
          float sill = smoothstep(.22 - aa.y, .22, f.y) * smoothstep(.28 + aa.y, .28, f.y) * step(.2, f.x) * step(f.x, .82);
          vec3 glass = mix(vec3(.10, .15, .19), vec3(.36, .46, .54), r * .8);
          wall = mix(wall, wall * .72, sill * .7);
          wall = mix(wall, glass, w * step(.12, r));
          wall *= 1. - .16 * smoothstep(.95, 1., f.y);
        } else {
          vec3 sh = r < .3 ? vec3(.33, .37, .39) : r < .5 ? vec3(.20, .33, .33) : r < .7 ? vec3(.40, .29, .22) : vec3(.46, .45, .42);
          float open = step(.07, f.x) * step(f.x, .93);
          vec3 shop = mix(wall * .8, sh * (.9 + .1 * step(.5, fract(vWp.y * 5.))), open * step(g.y, .74));
          vec3 sign = r < .35 ? vec3(.62, .20, .16) : r < .6 ? vec3(.16, .34, .30) : r < .8 ? vec3(.75, .66, .45) : vec3(.20, .30, .46);
          wall = mix(shop, sign, open * step(.76, g.y) * step(g.y, .96));
        }
        vec3 mean = mix(diffuseColor.rgb, diffuseColor.rgb * .80 + vec3(.02, .03, .04), .8);
        diffuseColor.rgb = mix(mean, wall, fade);
      }`,
      );
  };
  return m;
}
