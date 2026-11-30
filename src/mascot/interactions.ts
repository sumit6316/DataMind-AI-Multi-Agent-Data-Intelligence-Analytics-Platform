import './cursor.css';

export interface MascotInput {
  /** Cursor position relative to the stage center. Positive Y looks up. */
  gazeX: number;
  gazeY: number;
  hover: number;
  /** Unwrapped rotation in radians. */
  dragYaw: number;
  /** First viewport of page scroll, normalized to 0–1. */
  scroll: number;
}

export interface InteractionOptions {
  trackingElement?: HTMLElement;
  reducedMotion?: boolean;
  /** The landing-wide decorative bubble and its click ripple. */
  cursorBubble?: boolean;
  /** Horizontal pointer or touch drag; keyboard turning is controlled separately. */
  dragToRotate?: boolean;
  /** Look toward the pointer and lean in on hover. */
  followPointer?: boolean;
  scrollTracking?: boolean;
  /** React to a direct tap or click on the stage. */
  clickReaction?: boolean;
  /** Arrow keys, Home, and Enter/Space on the focused stage. */
  keyboard?: boolean;
  onReact?: () => void;
  onHover?: (hovered: boolean) => void;
  onActivity?: () => void;
}

const controlSelector =
  'a[href], button, input, textarea, select, label, summary, [contenteditable="true"], [role="button"], [role="link"], [role="slider"], [role="menuitem"], :focus-visible';
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function createCursor(landing: HTMLElement, host: HTMLElement) {
  const doc = landing.ownerDocument;
  const win = doc.defaultView!;
  const bubble = doc.createElement('span');
  const ripple = doc.createElement('span');
  bubble.className = 'mascot-cursor-bubble';
  ripple.className = 'mascot-click-ripple';
  bubble.setAttribute('aria-hidden', 'true');
  ripple.setAttribute('aria-hidden', 'true');
  landing.append(bubble, ripple);
  let x = 0,
    y = 0,
    targetX = 0,
    targetY = 0;
  let pointerX = 0,
    pointerY = 0;
  let tracking = false,
    raf = 0,
    lastTime = 0;
  let pulse: Animation | undefined;

  function overControl(element: Element | null) {
    const control = element?.closest(controlSelector);
    // The model is the interaction surface. Its visible keyboard focus wins.
    return !!control && (control !== host || host.matches(':focus-visible'));
  }

  function draw(now: number) {
    raf = 0;
    if (!tracking) return;
    const alpha = -Math.expm1(-19 * Math.min((now - lastTime) / 1000, 0.1));
    lastTime = now;
    x += (targetX - x) * alpha;
    y += (targetY - y) * alpha;
    // Protect the native arrow and control edges while the eased position catches up.
    const nearPointer =
      x > pointerX - 10 && x < pointerX + 25 && y > pointerY - 10 && y < pointerY + 29;
    const touchesControl =
      nearPointer ||
      overControl(doc.elementFromPoint(x, y)) ||
      overControl(doc.elementFromPoint(x - 10, y)) ||
      overControl(doc.elementFromPoint(x + 10, y)) ||
      overControl(doc.elementFromPoint(x, y - 10)) ||
      overControl(doc.elementFromPoint(x, y + 10));
    bubble.style.transform = `translate3d(${x - 10}px,${y - 10}px,0)`;
    bubble.style.opacity = touchesControl ? '0' : '0.88';
    if (Math.abs(targetX - x) + Math.abs(targetY - y) > 0.2) raf = win.requestAnimationFrame(draw);
  }

  function hide() {
    tracking = false;
    win.cancelAnimationFrame(raf);
    raf = 0;
    bubble.style.opacity = '0';
    pulse?.cancel();
  }

  function move(event: PointerEvent) {
    if (
      event.pointerType !== 'mouse' ||
      overControl(event.target instanceof Element ? event.target : null)
    ) {
      hide();
      return;
    }
    pointerX = event.clientX;
    pointerY = event.clientY;
    targetX = pointerX + (pointerX + 39 >= win.innerWidth ? -29 : 29);
    targetY = pointerY + (pointerY + 32 >= win.innerHeight ? -22 : 22);
    if (!tracking) {
      x = targetX;
      y = targetY;
      tracking = true;
      lastTime = win.performance.now();
    }
    if (!raf) raf = win.requestAnimationFrame(draw);
  }

  function click(event: PointerEvent) {
    if (
      event.pointerType !== 'mouse' ||
      overControl(event.target instanceof Element ? event.target : null)
    )
      return;
    pulse?.cancel();
    ripple.style.left = `${event.clientX}px`;
    ripple.style.top = `${event.clientY}px`;
    pulse = ripple.animate(
      [
        { transform: 'translate(-50%,-50%) scale(0.4)', opacity: 0.68 },
        { transform: 'translate(-50%,-50%) scale(1.85)', opacity: 0 },
      ],
      { duration: 360, easing: 'cubic-bezier(.2,.7,.25,1)' },
    );
  }

  function dispose() {
    hide();
    bubble.remove();
    ripple.remove();
  }
  return { move, click, hide, dispose };
}

