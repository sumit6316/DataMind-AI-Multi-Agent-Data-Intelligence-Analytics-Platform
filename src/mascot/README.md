# Pip, the DataMind studio bunny

Pip is a client-side Three.js r187 character. The bell, ears, eyes, feet, door and environments are generated in memory. A host page needs WebGL 2 and a container with a defined height. DataMind loads the renderer when it mounts the landing page.

## Embed in React

```tsx
import { useRef } from 'react';
import { BunnyMascot, type BunnyMascotProps } from './mascot/BunnyMascot';

const settings: BunnyMascotProps['options'] = {
  geometry: { detail: 'compact' },
  motion: { weights: { float: 0.6, breathing: 1, scroll: 0 } },
  performance: { maxPixelRatio: 1.5, maxPixels: 850_000 },
};

export function ChatCompanion() {
  const panel = useRef<HTMLDivElement>(null);
  return (
    <div ref={panel}>
      <div style={{ height: 270 }}>
        <BunnyMascot finish="lilac" trackingRoot={panel} options={settings} />
      </div>
      {/* The mascot also follows the pointer over controls in this panel. */}
    </div>
  );
}
```

Omit `opened` for the standalone character. For the entrance, pass a controlled boolean and set it to true in `onDoorOpen`. A native button that sets the same state provides a keyboard and WebGL-free entrance. Setting `opened` back to false replays the door sequence. The landing page demonstrates both paths.

The wrapper accepts live changes to `finish`, `opened`, `reducedMotion` and `motionWeights`. Individual weights override the creation settings without rebuilding the mesh. Call `react()` on a React ref of type `BunnyMascotHandle` to trigger a hop from a chat response. With no motion override, the scene follows the system preference. Keep the creation-time `options` object stable between React renders.

Adjust `geometry.earLength`, `earWidth`, `earSpread`, `eyeSpacing` or `footSpacing` from 0 to 1. Each defaults to 0.5. The eye anchors follow the curved face when their spacing changes.

In `options.interaction`, set `cursorBubble`, `dragToRotate`, `followPointer`, `scrollTracking`, `clickReaction` or `keyboard` to false to switch off that feature. A chat panel can keep cursor tracking and turn off the decorative bubble by setting `cursorBubble: false`.

## Embed without React

```ts
import { createBunnyScene } from './mascot/scene';

const host = document.querySelector<HTMLElement>('#companion')!;
host.tabIndex = 0;
host.setAttribute('aria-label', 'Pip. Drag or use arrow keys to turn.');
const mascot = createBunnyScene(host, { finish: 'opal' });
mascot.setMotionWeights({ gaze: 0.7, ears: 1.2 });
// Call from the chatbot's response handler.
mascot.react();
// Call when the panel is removed.
mascot.dispose();
```

## Controls

| Module | What it controls |
| --- | --- |
| `geometry.ts` | Indexed cubic profiles, swept ears, face-normal eye placement, shared feet and eyes, and the joint hierarchy. Standard and compact detail retain the same contours. |
| `materials.ts`, `shaders.ts` | Lilac, opal and ink coats, eye color and roughness, clearcoat, sheen and a thin-film interference shader. The bell is opaque. |
| `lighting.ts` | Key, fill, rim, environment intensity and rotation, capture resolution, and contact-shadow tint, scale and opacity. Opal uses an additional studio reflection with dark cards. |
| `animation.ts` | Float, breathing, sway, gaze, ear motion, foot motion, blinking, hover, reaction, drag, scroll and entrance weights. Zero suppresses an individual channel. Rest yaw is in radians. |
| `interactions.ts` | Pointer tracking area, drag, keyboard rotation, taps, hover events and the trailing bubble. Vertical touch gestures scroll the page. |
| `scene.ts`, `door.ts` | Camera framing and vertical field of view, exposure, entrance composition, hinged door and raycasting. |
| `performance.ts` | Adaptive drawing-buffer resolution, maximum pixel count, minimum and maximum pixel ratios. The scene suspends off screen and in a hidden tab. |

Drag to orbit Pip, or focus the character and use the left and right arrow keys. Home restores its resting orientation. A click, tap or Space triggers a hop. Reduced motion keeps direct rotation and door navigation available. On the landing page the pause button also remembers the visitor’s choice.

## Visual verification

Reference captures show the three-quarter lilac, frontal pearl and dark rim-lit poses. The frontal reference has a broad domed base, thin ear roots and close vertical eyes. The lilac view shows both ears sweeping back together, the body banking to one side and the feet floating independently underneath. The final entrance and welcome renders use a light studio so the door, feet and dark finish remain readable. [Kora reference](https://kora-3d-agency.vercel.app/) · [Captured views](../../verification/mascot/)

The reference captures are for side-by-side review only. The rendered scene does not request any model, image, video or environment file.

Chrome on an Apple M4 rendered the desktop entrance at 30 fps over 6.53 seconds. The same browser rendered an empty tab at 30 fps. In a second, uncapped headless Chrome run, the production entrance submitted 1,453 WebGL frames in 4.00 seconds at a 967 × 742 drawing-buffer size. Frame intervals measured 2.6 ms at the median and 5.5 ms at the 95th percentile. Cold navigation to the first ready signal took 7.8 seconds in that profile. Physical display refresh and physical-phone performance remain unmeasured.

Browser checks covered the door raycast, all three finishes, keyboard and emulated touch input, reduced motion, off-screen suspension and entry into the DataMind demo. A forced WebGL context-loss test reproduced the same Opal image after restoration.
