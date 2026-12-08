A from-scratch JavaScript/WebGL2 restoration of *Synergy remix* by Solar, the winning
intro at Woest 2002.

The intro's code was recovered from the executable and re-implemented: its texture
generator runs coat's own texture scripts, its sixteen effects and its sequencer run the
intro's event script, and its music player mixes the XM. Each is held, call by call and
sample by sample, to recordings of the original running under Wine: equal on that
platform, which is not a Windows PC of 2002 (the restoration's NOTES list where the two
can differ). No texture, mesh or audio asset is shipped; the page generates them from the
intro's data. The text textures are drawn from glyph bitmaps rendered on the recording
host, whose fonts stood in for the Windows fonts the intro asks for. The remaster runs the
same texture scripts at four times the resolution (1024x1024, with mipmaps), its texts
redrawn at that resolution from the same font files.

Press **start** (or Enter) on the title card. The page plays a remaster: the intro's 16:9
show band fills the screen (no letterbox) at the display's native resolution, the
credits' render-to-texture included, and plays the song through the repository's
FastTracker II replayer (`?music=intro` for the intro's own player). **`?original`** plays
the intro as it ran: 800x600, letterboxed, with the intro's own player. `?inspect=1` loads the measured page the restoration's tooling drives (the
original; no title card, no audio).

**Requires WebGL2 and a user gesture to start audio.**
