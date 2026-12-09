---
type: fix
area: playlists
---

Adding a playlist by URL no longer fails with "Failed to fetch" in the desktop
app: the embedded-player frame helper no longer pulls a Node-only module while
the sandboxed preload loads, so the Electron bridge reaches the renderer and
playlist imports fetch through it again.
