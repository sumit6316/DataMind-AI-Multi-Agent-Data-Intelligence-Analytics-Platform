import { Color, MeshPhysicalMaterial, ShaderMaterial } from 'three';

/** Thin-film interference follows the curved surface through Three's physical BRDF.
 * Object-space thickness variation keeps the pearl stationary when the camera moves.
 */
export function addCoatShader(material: MeshPhysicalMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoatPoint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoatPoint = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoatPoint;')
      .replace(
        '#include <lights_physical_fragment>',
        `
        #include <lights_physical_fragment>
        #ifdef USE_IRIDESCENCE
          float layer = 0.5 + 0.5 * sin(dot(vCoatPoint, vec3(3.3, 2.5, -1.9))
                          + 1.2 * sin(dot(vCoatPoint, vec3(2.4, -0.8, 2.1))));
          material.iridescenceThickness = mix(230.0, 530.0, layer);
        #endif
      `,
      );
  };
  material.customProgramCacheKey = () => 'datamind-physical-coat-v1';
}

/**
 * Three overlapping penumbrae in local X/Z. Two tight lobes ground the feet
 * and a wider, slightly left-shifted lobe represents light blocked by the body.
 */
export function contactShadowMaterial(opacity: number, color: Color) {
  return new ShaderMaterial({
    uniforms: {
      shadowTint: { value: color },
      shadowOpacity: { value: opacity },
    },
    vertexShader: `
      varying vec2 floorPoint;
      void main() {
        floorPoint = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 floorPoint;
      uniform vec3 shadowTint;
      uniform float shadowOpacity;
      float penumbra(vec2 center, vec2 radius) {
        vec2 p = (floorPoint-center) / radius;
        return exp(-dot(p,p));
      }
      void main() {
        float spill = penumbra(vec2(-0.20,0.06),vec2(0.86,0.48));
        float body = penumbra(vec2(-0.055,0.005),vec2(0.59,0.28));
        float leftFoot = penumbra(vec2(-0.26,-0.035),vec2(0.18,0.13));
        float rightFoot = penumbra(vec2(0.26,-0.035),vec2(0.18,0.13));
        float alpha = shadowOpacity * (0.25*spill + 0.33*body + 0.64*(leftFoot+rightFoot));
        gl_FragColor = vec4(shadowTint, clamp(alpha,0.0,0.90));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}
