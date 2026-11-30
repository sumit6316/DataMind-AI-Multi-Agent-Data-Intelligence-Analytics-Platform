import {
  ACESFilmicToneMapping,
  Group,
  MathUtils,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  Mesh,
  PlaneGeometry,
  Color,
  type Object3D,
} from 'three';
import { createBunny, type BunnyGeometryOptions } from './geometry';
import { createStudio, type MascotStudioOptions } from './lighting';
import { createMascotMaterials, type MascotFinish, type MascotMaterialOptions } from './materials';
import { createAnimationController, type AnimationOptions, type MotionWeights } from './animation';
import { createInteractionController, type InteractionOptions } from './interactions';
import { createRenderBudget, type RenderBudget } from './performance';
import { createDoor } from './door';
import { contactShadowMaterial } from './shaders';

export interface BunnySceneOptions {
  finish?: MascotFinish;
  geometry?: BunnyGeometryOptions;
  materials?: MascotMaterialOptions;
  lighting?: MascotStudioOptions;
  motion?: AnimationOptions;
  interaction?: InteractionOptions;
  performance?: RenderBudget;
  camera?: { fieldOfView?: number; framing?: number };
  exposure?: number;
  /** Omit for a standalone mascot. A boolean mounts the interactive entrance set. */
  opened?: boolean;
  trackingElement?: HTMLElement;
  reducedMotion?: boolean;
  onDoorOpen?: () => void;
  onContextLost?: () => void;
  /** Fires after the first visible frame, including after a context restoration. */
  onReady?: () => void;
  onRenderError?: (error: unknown) => void;
}

export function createBunnyScene(host: HTMLElement, options: BunnySceneOptions = {}) {
  const events = new AbortController();
  const cleanups: Array<() => void> = [];
  function dispose() {
    if (events.signal.aborted) return;
    events.abort();
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch (error) {
        console.error('Mascot cleanup failed', error);
      }
    }
    cleanups.length = 0;
  }
  try {
    return mountBunnyScene(
      host,
      options,
      events.signal,
      (cleanup) => cleanups.push(cleanup),
      dispose,
    );
  } catch (error) {
    dispose();
    throw error;
  }
}

