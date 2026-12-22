---
type: fix
area: m3u
---

Channel tests now stop active title capture before opening streams. Automatic title scans retry while testing is in progress, even when the stream limit allows multiple connections.

Testing uses free playback slots first. When all slots are occupied, the player stops only the embedded MPV sessions needed to make room for a test. Active recordings are protected.
