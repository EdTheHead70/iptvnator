# Phase 4: Electron server mode

## Goal

Allow Electron to opt into the existing self-hosted server storage and EPG
APIs while preserving local SQLite mode as the default and preserving all
local data during connection changes.

## Delivery order

1. **Shared connection contract**
   - Add persisted server-mode settings: enabled, base URL, and token metadata.
   - Validate HTTPS/localhost URLs and never log or serialize the token in
     settings diagnostics.
   - Add capability fields for server storage and server EPG.

2. **Electron bridge and client**
   - Add main-process IPC for probing `/v1/instance`, signing in, signing out,
     and reporting connection status.
   - Reuse `ServerApiClient` and the existing server contracts; keep token
     storage in the OS credential store where available.
   - Add timeout, offline, unauthorized, and instance-identity checks.

3. **Playlist and user-state routing**
   - Introduce a runtime-selected `PlaylistStorageBackend` for Electron.
   - Route playlist documents and synced user state to the server only after a
     verified connection.
   - Provide explicit import/export migration with rollback on failure.

4. **EPG routing**
   - Adapt `EpgRuntimeBridgeService` to select local IPC or server API.
   - Preserve local XMLTV import and file-picker behavior in local mode.
   - Add server refresh, status, search, mapping, and cancellation behavior.

5. **UI and recovery**
   - Add a Settings → Server section with test connection, sign-in/out, mode,
     and migration actions.
   - Show connection state and prevent writes while instance identity is
     unverified.
   - Add offline recovery and a safe return-to-local action.

6. **Validation**
   - Unit-test settings, token handling, IPC, routing, migration, and EPG
     fallback.
   - Add Electron E2E coverage for local mode, server mode, offline restart,
     unauthorized access, and migration rollback.

## Safety invariants

- Local Electron mode remains the default and behavior-preserving path.
- A token is never sent before the server instance identity is verified.
- Failed migration leaves local data intact.
- Server credentials and provider credentials are always redacted from logs.
