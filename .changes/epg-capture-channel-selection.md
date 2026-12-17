---
type: fix
area: epg
---

Grab frame and Test read now require a selected channel. Clearing the selection no longer starts a capture from the first channel in the list. Switching channels discards pending preview and read results, even when returning to the original channel.
