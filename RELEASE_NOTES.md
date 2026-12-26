## What's New in v1.0.6

### Smooth Send Flight Animation

- **Composer-to-bubble glide:** Messages now softly fade out from the composer and glide smoothly into place (`300ms` cubic ease-out with a subtle arc and gentle scale settle) using GPU-composited Web Animations API.
- **Dev-mode StrictMode reliability:** Fixed `<React.StrictMode>` double-invocation handling so the flight and entrance animations play reliably on every send, with reduced-motion support preserved.

### CPU-Friendly Text Streaming

- **Far fewer React islands and DOM nodes:** Settled words now fold seamlessly back into plain merged text once their 180 ms fade finishes, leaving only the few actively fading words as offset-keyed spans without re-fading or remounting trailing links and code.
- **Zero full-message mask repaints:** Replaced the streaming `mask-image` feather with a lightweight 14 px bottom gradient overlay and `contain: layout paint`, and skipped `flushSync` on DOM-only resize observers.
- **Compositor-only shimmer sweep:** Rebuilt `OcShimmer` with a `transform` + counter-`transform` sliding window over a static mask band at the exact same 145 pt/s velocity and 85% intensity.
- **Adaptive pacing & incremental parsing:** Throttled drip commits smoothly (~31 Hz normal, ~18 Hz on constrained CPUs) while flushing immediately at stream end, cached closed markdown blocks incrementally, skipped redundant link scans, and automatically softened glass blur when sustained slow frames are detected.
