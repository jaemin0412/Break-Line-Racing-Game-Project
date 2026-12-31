# Local audio

List filenames in `manifest.json` to use them. Supported roles are `engine` (kart and ATV), `engineBike`, `skid`, `boost` and the one-shot `impact`; supported extensions are `.mp3` and `.wav`. If a listed file is missing, undecodable, or unsupported, the Audio manager keeps its generated Web Audio sound instead. Nothing is downloaded from other sites at runtime.

When more than one filename is listed for a role, the first file that loads and decodes is selected. Loops do not have to be gapless: the Audio manager trims the edges and crossfades the seam after decoding, which also hides MP3 padding.

## Sources

| File | Source | License |
| --- | --- | --- |
| `engine-kart.mp3` | `audio/engine.ogg`, [Kenney Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing) | CC0 1.0 |
| `engine-bike.mp3` | `audio/engine-motorcycle.ogg`, same kit | CC0 1.0 |
| `impact.mp3` | `audio/impact.ogg`, same kit | CC0 1.0 |
| `skid.mp3` | `audio/skid.ogg`, same kit, made by [Landeplage](https://github.com/Landeplage) | CC0 1.0 |

The files were converted to mono 96 kbps MP3 without other changes. The background music is generated in `src/engine/music.ts` and uses no samples.
