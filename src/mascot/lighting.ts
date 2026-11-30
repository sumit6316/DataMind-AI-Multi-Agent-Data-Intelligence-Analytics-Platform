import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  type ColorRepresentation,
  type WebGLRenderer,
} from 'three';
import { contactShadowMaterial } from './shaders';

export interface MascotStudioOptions {
  /** Multiplier for all studio illumination, including reflections. */
  intensity?: number;
  key?: number;
  fill?: number;
  rim?: number;
  environment?: number;
  /** Rotation around world Y in radians. */
  rotation?: number;
  shadowOpacity?: number;
  shadowScale?: number;
  shadowColor?: ColorRepresentation;
  environmentSize?: 64 | 128 | 256;
}

// The calibration scene is photographed from the origin. Its rectangular lights
// supply clean specular shapes for the eyes and smooth grazing highlights for the ears.
function captureSoftboxes(renderer: WebGLRenderer, size: number, polished = false) {
  const capture = new Scene();
  capture.background = new Color(polished ? '#c0bdd2' : '#24212d');
  const geometry = new PlaneGeometry(1, 1);
  const cards: MeshBasicMaterial[] = [];
  function card(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    color: ColorRepresentation,
    radiance: number,
  ) {
    const material = new MeshBasicMaterial({
      color: new Color(color).multiplyScalar(radiance),
      toneMapped: false,
    });
    cards.push(material);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    mesh.scale.set(w, h, 1);
    capture.add(mesh);
  }
  card(3.9, 2.9, 2.1, 3.3, 5.2, '#f5efff', 4.0); // Tall main softbox, camera right
  card(2.2, 1.1, -3.8, 1.35, 5.0, '#cabaff', 5.6); // Rear strip
  card(-1.8, 4.3, -0.7, 4.0, 1.4, '#e7e4ff', 2.2); // Overhead edge
  card(-3.7, 1.7, 2.8, 1.3, 3.0, '#eee7f5', 0.9); // Narrow eye catchlight
  card(0.7, -3.8, 2.0, 4.6, 2.5, '#e2c7cf', 0.48); // Dim floor bounce
  card(-3.1, 2.4, -2.4, 0.42, 3.6, '#81e4f5', 2.0); // Cool edge in polished surfaces
  card(-3.6, -0.8, 1.2, 0.36, 3.1, '#f3c899', 1.4); // Warm bounce at grazing angles
  if (polished) {
    // Negative fill shapes a polished surface as much as the light panels.
    // A low studio flag makes the curved base readable in the pale room.
    card(1.6, -1.5, 3.6, 4.4, 1.85, '#08070e', 1);
    card(-2.3, -1.9, 2.5, 2.5, 1.3, '#10111c', 1);
    card(-2.0, 2.6, 2.7, 0.96, 3.7, '#272e43', 1);
    card(-2.8, -0.2, 2.5, 0.48, 3.4, '#83dcf1', 2.2);
    card(2.9, -1.3, 1.7, 0.48, 2.5, '#f7b485', 2.0);
  }
  const pmrem = new PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(capture, 0.018, 0.1, 25, { size });
  } finally {
    geometry.dispose();
    cards.forEach((material) => material.dispose());
    pmrem.dispose();
  }
}

export function createStudio(
  renderer: WebGLRenderer,
  scene: Scene,
  options: MascotStudioOptions = {},
) {
  const intensity = options.intensity ?? 1;
  const environment = captureSoftboxes(renderer, options.environmentSize ?? 128);
  let polishedEnvironment: typeof environment | undefined;
  const previous = {
    map: scene.environment,
    intensity: scene.environmentIntensity,
    rotation: scene.environmentRotation.clone(),
  };
  scene.environment = environment.texture;
  scene.environmentIntensity = (options.environment ?? 0.75) * intensity;
  scene.environmentRotation.set(0, options.rotation ?? 0, 0);

  const lights = new Group();
  lights.name = 'Mascot studio lights';
  lights.rotation.y = options.rotation ?? 0;
  const key = new DirectionalLight('#f4ebff', (options.key ?? 2.0) * intensity);
  key.position.set(4.5, 3.3, 2.6);
  const rim = new DirectionalLight('#ddcaff', (options.rim ?? 1.85) * intensity);
  rim.position.set(2.2, 1.9, -3.9);
  const fill = new HemisphereLight('#e3dcef', '#857185', (options.fill ?? 0.32) * intensity);
  lights.add(key, rim, fill);
  scene.add(lights);

  const shadow = new Mesh(
    new PlaneGeometry(4.4, 3.6),
    contactShadowMaterial(
      options.shadowOpacity ?? 0.47,
      new Color(options.shadowColor ?? '#47374f'),
    ),
  );
  shadow.name = 'Soft contact shadow';
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.setScalar(options.shadowScale ?? 1);
  shadow.renderOrder = -1;
  scene.add(shadow);
  return {
    shadow,
    setPolished(enabled: boolean) {
      if (enabled)
        polishedEnvironment ??= captureSoftboxes(renderer, options.environmentSize ?? 128, true);
      scene.environment = (enabled ? polishedEnvironment! : environment).texture;
    },
    dispose() {
      lights.removeFromParent();
      shadow.removeFromParent();
      shadow.geometry.dispose();
      shadow.material.dispose();
      if (
        scene.environment === environment.texture ||
        scene.environment === polishedEnvironment?.texture
      ) {
        scene.environment = previous.map;
        scene.environmentIntensity = previous.intensity;
        scene.environmentRotation.copy(previous.rotation);
      }
      environment.dispose();
      polishedEnvironment?.dispose();
    },
  };
}
