import { gsap } from 'gsap';
import { Euler, Quaternion, type Object3D } from 'three';
import type { MascotInput } from './interactions';

interface AnimationRig {
  root: Object3D;
  body: Object3D;
  head: Object3D;
  ears: readonly [Object3D, Object3D];
  feet: readonly [Object3D, Object3D];
  eyes: readonly [Object3D, Object3D];
}

export const DEFAULT_MOTION_WEIGHTS = {
  float: 1,
  breathing: 1,
  sway: 1,
  gaze: 1,
  ears: 1,
  feet: 1,
  blink: 1,
  hover: 1,
  reaction: 1,
  drag: 1,
  scroll: 1,
  entrance: 1,
} as const;

export type MotionWeights = Record<keyof typeof DEFAULT_MOTION_WEIGHTS, number>;
export interface AnimationOptions {
  weights?: Partial<MotionWeights>;
  reducedMotion?: boolean;
  /** Facing angle in radians. The model's front is +Z. */
  idleYaw?: number;
  /** Override the finish's resting pose, from a front portrait (0) to a banking pose (1). */
  restTilt?: number;
}

function joint(node: Object3D) {
  return {
    node,
    position: node.position.clone(),
    scale: node.scale.clone(),
    rotation: node.quaternion.clone(),
  };
}

const TAU = Math.PI * 2;

