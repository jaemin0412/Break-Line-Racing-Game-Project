# Optional local audio loops

Place seamless loop files in this folder and list their filenames in `manifest.json` to use them. Supported roles are `engine`, `skid`, and `boost`; supported extensions are `.mp3` and `.wav`. If a listed file is missing, undecodable, or unsupported, the Audio manager keeps its generated Web Audio loop instead. No external audio is downloaded.

Example:

```json
{
  "engine": ["engine-loop.mp3", "engine-loop.wav"],
  "skid": ["skid-loop.wav"],
  "boost": ["boost-loop.mp3"]
}
```

When more than one filename is listed for a role, the first file that loads and decodes is selected.
