# On-screen title capture

Grab frame requires an explicitly selected, enabled channel. Test read
also requires a preview for that channel. Scan now and scheduled scans
use the full enabled list independently of the preview selection. Changing
channels invalidates pending results, including when returning to the same channel.

Right-click an M3U video channel and choose **Scan this channel now** for a
one-time scan using the saved crop and guide duration, even when automatic
scanning is off. Adding or removing a channel only changes list membership.
Manual and scheduled scans share a single running scan and progress log.

Test read, Scan now and scheduled scans use the same Electron OCR runner.
The capture page samples the configured title region at 3× scale by default.
An explicit profile scale takes precedence. Include the full title and its
bracketed year in the region, including any wrapped lines.

The runner compares whole phrases across image variants and then frames.
Voting ignores punctuation, spacing and case while displaying the first
matching spelling. Ties stay inconclusive. Bare four-digit numbers remain
part of a title, even when the number is the entire title.
It checks dates separately using a digits-only pass and crops inside the
brackets. A year needs corroboration and must fall between 1900 and next
year. A missing or disputed year leaves the title intact. An inconclusive
title uses the existing scan retry policy. A bracketed date alone cannot
generate a guide entry.

For short or missing reads the runner checks for a row of at least three
letters separated by baseline dots. It masks the dots and restores them
only when two single-word reads agree on all the letters. The release
year still requires a separate digit check.

Two agreeing title passes with every word at least 85% confident can skip
the remaining title variants. The runner checks bracketed regions before a
wider digit search and requires two agreeing high-confidence reads to skip
that search. Set `IPTVNATOR_OCR_FULL_SEARCH=1` before starting Electron to
disable both shortcuts when comparing results.

To verify the desktop path, run
`pnpm nx test electron-backend --runInBand --testPathPatterns='overlay-|synthetic-epg'`.
The standalone `pnpm run ocr:capture-list -- --help` tool can collect samples
for comparison. It has its own capture and OCR implementation.

## Connection limits

**Settings → Playback → Stream connections → Maximum simultaneous streams** defaults to 1. This is a shared allowance
for embedded MPV sessions and one serial capture job. It controls whether
capture may connect. It never refuses playback or counts external players,
other devices, or provider accounts separately. Use 2 for one playing
channel plus a background scan. Paused, loading and reconnecting sessions
reserve their connections.

Startup and periodic scans retry after 30 seconds when full. Playback taking
the last slot interrupts a capture and the next automatic attempt starts
the list again. Completed entries remain in the guide. Manual scans and
previews report the limit immediately. On macOS native view, a single
matching URL uses decoded video without a second connection.

The Electron build, development server and E2E targets depend on
`electron-backend:build-capture` to bundle the hidden page and its preload.
