---
type: fix
area: epg
---

Test read retries empty or unstable OCR results up to three times, waiting two seconds between attempts for a changing background. Successful reads return immediately, and testing does not change the guide.
