---
type: fix
area: playback
---

Embedded MPV no longer turns subtitles on by itself: it starts every stream with captions off and shows a track only when one is picked in the player. A `sub-auto` line in the extra MPV options still overrides this.