export function createInteractionController(host: HTMLElement, options: InteractionOptions = {}) {
  const landing = options.trackingElement ?? host;
  const win = host.ownerDocument.defaultView!;
  const doc = host.ownerDocument;
  const {
    cursorBubble = true,
    dragToRotate = true,
    followPointer = true,
    scrollTracking = true,
    clickReaction = true,
    keyboard = true,
  } = options;
  let reduced = options.reducedMotion ?? win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cursor = cursorBubble ? createCursor(landing, host) : undefined;
  const listeners = new AbortController();
  const passive = { passive: true, signal: listeners.signal };
  const previousTouchAction = host.style.touchAction;
  if (dragToRotate) host.style.touchAction = 'pan-y pinch-zoom';
  const target: MascotInput = { gazeX: 0, gazeY: 0, hover: 0, dragYaw: 0, scroll: 0 };
  const state = { ...target };
  let lastSample = win.performance.now();
  let bounds = followPointer ? host.getBoundingClientRect() : undefined;
  let lastPointer: { x: number; y: number } | undefined;
  let press: { id: number; x: number; y: number; yaw: number; dragging: boolean } | undefined;

  function aim(x: number, y: number) {
    if (!bounds) return;
    target.gazeX = clamp(
      (x - bounds.left - bounds.width / 2) / Math.max(bounds.width * 0.8, 1),
      -1,
      1,
    );
    target.gazeY = clamp(
      (bounds.top + bounds.height / 2 - y) / Math.max(bounds.height * 0.8, 1),
      -1,
      1,
    );
  }

  function measure() {
    if (followPointer) bounds = host.getBoundingClientRect();
    if (scrollTracking) target.scroll = clamp(win.scrollY / Math.max(1, win.innerHeight), 0, 1);
    if (lastPointer) aim(lastPointer.x, lastPointer.y);
    cursor?.hide();
    if (followPointer || scrollTracking) options.onActivity?.();
  }

  function hover(value: boolean) {
    if (target.hover === Number(value)) return;
    target.hover = Number(value);
    options.onHover?.(value);
    options.onActivity?.();
  }

  function nestedControl(event: Event) {
    const el = event.target instanceof Element ? event.target : null;
    const control = el?.closest(controlSelector);
    return control && control !== host && host.contains(control);
  }

  function move(event: PointerEvent) {
    if (!event.isPrimary) return;
    if (dragToRotate && bounds && press && press.id === event.pointerId) {
      const dx = event.clientX - press.x,
        dy = event.clientY - press.y;
      if (!press.dragging && Math.abs(dx) >= 5 && Math.abs(dx) > Math.abs(dy)) {
        press.dragging = true;
        host.setPointerCapture(event.pointerId);
      }
      if (press.dragging)
        target.dragYaw = press.yaw + (dx * Math.PI * 2) / Math.max(180, bounds.width * 0.87);
    }
    if (followPointer && event.pointerType !== 'touch') {
      lastPointer = { x: event.clientX, y: event.clientY };
      aim(event.clientX, event.clientY);
    }
    if (!reduced) cursor?.move(event);
    if (followPointer || press?.dragging) options.onActivity?.();
  }

  function pressStart(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || nestedControl(event)) return;
    if (dragToRotate) bounds = host.getBoundingClientRect();
    press = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      yaw: target.dragYaw,
      dragging: false,
    };
  }

  function release(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    const tapped =
      clickReaction &&
      event.type === 'pointerup' &&
      !press.dragging &&
      Math.hypot(press.x - event.clientX, press.y - event.clientY) < 8;
    press = undefined;
    if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
    if (tapped) options.onReact?.();
    if (event.pointerType === 'touch') hover(false);
    options.onActivity?.();
  }

  function leave() {
    lastPointer = undefined;
    target.gazeX = target.gazeY = 0;
    cursor?.hide();
    if (followPointer) options.onActivity?.();
  }

  function key(event: KeyboardEvent) {
    if (event.target !== host || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft':
        target.dragYaw -= Math.PI / 8;
        break;
      case 'ArrowRight':
        target.dragYaw += Math.PI / 8;
        break;
      case 'Home':
        target.dragYaw = 0;
        break;
      case 'Enter':
      case ' ':
        if (!event.repeat) options.onReact?.();
        break;
      default:
        return;
    }
    event.preventDefault();
    options.onActivity?.();
  }

  if (followPointer || dragToRotate || cursor)
    landing.addEventListener('pointermove', move, passive);
  if (followPointer || cursor) landing.addEventListener('pointerleave', leave, passive);
  if (cursor) {
    landing.addEventListener(
      'pointerup',
      (event) => {
        if (!reduced && event.isPrimary && event.button === 0 && !press?.dragging)
          cursor.click(event);
      },
      passive,
    );
    landing.addEventListener('keydown', cursor.hide, passive);
    landing.addEventListener('focusin', cursor.hide, passive);
  }
  if (followPointer || options.onHover) {
    host.addEventListener(
      'pointerenter',
      (event) => {
        if (event.pointerType !== 'touch') hover(true);
      },
      passive,
    );
    host.addEventListener('pointerleave', () => hover(false), passive);
  }
  if (clickReaction || dragToRotate) {
    host.addEventListener('pointerdown', pressStart, passive);
    win.addEventListener('pointerup', release, passive);
    win.addEventListener('pointercancel', release, passive);
    if (dragToRotate) host.addEventListener('lostpointercapture', release, passive);
  }
  if (keyboard) host.addEventListener('keydown', key, { signal: listeners.signal });
  if (followPointer || scrollTracking || cursor) {
    win.addEventListener('scroll', measure, passive);
    win.addEventListener('resize', measure, passive);
  }
  if (followPointer || clickReaction || dragToRotate || cursor || options.onHover) {
    const deactivate = () => {
      press = undefined;
      hover(false);
      leave();
    };
    win.addEventListener('blur', deactivate, passive);
    doc.addEventListener(
      'visibilitychange',
      () => {
        if (doc.hidden) deactivate();
      },
      passive,
    );
  }
  const observer = followPointer ? new ResizeObserver(measure) : undefined;
  observer?.observe(host);
  if (scrollTracking) target.scroll = clamp(win.scrollY / Math.max(1, win.innerHeight), 0, 1);

  function sample(dtSeconds?: number): Readonly<MascotInput> {
    const now = win.performance.now();
    const dt = clamp(dtSeconds ?? (now - lastSample) / 1000, 0, 0.1);
    lastSample = now;
    if (followPointer) {
      const aimAlpha = -Math.expm1(-8.5 * dt);
      state.gazeX += (target.gazeX - state.gazeX) * aimAlpha;
      state.gazeY += (target.gazeY - state.gazeY) * aimAlpha;
      state.hover += (target.hover - state.hover) * aimAlpha;
    }
    if (dragToRotate || keyboard)
      state.dragYaw += (target.dragYaw - state.dragYaw) * (reduced ? 1 : -Math.expm1(-21 * dt));
    if (scrollTracking) state.scroll += (target.scroll - state.scroll) * -Math.expm1(-5.5 * dt);
    return state;
  }

  function setReducedMotion(value: boolean) {
    reduced = value;
    if (value) cursor?.hide();
  }

  function dispose() {
    listeners.abort();
    observer?.disconnect();
    if (press && host.hasPointerCapture(press.id)) host.releasePointerCapture(press.id);
    if (dragToRotate) host.style.touchAction = previousTouchAction;
    cursor?.dispose();
  }
  return { sample, setReducedMotion, dispose };
}
