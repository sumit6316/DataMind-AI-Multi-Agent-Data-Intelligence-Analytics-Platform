import { BufferGeometry, Float32BufferAttribute, Group, type Material, Mesh, Vector3 } from 'three';

type Pair<T> = [T, T];
type Point = readonly [radius: number, height: number];
type Curve = readonly [Point, Point, Point, Point];
type RingPoint = (
  radius: number,
  height: number,
  angle: number,
) => readonly [number, number, number];

export interface BunnyRig {
  root: Group;
  body: Group;
  head: Group;
  ears: Pair<Group>;
  feet: Pair<Group>;
  eyes: Pair<Group>;
  disposeGeometry: () => void;
}

export interface BunnyGeometryOptions {
  /** Compact keeps the same contours with fewer samples for small canvases. */
  detail?: 'standard' | 'compact';
  /** Shape controls are normalized from 0 to 1. The reference shape is 0.5. */
  earLength?: number;
  earWidth?: number;
  earSpread?: number;
  eyeSpacing?: number;
  footSpacing?: number;
}

const TAU = Math.PI * 2;
const BODY_PIVOT = 0.35;
const HEAD_PIVOT = 0.7;

function proportion(value: number | undefined, range: number) {
  const t =
    typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
  return 1 + (2 * t - 1) * range;
}

// Cubic meridians keep the broad, almost flat base tangent to the rolled lip,
// then turn the nearly vertical sides into one uninterrupted domed crown.
const bellProfile: Curve[] = [
  [
    [0, 0.355],
    [0.28, 0.355],
    [0.57, 0.355],
    [0.743, 0.38],
  ],
  [
    [0.743, 0.38],
    [0.91, 0.404],
    [0.979, 0.46],
    [0.98, 0.58],
  ],
  [
    [0.98, 0.58],
    [0.981, 0.69],
    [0.974, 0.79],
    [0.966, 0.9],
  ],
  [
    [0.966, 0.9],
    [0.946, 1.17],
    [0.848, 1.42],
    [0.701, 1.575],
  ],
  [
    [0.701, 1.575],
    [0.515, 1.771],
    [0.266, 1.884],
    [0, 1.884],
  ],
];

function curvePoint([a, b, c, d]: Curve, t: number): Point {
  const u = 1 - t;
  const w0 = u * u * u,
    w1 = 3 * u * u * t,
    w2 = 3 * u * t * t,
    w3 = t * t * t;
  return [
    w0 * a[0] + w1 * b[0] + w2 * c[0] + w3 * d[0],
    w0 * a[1] + w1 * b[1] + w2 * c[1] + w3 * d[1],
  ];
}

