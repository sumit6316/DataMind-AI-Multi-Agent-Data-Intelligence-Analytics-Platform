import {
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// All profiles are measured from the threshold; the hinge rotates in its jamb.
function arch(width: number, height: number, bottom = 0) {
  const shape = new Shape();
  const radius = width / 2;
  const spring = height - radius;
  shape.moveTo(-radius, bottom);
  shape.lineTo(radius, bottom);
  shape.lineTo(radius, spring);
  shape.absarc(0, spring, radius, 0, Math.PI, false);
  shape.closePath();
  return shape;
}

export function createDoor() {
  const root = new Group();
  const hinge = new Group();
  const geometry = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  function satin(color: string, roughness = 0.47, metalness = 0.06) {
    const material = new MeshStandardMaterial({ color, roughness, metalness });
    materials.add(material);
    return material;
  }
  const marble = satin('#d6cce2');
  const trim = satin('#ece2f4', 0.33);
  const leaf = satin('#9f85c0', 0.33, 0.12);
  const reveal = satin('#302a41');
  const bevel = satin('#cbb7da', 0.3, 0.22);
  const nickel = satin('#c4b9ce', 0.19, 0.8);
  const black = satin('#292333', 0.3);
  const glass = new MeshPhysicalMaterial({
    color: new Color('#81759b'),
    roughness: 0.13,
    metalness: 0.42,
    clearcoat: 1,
    iridescence: 0.23,
    iridescenceIOR: 1.27,
    envMapIntensity: 1.1,
  });
  materials.add(glass);
  const place = (parent: Group, geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0) => {
    geometry.add(geo);
    const mesh = new Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  function extrusion(shape: Shape, depth: number, edge: number) {
    return new ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSegments: 3,
      bevelSize: edge,
      bevelThickness: edge,
      curveSegments: 48,
      steps: 1,
    });
  }
  function surround(
    outer: number,
    outerHeight: number,
    inner: number,
    innerHeight: number,
    depth: number,
    mat: Material,
    z: number,
  ) {
    const moulding = arch(outer, outerHeight);
    const opening = new Path(arch(inner, innerHeight, 0.055).getPoints(52).reverse());
    moulding.holes.push(opening);
    place(root, extrusion(moulding, depth, 0.022), mat, 0, 0, z);
  }

  // Steps support an opaque arched recess with a raised double moulding.
  place(root, new RoundedBoxGeometry(2.25, 0.115, 1.12, 3, 0.043), marble, 0, -0.105, 0.22);
  place(root, new RoundedBoxGeometry(2.05, 0.1, 0.83, 3, 0.032), trim, 0, -0.014, 0.12);
  place(root, extrusion(arch(1.76, 2.97), 0.07, 0.018), reveal, 0, 0, -0.22);
  surround(1.96, 3.13, 1.67, 2.96, 0.23, marble, -0.12);
  surround(1.83, 3.05, 1.68, 2.96, 0.07, trim, 0.13);
  const doorWidth = 1.615;
  const half = doorWidth / 2;
  root.add(hinge);
  hinge.position.set(-half, 0.066, 0.126);
  place(hinge, extrusion(arch(doorWidth, 2.865), 0.085, 0.014), leaf, half, 0, -0.07);
  const facePanel = arch(1.44, 2.78, 0.095);
  facePanel.holes.push(new Path(arch(1.423, 2.7715, 0.104).getPoints(48).reverse()));
  place(hinge, extrusion(facePanel, 0.005, 0.002), bevel, half, 0, 0.032);

  // The inset porthole catches the studio strip lights even when the door turns.
  const cy = 1.99;
  place(hinge, new CircleGeometry(0.288, 64), black, half, cy, 0.024);
  const lens = place(hinge, new SphereGeometry(0.253, 48, 20), glass, half, cy, 0.034);
  lens.scale.z = 0.36;
  place(hinge, new TorusGeometry(0.27, 0.024, 12, 72), nickel, half, cy, 0.045);
  const screwGeo = new CylinderGeometry(0.008, 0.008, 0.008, 9);
  for (let index = 0; index < 8; index++) {
    const angle = ((index + 0.5) * Math.PI) / 4;
    const screw = place(
      hinge,
      screwGeo,
      black,
      half + 0.27 * Math.cos(angle),
      cy + 0.27 * Math.sin(angle),
      0.065,
    );
    screw.rotation.x = Math.PI / 2;
  }
  const mount = place(
    hinge,
    new CylinderGeometry(0.067, 0.067, 0.046, 24),
    nickel,
    doorWidth - 0.19,
    1.17,
    0.054,
  );
  mount.rotation.x = Math.PI / 2;
  place(
    hinge,
    new RoundedBoxGeometry(0.255, 0.041, 0.067, 3, 0.018),
    nickel,
    doorWidth - 0.28,
    1.17,
    0.102,
  );
  const groove = new BoxGeometry(0.5, 0.009, 0.006);
  for (let i = 0; i < 4; i++) place(hinge, groove, bevel, half, 0.36 + i * 0.044, 0.034);
  for (const y of [0.47, 2.1])
    place(root, new CylinderGeometry(0.025, 0.025, 0.16, 14), nickel, -half, y, 0.16);
  root.position.set(-0.74, 0.16, -0.54);
  root.rotation.y = -0.24;
  return {
    root,
    hinge,
    dispose() {
      geometry.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