function mountBunnyScene(
  host: HTMLElement,
  options: BunnySceneOptions,
  signal: AbortSignal,
  releaseOnDispose: (cleanup: () => void) => void,
  dispose: () => void,
) {
  if (typeof ResizeObserver === 'undefined')
    throw new Error('The 3D preview requires ResizeObserver.');
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  const canvas = renderer.domElement;
  releaseOnDispose(() => {
    canvas.remove();
    try {
      renderer.dispose();
    } finally {
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
    }
  });
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:100%;';
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = options.exposure ?? 1.12;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  host.appendChild(canvas);
  const scene = new Scene();
  releaseOnDispose(() => scene.clear());
  const camera = new PerspectiveCamera(options.camera?.fieldOfView ?? 29, 1, 0.1, 45);
  const budget = createRenderBudget(options.performance);
  let finish = options.finish ?? 'lilac';
  let finishPending = true;
  let studio: ReturnType<typeof createStudio> | null = null;
  releaseOnDispose(() => studio?.dispose());
  function prepareStudio() {
    studio = createStudio(renderer, scene, options.lighting);
    finishPending = true;
  }
  const materials = createMascotMaterials(options.finish, options.materials);
  releaseOnDispose(() => materials.dispose());
  const rig = createBunny(materials, options.geometry);
  releaseOnDispose(() => rig.disposeGeometry());
  const mount = new Group();
  mount.add(rig.root);
  scene.add(mount);
  const door = options.opened === undefined ? null : createDoor();
  if (door) releaseOnDispose(() => door.dispose());
  const doorShadow = door
    ? new Mesh(new PlaneGeometry(4.4, 3.6), contactShadowMaterial(0.78, new Color('#4e385f')))
    : null;
  if (door && doorShadow) {
    releaseOnDispose(() => {
      doorShadow.geometry.dispose();
      doorShadow.material.dispose();
    });
    scene.add(door.root, doorShadow);
    doorShadow.rotation.x = -Math.PI / 2;
    doorShadow.scale.set(1.62, 1.65, 1);
    doorShadow.position.set(-0.73, -0.004, -0.34);
    doorShadow.renderOrder = -2;
  }
  let opened = options.opened ?? true;
  let progress = opened ? 1 : 0;
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let motionOverride = options.reducedMotion;
  let reduced = motionOverride ?? motionQuery.matches;
  budget.setReducedMotion(reduced);
  let visible = typeof IntersectionObserver === 'undefined',
    lost = false,
    awaitingFrame = true;
  let previous = 0,
    raf = 0,
    resizePending = true,
    renderedYaw = NaN;
  const animation = createAnimationController(rig, { ...options.motion, reducedMotion: reduced });
  releaseOnDispose(() => animation.dispose());
  let interactions: ReturnType<typeof createInteractionController>;
  interactions = createInteractionController(host, {
    ...options.interaction,
    trackingElement: options.trackingElement ?? host,
    reducedMotion: reduced,
    onActivity() {
      options.interaction?.onActivity?.();
      if (!reduced || interactions?.sample(0).dragYaw !== renderedYaw) wake();
    },
    onReact() {
      animation.react();
      options.interaction?.onReact?.();
      if (!reduced) wake();
    },
  });
  releaseOnDispose(() => interactions.dispose());

  // Door movement, figure movement and camera reframe share one reversible clock.
  function applyComposition() {
    const t = MathUtils.smoothstep(progress, 0.15, 1);
    const hinge = MathUtils.smootherstep(progress, 0, 0.65);
    if (door && doorShadow) {
      door.hinge.rotation.y = -0.06 - hinge * 1.86;
      const retreat = MathUtils.smootherstep(progress, 0.44, 1);
      door.root.position.x = -0.74 - retreat * 3.8;
      door.root.position.z = -0.54 - retreat * 2.8;
      door.root.visible = doorShadow.visible = progress < 0.99;
      doorShadow.position.x = door.root.position.x;
      doorShadow.position.z = door.root.position.z + 0.2;
    }
    mount.position.set((1 - t) * 0.84, 0.12 + Math.sin(t * Math.PI) * 0.15, (1 - t) * 0.5);
    mount.rotation.y = (1 - t) * -0.27;
    mount.scale.setScalar(MathUtils.lerp(0.9, 1.03, t));
    studio?.shadow.position.set(mount.position.x, 0.002, mount.position.z);
    const centerY = MathUtils.lerp(1.54, 1.4, t);
    const frameHeight =
      Math.max(MathUtils.lerp(3.95, 3.38, t), MathUtils.lerp(4.03, 2.95, t) / camera.aspect) *
      (options.camera?.framing ?? 1);
    const distance = frameHeight / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)));
    camera.position.set(0.13, centerY + distance * 0.124, distance * 0.992);
    camera.lookAt(0, centerY, 0);
  }
  function resize(width: number, height: number) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const ratio = budget.resize(width, height);
    renderer.setDrawingBufferSize(width, height, ratio);
    applyComposition();
    resizePending = false;
  }

  function frame(now: number) {
    raf = 0;
    if (signal.aborted || lost || !visible || document.hidden) return;
    try {
      if (resizePending) {
        const width = host.clientWidth,
          height = host.clientHeight;
        if (!width || !height) {
          previous = 0;
          return;
        }
        // PMREM contents are GPU-only. Recapture once after restoration, when the stage is visible.
        if (!studio) prepareStudio();
        resize(width, height);
      }
      if (finishPending && studio) {
        studio.setPolished(finish === 'opal');
        finishPending = false;
      }
      const elapsed = previous ? (now - previous) / 1000 : 1 / 60;
      const dt = Math.min(0.065, elapsed);
      previous = reduced ? 0 : now;
      const target = opened ? 1 : 0;
      if (progress !== target) {
        progress = reduced
          ? target
          : MathUtils.clamp(progress + (Math.sign(target - progress) * dt) / 1.2, 0, 1);
        applyComposition();
      }
      const input = interactions.sample(dt);
      const restTilt =
        options.motion?.restTilt ?? (finish === 'lilac' ? 1 : finish === 'ink' ? 0.48 : 0);
      animation.update(dt, input, Math.max(door ? 1 - progress : 0, restTilt));
      renderedYaw = input.dragYaw;
      if (budget.sample(elapsed)) renderer.setPixelRatio(budget.ratio);
      renderer.render(scene, camera);
      if (awaitingFrame && !renderer.getContext().isContextLost()) {
        awaitingFrame = false;
        options.onReady?.();
      }
      if (!reduced) wake();
    } catch (error) {
      // During a context loss, the DOM event below schedules recovery.
      if (renderer.getContext().isContextLost()) return;
      dispose();
      if (options.onRenderError) options.onRenderError(error);
      else console.error('Unable to render the mascot', error);
    }
  }
  function wake() {
    if (!signal.aborted && !lost && visible && !document.hidden && !raf)
      raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = previous = 0;
    budget.reset();
  }
  releaseOnDispose(stop);
  if (typeof IntersectionObserver !== 'undefined') {
    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) wake();
      else stop();
    });
    releaseOnDispose(() => watcher.disconnect());
    watcher.observe(host);
  }
  const sizeWatcher = new ResizeObserver(() => {
    resizePending = true;
    wake();
  });
  releaseOnDispose(() => sizeWatcher.disconnect());
  sizeWatcher.observe(host);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop();
      else wake();
    },
    { signal },
  );
  function updateMotion() {
    const value = motionOverride ?? motionQuery.matches;
    if (signal.aborted || reduced === value) return;
    reduced = value;
    previous = 0;
    budget.setReducedMotion(value);
    animation.setReducedMotion(value);
    interactions.setReducedMotion(value);
    resizePending = true;
    wake();
  }
  motionQuery.addEventListener('change', updateMotion, { signal });
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      lost = true;
      stop();
      pressed = null;
      studio?.dispose();
      studio = null;
      options.onContextLost?.();
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
      awaitingFrame = resizePending = true;
      wake();
    },
    { signal },
  );
  const ray = new Raycaster(),
    pointer = new Vector2();
  let pressed: { x: number; y: number; id: number } | null = null;
  function down(e: PointerEvent) {
    if (e.isPrimary && e.button === 0) pressed = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }
  function cancel() {
    pressed = null;
  }
  function up(e: PointerEvent) {
    const start = pressed;
    pressed = null;
    if (
      lost ||
      !door ||
      opened ||
      !start ||
      e.pointerId !== start.id ||
      Math.hypot(e.clientX - start.x, e.clientY - start.y) > 7
    )
      return;
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return;
    pointer.set(
      (2 * (e.clientX - box.left)) / box.width - 1,
      1 - (2 * (e.clientY - box.top)) / box.height,
    );
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects([door.root, rig.root], true)[0];
    for (let object: Object3D | null = hit?.object ?? null; object; object = object.parent) {
      if (object === door.root) {
        options.onDoorOpen?.();
        break;
      }
    }
  }
  host.addEventListener('pointerdown', down, { signal });
  host.addEventListener('pointerup', up, { signal });
  host.addEventListener('pointercancel', cancel, { signal });
  if (opened) animation.enter();
  wake();
  return {
    setOpened(value: boolean) {
      if (signal.aborted || opened === value) return;
      opened = value;
      if (value) animation.enter();
      wake();
    },
    setFinish(value: MascotFinish) {
      if (signal.aborted || finish === value) return;
      finish = value;
      materials.setFinish(value);
      finishPending = true;
      wake();
    },
    setReducedMotion(value: boolean | undefined) {
      motionOverride = value;
      updateMotion();
    },
    setMotionWeights(overrides?: Partial<MotionWeights>) {
      if (signal.aborted) return;
      animation.setWeights(overrides);
      wake();
    },
    react() {
      if (!signal.aborted && !reduced) {
        animation.react();
        wake();
      }
    },
    dispose,
  };
}
