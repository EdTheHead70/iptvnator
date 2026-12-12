# Synthetic title-capture media

These small H.264 HLS fixtures contain solid white and blue frames, generated
locally with FFmpeg's `color` source at 320×180, 25 fps, three seconds, using
libx264 (`ultrafast`, yuv420p, GOP 25) and one-second HLS segments. They contain
no provider content or credentials. Tests need no installed FFmpeg.

The real-capture Electron test verifies decoded grayscale pixels, frame sizes,
preload transfer and request correlation without mocking the player or IPC. It
serves the same segments directly as raw MPEG-TS and through an extensionless
portal-style URL to cover decoder routing as well as HLS manifest playback.

Segments use `.ts.bin` on disk so TypeScript and ESLint do not parse binary
transport streams as source; the local fixture server serves their `.ts` URLs.