// Each pole is a single vertex and each ring wraps onto its first vertex.
// Welded normals avoid a seam in the relatively sharp studio reflections.
function sculpt(
  curves: Curve[],
  segments: number,
  samples: number,
  detailScale: number,
  point: RingPoint,
): BufferGeometry {
  const around = Math.max(16, Math.round((segments * detailScale) / 4) * 4);
  const steps = Math.max(4, Math.round(samples * detailScale));
  const positions: number[] = [],
    indices: number[] = [];
  const bands = curves.length * steps;
  let previousStart = 0;
  for (let band = 0; band <= bands; band++) {
    const segment = Math.min(curves.length - 1, Math.floor(band / steps));
    const [radius, height] = curvePoint(curves[segment], band / steps - segment);
    const start = positions.length / 3;
    const count = band === 0 || band === bands ? 1 : around;
    for (let j = 0; j < count; j++) positions.push(...point(radius, height, (TAU * j) / around));
    if (band > 0) {
      for (let j = 0; j < around; j++) {
        const k = (j + 1) % around;
        if (band === 1) indices.push(previousStart, start + k, start + j);
        else if (band === bands) indices.push(previousStart + j, previousStart + k, start);
        else
          indices.push(
            previousStart + j,
            previousStart + k,
            start + j,
            previousStart + k,
            start + k,
            start + j,
          );
      }
    }
    previousStart = start;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

const sectionPower = 0.96;
const depthRatio = 0.82;
const crownShift = (y: number) => -0.055 * ((y - 0.355) / (1.884 - 0.355)) ** 2;
const signedPower = (n: number) => Math.sign(n) * Math.abs(n) ** sectionPower;

function makeBell(detailScale: number) {
  return sculpt(bellProfile, 96, 10, detailScale, (r, y, theta) => [
    r * signedPower(Math.sin(theta)),
    y - HEAD_PIVOT,
    crownShift(y) + depthRatio * r * signedPower(Math.cos(theta)),
  ]);
}

// Evaluate the exact same cross-section to seat both eyes on the sloped face.
function faceDepth(x: number, y: number) {
  const curve = bellProfile.find((segment) => segment[3][1] >= y)!;
  let low = 0,
    high = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (curvePoint(curve, mid)[1] < y) low = mid;
    else high = mid;
  }
  const [r] = curvePoint(curve, (low + high) / 2);
  const sin = (Math.abs(x) / r) ** (1 / sectionPower);
  return crownShift(y) + r * depthRatio * (1 - sin * sin) ** (sectionPower / 2);
}

const earProfile: Curve[] = [
  [
    [0, 0],
    [0.034, 0],
    [0.05, 0.037],
    [0.059, 0.12],
  ],
  [
    [0.059, 0.12],
    [0.08, 0.31],
    [0.187, 0.555],
    [0.189, 0.72],
  ],
  [
    [0.189, 0.72],
    [0.191, 0.84],
    [0.165, 0.943],
    [0.105, 0.979],
  ],
  [
    [0.105, 0.979],
    [0.081, 0.994],
    [0.039, 1],
    [0, 1],
  ],
];

function makeEar(side: number, detailScale: number, options: BunnyGeometryOptions) {
  const lengthScale = proportion(options.earLength, 0.18);
  const widthScale = proportion(options.earWidth, 0.22);
  const spread = proportion(options.earSpread, 0.48);
  const length = (side < 0 ? 0.994 : 0.98) * lengthScale;
  // Cross sections are normal to the backward-sweeping spine. A very shallow
  // groove on the forward face catches the light using the same coat material.
  const tangent = new Vector3(),
    width = new Vector3(),
    depth = new Vector3();
  return sculpt(earProfile, 48, 10, detailScale, (r, t, theta) => {
    const lateral = side * spread * (0.18 * t + 0.089 * t * t);
    const backward = lengthScale * (-0.4 * t - 0.135 * t * t);
    tangent
      .set(side * spread * (0.18 + 0.178 * t), length, lengthScale * (-0.4 - 0.27 * t))
      .normalize();
    width.set(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
    depth.crossVectors(width, tangent);
    const cosine = Math.cos(theta);
    const groove = 0.13 * Math.max(0, cosine) ** 12 * Math.sin(Math.PI * t);
    const u = widthScale * r * Math.sin(theta),
      v = widthScale * r * (0.76 * cosine - groove);
    return [
      lateral + u * width.x + v * depth.x,
      length * t + u * width.y + v * depth.y,
      backward + u * width.z + v * depth.z,
    ];
  });
}

const footProfile: Curve[] = [
  [
    [0, 0],
    [0.042, 0],
    [0.076, 0.046],
    [0.098, 0.106],
  ],
  [
    [0.098, 0.106],
    [0.119, 0.165],
    [0.145, 0.218],
    [0.146, 0.257],
  ],
  [
    [0.146, 0.257],
    [0.147, 0.28],
    [0.138, 0.291],
    [0.112, 0.295],
  ],
  [
    [0.112, 0.295],
    [0.08, 0.3],
    [0.041, 0.3],
    [0, 0.3],
  ],
];

function makeFoot(detailScale: number) {
  return sculpt(footProfile, 48, 7, detailScale, (r, y, theta) => [
    r * Math.sin(theta),
    y - 0.285,
    r * 1.28 * Math.cos(theta) + 0.047 * (1 - y / 0.3),
  ]);
}

const eyeProfile: Curve[] = [
  [
    [0, -0.165],
    [0.063, -0.165],
    [0.099, -0.123],
    [0.103, -0.047],
  ],
  [
    [0.103, -0.047],
    [0.106, 0.006],
    [0.102, 0.067],
    [0.088, 0.105],
  ],
  [
    [0.088, 0.105],
    [0.072, 0.15],
    [0.045, 0.165],
    [0, 0.165],
  ],
];

function makeEye(detailScale: number) {
  return sculpt(eyeProfile, 40, 7, detailScale, (r, y, theta) => [
    r * Math.sin(theta),
    y,
    r * 0.53 * Math.cos(theta),
  ]);
}

function pivot(parent: Group, name: string, x: number, y: number, z: number) {
  const group = new Group();
  group.name = name;
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

export function createBunny(
  materials: { coat: Material; eye: Material },
  options: BunnyGeometryOptions = {},
): BunnyRig {
  const detailScale = options.detail === 'compact' ? 0.67 : 1;
  const root = new Group();
  root.name = 'Bunny';
  const body = pivot(root, 'Body pivot', 0, BODY_PIVOT, 0);
  const head = pivot(body, 'Head pivot', 0, HEAD_PIVOT - BODY_PIVOT, 0);
  const geometries = new Set<BufferGeometry>();
  function attach(parent: Group, name: string, geometry: BufferGeometry, material: Material) {
    geometries.add(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  }
  attach(head, 'Bell', makeBell(detailScale), materials.coat);
  const footGeometry = makeFoot(detailScale),
    eyeGeometry = makeEye(detailScale);
  function limbPair(part: string, build: (side: number, label: string) => Group): Pair<Group> {
    return [build(-1, 'Left ' + part), build(1, 'Right ' + part)];
  }
  const ears = limbPair('ear', (side, name) => {
    const hinge = pivot(head, name + ' pivot', side * 0.17, 1.575 - HEAD_PIVOT, 0.405);
    attach(hinge, name, makeEar(side, detailScale, options), materials.coat);
    return hinge;
  });
  const feet = limbPair('foot', (side, name) => {
    const x = side * 0.249 * proportion(options.footSpacing, 0.3);
    const hinge = pivot(body, name + ' pivot', x, 0.285 - BODY_PIVOT, 0.035);
    attach(hinge, name, footGeometry, materials.coat);
    return hinge;
  });
  const eyes = limbPair('eye', (side, name) => {
    const x = side * 0.185 * proportion(options.eyeSpacing, 0.26),
      y = 0.965,
      step = 0.001;
    const normal = new Vector3(
      faceDepth(x - step, y) - faceDepth(x + step, y),
      faceDepth(x, y - step) - faceDepth(x, y + step),
      2 * step,
    ).normalize();
    const hinge = pivot(head, name + ' pivot', x, y - HEAD_PIVOT, faceDepth(x, y) + 0.002);
    const mesh = attach(hinge, name, eyeGeometry, materials.eye);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), normal);
    return hinge;
  });
  return {
    root,
    body,
    head,
    ears,
    feet,
    eyes,
    disposeGeometry() {
      for (const geometry of geometries) geometry.dispose();
      geometries.clear();
    },
  };
}
