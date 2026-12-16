---
type: fix
area: epg
---

On-screen title capture now discards the first decoded stream frames before OCR, improving reliability on live MPEG-TS streams that need a keyframe to settle.