export function createAnimationController(rig: AnimationRig, options: AnimationOptions = {}) {
  const root = joint(rig.root);
  const body = joint(rig.body);
  const head = joint(rig.head);
  const ears = rig.ears.map(joint);
  const feet = rig.feet.map(joint);
  const eyes = rig.eyes.map(joint);
  const restPose = [root, body, head, ...ears, ...feet, ...eyes];
  const weights: MotionWeights = { ...DEFAULT_MOTION_WEIGHTS };
  function setWeights(overrides: Partial<MotionWeights> = {}) {
    for (const key of Object.keys(weights) as (keyof MotionWeights)[]) {
      const value = overrides[key] ?? options.weights?.[key] ?? DEFAULT_MOTION_WEIGHTS[key];
      weights[key] = Number.isFinite(value) ? Math.max(0, value) : DEFAULT_MOTION_WEIGHTS[key];
    }
  }
  setWeights();
  const idleYaw = options.idleYaw ?? -0.13;
  const euler = new Euler(0, 0, 0, 'YXZ');
  const target = new Quaternion();
  const entrance = { remaining: 0 };
  const reaction = { lift: 0, squash: 0, roll: 0, ear: 0, kick: 0 };
  let entry: gsap.core.Timeline | undefined;
  let response: gsap.core.Timeline | undefined;
  let reduced = options.reducedMotion ?? false;
  let time = 0;
  let disposed = false;
  let reactionSign = -1;
  let nextBlink = 2.55;
  let blinkCount = 0;
  const blinkIntervals = [4.3, 3.15, 5.2, 0.35, 4.7];

  function orient(
    part: ReturnType<typeof joint>,
    pitch: number,
    yaw: number,
    roll: number,
    alpha: number,
  ) {
    target.setFromEuler(euler.set(pitch, yaw, roll, 'YXZ')).premultiply(part.rotation);
    part.node.quaternion.slerp(target, alpha);
  }

  function enter() {
    entry?.kill();
    entrance.remaining = 0;
    if (disposed || reduced || !weights.entrance) return;
    entrance.remaining = 1;
    entry = gsap
      .timeline({ paused: true })
      .to(entrance, { remaining: 0, duration: 1.2, ease: 'power3.out' });
  }

  function react() {
    if (disposed || reduced || !weights.reaction) return;
    response?.kill();
    reactionSign *= -1;
    // A soft compression leads the hop. The ears and feet catch up after the crown.
    response = gsap
      .timeline({ paused: true })
      .to(reaction, { squash: 1, ear: -0.42, duration: 0.095, ease: 'power2.out' }, 0)
      .to(
        reaction,
        { squash: -0.45, lift: 1, roll: reactionSign, duration: 0.23, ease: 'power2.out' },
        0.095,
      )
      .to(reaction, { ear: 1, kick: 1, duration: 0.22, ease: 'sine.out' }, 0.13)
      .to(reaction, { lift: 0, squash: 0.31, duration: 0.25, ease: 'sine.in' }, 0.325)
      .to(
        reaction,
        { squash: 0, roll: 0, ear: 0, kick: 0, duration: 0.42, ease: 'sine.out' },
        0.575,
      );
  }

  function resetTimelines() {
    entry?.kill();
    response?.kill();
    entry = response = undefined;
    entrance.remaining = 0;
    Object.assign(reaction, { lift: 0, squash: 0, roll: 0, ear: 0, kick: 0 });
  }

  function setReducedMotion(value: boolean) {
    if (reduced === value) return;
    reduced = value;
    resetTimelines();
  }

  function update(dtSeconds: number, input: MascotInput, entrancePose = 0) {
    if (disposed) return;
    const dt = Number.isFinite(dtSeconds) ? Math.min(Math.max(dtSeconds, 0), 0.1) : 0;
    const motion = reduced ? 0 : 1;
    time += dt * motion;
    // These paused timelines advance on the renderer's clock, including visibility pauses.
    if (entry && entry.progress() < 1) entry.time(entry.time() + dt);
    if (response && response.progress() < 1) response.time(response.time() + dt);
    const alpha = reduced ? 1 : -Math.expm1(-13 * dt);
    const float = Math.sin((time * TAU) / 3.7) * motion * weights.float;
    const sway = Math.sin((time * TAU) / 8.2) * motion * weights.sway;
    const breath = Math.sin((time * TAU) / 4.9) * motion * weights.breathing;
    const gazeX = input.gazeX * motion * weights.gaze;
    const gazeY = input.gazeY * motion * weights.gaze;
    const hover = input.hover * motion * weights.hover;
    const scroll = input.scroll * motion * weights.scroll;
    const arrival = entrance.remaining * weights.entrance;
    const tap = weights.reaction * motion;
    const squash = reaction.squash * tap;

    // Separate the user's unrestricted yaw from the small rotations above it.
    // Tilt the entire silhouette. The ears and feet retain their own local
    // offsets while the character banks from the frontal to the lilac pose.
    const tilt = Math.min(1, Math.max(0, entrancePose));
    orient(
      root,
      0,
      idleYaw + input.dragYaw * weights.drag + scroll * 0.33 - arrival * 0.56 - tilt * 0.62,
      -tilt * 0.17,
      alpha,
    );
    root.node.position.set(
      root.position.x + 0.024 * sway + 0.105 * gazeX,
      root.position.y +
        tilt * 0.09 +
        0.078 * float +
        0.045 * hover +
        0.055 * gazeY +
        0.24 * reaction.lift * tap -
        0.29 * arrival,
      root.position.z + 0.045 * hover,
    );
    root.node.scale.copy(root.scale).multiplyScalar(1 - 0.045 * arrival);
    orient(
      body,
      float * 0.018 - scroll * 0.08,
      sway * 0.061 + gazeX * 0.12,
      sway * 0.038 - gazeX * 0.025 + reaction.roll * tap * 0.087 + arrival * 0.08,
      alpha,
    );
    body.node.scale.set(
      body.scale.x * (1 - breath * 0.004 + squash * 0.052),
      body.scale.y * (1 + breath * 0.009 - squash * 0.092),
      body.scale.z * (1 + squash * 0.034),
    );
    orient(
      head,
      -gazeY * 0.19 - hover * 0.064 - squash * 0.034,
      gazeX * 0.28,
      -gazeX * hover * 0.055 + sway * 0.01,
      alpha,
    );

    if (time - nextBlink > 0.21) {
      nextBlink += blinkIntervals[blinkCount++ % blinkIntervals.length];
    }
    const blinkPhase = (time - nextBlink) / 0.21;
    const eyelid = blinkPhase > 0 && blinkPhase < 1 ? Math.sin(blinkPhase * Math.PI) ** 2 : 0;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const ear = ears[i],
        foot = feet[i],
        eye = eyes[i];
      const earWeight = weights.ears * motion;
      const footWeight = weights.feet * motion;
      const earWave = Math.sin(time * 1.65 - i * 0.48);
      const step = Math.sin(time * 1.68 - i * 0.72);
      orient(
        ear,
        -tilt * (0.32 + i * 0.04) +
          (earWave * 0.049 - gazeY * 0.06 + reaction.ear * tap * 0.215) * earWeight,
        (sway * 0.052 + gazeX * 0.054) * earWeight,
        -tilt * 0.36 +
          side * (earWave * 0.015 - hover * 0.058 + reaction.ear * tap * 0.064) * earWeight,
        alpha,
      );
      orient(
        foot,
        tilt * 0.29 + (step * 0.078 + reaction.kick * tap * (i === 0 ? 0.39 : 0.22)) * footWeight,
        0,
        side * (float * 0.028 + hover * 0.024) * footWeight,
        alpha,
      );
      foot.node.position.y =
        foot.position.y - tilt * 0.072 + (step * 0.015 + reaction.kick * tap * 0.031) * footWeight;
      eye.node.scale.y = eye.scale.y * Math.max(0.055, 1 - 0.945 * eyelid * weights.blink * motion);
      eye.node.position.x = eye.position.x + gazeX * 0.012;
      eye.node.position.y = eye.position.y + gazeY * 0.009;
    }
  }

  function dispose() {
    disposed = true;
    resetTimelines();
    for (const part of restPose) {
      part.node.quaternion.copy(part.rotation);
      part.node.position.copy(part.position);
      part.node.scale.copy(part.scale);
    }
  }

  return { enter, react, update, setReducedMotion, setWeights, dispose };
}
