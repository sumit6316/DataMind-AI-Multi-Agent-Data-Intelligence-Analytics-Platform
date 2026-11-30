import { MeshPhysicalMaterial, type ColorRepresentation } from 'three';
import { addCoatShader } from './shaders';

export type MascotFinish = 'lilac' | 'opal' | 'ink';

export interface MascotMaterialOptions {
  color?: ColorRepresentation;
  roughness?: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: ColorRepresentation;
  iridescence?: number;
  eyeColor?: ColorRepresentation;
  eyeRoughness?: number;
}

const finishes = {
  lilac: {
    color: '#b7a2d8',
    roughness: 0.43,
    metalness: 0.21,
    clearcoat: 0.18,
    clearcoatRoughness: 0.38,
    sheen: 0.28,
    sheenColor: '#c8b5df',
    iridescence: 0,
  },
  opal: {
    color: '#f3eff4',
    roughness: 0.115,
    metalness: 0.85,
    clearcoat: 0.56,
    clearcoatRoughness: 0.105,
    sheen: 0.1,
    sheenColor: '#c2eff3',
    iridescence: 1,
  },
  ink: {
    color: '#1c1c23',
    roughness: 0.48,
    metalness: 0.16,
    clearcoat: 0.08,
    clearcoatRoughness: 0.42,
    sheen: 0.22,
    sheenColor: '#494751',
    iridescence: 0,
  },
} satisfies Record<MascotFinish, MascotMaterialOptions>;

export function createMascotMaterials(
  finish: MascotFinish = 'lilac',
  options: MascotMaterialOptions = {},
) {
  const coat = new MeshPhysicalMaterial({
    name: 'Mascot coat',
    ior: 1.46,
    sheenRoughness: 0.65,
    iridescenceIOR: 1.9,
  });
  const eye = new MeshPhysicalMaterial({
    name: 'Black pearl eyes',
    color: options.eyeColor ?? '#100f15',
    metalness: 0.13,
    roughness: options.eyeRoughness ?? 0.27,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
    ior: 1.5,
  });
  addCoatShader(coat);
  function setFinish(next: MascotFinish, overrides: MascotMaterialOptions = {}) {
    const settings = { ...finishes[next], ...options, ...overrides };
    coat.color.set(settings.color);
    coat.roughness = settings.roughness;
    coat.metalness = settings.metalness;
    coat.clearcoat = settings.clearcoat;
    coat.clearcoatRoughness = settings.clearcoatRoughness;
    coat.sheen = settings.sheen;
    coat.sheenColor.set(settings.sheenColor);
    coat.iridescence = settings.iridescence;
    eye.color.set(settings.eyeColor ?? '#100f15');
    eye.roughness = settings.eyeRoughness ?? 0.27;
  }
  setFinish(finish);
  return {
    coat,
    eye,
    setFinish,
    dispose() {
      coat.dispose();
      eye.dispose();
    },
  };
}
