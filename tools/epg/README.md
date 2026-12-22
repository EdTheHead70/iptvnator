# JSON schedules for the desktop guide

In **Settings → EPG**, enable the guide and select **Super Sports Pak** under sources. Save and refresh the source. Right-click a playlist channel, choose **Map EPG channel**, search for its regional code and select the corresponding entry. The toggle and source row refer to the same saved URL. Removing a source does not delete your playlist channels.

The desktop preset and local file conversion include Eastlink, Cogeco and Telus by default. The desktop provider checkboxes let you enable Rogers or narrow the list. Select at least one provider. The download endpoint still requests the shared feed. Only selected providers appear in the generated guide. Paired Cogeco numbers are searchable separately.

On refresh with Rogers disabled, a Rogers mapping moves to a selected channel only when both have the same set of scheduled events in the download. Eastlink takes priority. Unmatched mappings keep their old IDs and may have no listings until you remap them or enable Rogers. Re-enabling Rogers does not undo a migration.

To convert an already downloaded schedule into a standalone XMLTV file, run this from the project root.

```sh
pnpm epg:json --profile ssp --input schedule.json --output guide.xml
```

The output replaces the choice of XML file on successful conversion. Do not add both the file and its live source unless you want duplicate listings.

## Reuse the importer for another site

Save the following example as `profile.json` and adjust the fields to match a JSON feed. You can also run `pnpm epg:json --template > profile.json` to start from the Rogers regional field template.

```json
{
  "id": "sports",
  "rows": "data.events",
  "timezone": "America/Toronto",
  "start": "startTime",
  "end": "endTime",
  "durationMinutes": 120,
  "title": ["away.name", "home.name"],
  "separator": " at ",
  "category": "league",
  "description": "summary",
  "channels": [{ "id": "hd", "label": "Sports HD", "field": "network.number" }]
}
```

- Omit `rows` for a top-level array. Paths use dots to reach nested fields. Each row represents one event.
- A title can use a single field such as `["name"]`. Empty title parts are skipped.
- Use local dates like `2026-06-20T19:30:00` with an IANA time zone, or ISO timestamps containing an explicit offset. The end, description and category paths are optional. Missing end times default to 180 minutes unless overridden. Events end by the next start on the same channel.
- Omit the channel field for a single fixed channel. Use several channel definitions for regional simulcasts. Keep the profile ID, channel IDs and codes stable to retain mappings. Missing codes, NA and N/A are skipped. Duplicate starts on a channel keep the last event.
- The importer accepts JSON schedules up to two million decoded characters. It does not execute scripts or parse HTML.

Test with a downloaded sample, then generate the reusable source reference.

```sh
pnpm epg:json --profile profile.json --input sample.json --output guide.xml
pnpm epg:json --profile profile.json --url 'https://example.org/schedule.json'
```

Paste the entire printed URL into **Settings → EPG → Add EPG source** and save. The desktop app stores the mapping in the URL fragment and removes that fragment before fetching the schedule. Refreshes reuse the mapping without rerunning the command. Generate a new reference after editing the profile. Use public URLs without credentials.

## Desktop schedule files

With Super Sports Pak enabled, **Open folder** in EPG settings opens the active Electron profile's `epg/super-sports-pak` folder. After a successful database import the worker publishes a timestamped folder with `schedule.json`, `guide.xml` and `metadata.json`. It retains the two newest complete imports. Other JSON sources use a directory named after a hash of the source reference. The files are snapshots. The app uses its database for the guide.

Super Sports Pak refreshes at startup by default and every 12 hours while the desktop app is running. You can turn off the startup refresh and choose an interval of 1 to 168 hours. Use the refresh button on the source row for an immediate update.
