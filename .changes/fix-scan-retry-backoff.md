---
type: fix
area: epg
---

Scan now retries transient stream and decoder failures with a short backoff, improving scans on live streams that are not ready on the first request.
