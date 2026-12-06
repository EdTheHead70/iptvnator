---
type: fix
area: build
---

macOS packages ship without code signing or notarization. Gatekeeper blocks the first launch, so open the app from Finder's right-click menu or clear its quarantine attribute; CI verifies a signature and stapled ticket only when a signing identity is configured.
