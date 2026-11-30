import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react';
import type { BunnySceneOptions, createBunnyScene } from './scene';
import type { MotionWeights } from './animation';
import type { MascotFinish } from './materials';
import './bunny.css';

export interface BunnyMascotHandle {
  react(): void;
}

export interface BunnyMascotProps {
  ref?: Ref<BunnyMascotHandle>;
  motionWeights?: Partial<MotionWeights>;
  finish?: MascotFinish;
  opened?: boolean;
  reducedMotion?: boolean;
  onDoorOpen?: () => void;
  trackingRoot?: RefObject<HTMLElement | null>;
  /** Creation-time settings. Memoize when configuring from a parent component. */
  options?: Omit<
    BunnySceneOptions,
    | 'finish'
    | 'opened'
    | 'reducedMotion'
    | 'onDoorOpen'
    | 'onContextLost'
    | 'onReady'
    | 'onRenderError'
    | 'trackingElement'
  >;
  className?: string;
}

export function BunnyMascot(props: BunnyMascotProps) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof createBunnyScene> | null>(null);
  useImperativeHandle(props.ref, () => ({ react: () => controller.current?.react() }), []);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const hasDoor = props.opened !== undefined;
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [attempt, setAttempt] = useState(0);
  const instructions = useId();
  const inputs = props.options?.interaction;
  const keyboard = inputs?.keyboard !== false;
  useEffect(() => {
    let active = true;
    const element = host.current!;
    let scene: ReturnType<typeof createBunnyScene> | undefined;
    setStatus('loading');
    import('./scene')
      .then(({ createBunnyScene }) => {
        if (!active) return;
        const p = latest.current;
        scene = createBunnyScene(element, {
          ...p.options,
          finish: p.finish,
          opened: p.opened,
          reducedMotion: p.reducedMotion,
          trackingElement: p.trackingRoot?.current ?? element,
          onDoorOpen: () => latest.current.onDoorOpen?.(),
          onContextLost: () => {
            if (active) setStatus('unavailable');
          },
          onReady: () => {
            if (active) setStatus('ready');
          },
          onRenderError: () => {
            if (active) setStatus('unavailable');
          },
        });
        controller.current = scene;
        if (p.motionWeights) scene.setMotionWeights(p.motionWeights);
      })
      .catch(() => {
        if (active) setStatus('unavailable');
      });
    return () => {
      active = false;
      scene?.dispose();
      controller.current = null;
    };
  }, [props.options, props.trackingRoot, hasDoor, attempt]);
  useEffect(() => {
    controller.current?.setFinish(props.finish ?? 'lilac');
  }, [props.finish]);
  useEffect(() => {
    if (props.opened !== undefined) controller.current?.setOpened(props.opened);
  }, [props.opened]);
  useEffect(() => {
    controller.current?.setReducedMotion(props.reducedMotion);
  }, [props.reducedMotion]);
  useEffect(() => {
    controller.current?.setMotionWeights(props.motionWeights);
  }, [props.motionWeights]);
  return (
    <div
      className={props.className}
      data-bunny-status={status}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 120 }}
    >
      <div
        ref={host}
        role="group"
        tabIndex={status === 'ready' && keyboard ? 0 : -1}
        aria-label="Interactive 3D bunny"
        aria-describedby={instructions}
        style={{ width: '100%', height: '100%', outlineOffset: -4 }}
      />
      <span id={instructions} className="bunny-visually-hidden">
        {inputs?.followPointer !== false && 'Move the pointer to look around. '}
        {inputs?.dragToRotate !== false && 'Drag to turn. '}
        {keyboard &&
          'Use Left and Right to rotate and Home to face forward. With motion enabled, press Space to hop.'}
      </span>
      {status !== 'ready' && (
        <div className="bunny-status" role="status">
          {status === 'loading' ? (
            'Preparing the studio…'
          ) : (
            <>
              3D preview unavailable.{' '}
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Retry preview
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
