# The README animation

`docs/assets/redact-restore.gif`, the animation at the top of the main README, is generated
from this directory.

## Regenerate it

```sh
npm run demo:gif
```

It needs two programs outside npm:

- **Google Chrome or Chromium**, which renders the frames headlessly. It is found in the usual
  install locations, or set `CHROME_PATH` to the executable.
- **ffmpeg**, which encodes them. It is looked up on `PATH`, or set `FFMPEG_PATH`.

Without either, the script says which is missing and stops. It writes only the GIF, and works
in a temporary directory it removes afterwards.

## What is real and what is scripted

It is an illustration, not a screen recording of the extension, and the page and the README
caption both say so.

- **Real:** detection, the vault, substitution and restoration. `demo.mjs` imports them from
  `src/` and runs them live in the page, so the highlighted values, the placeholders and the
  restored reply are the engine's own output.
- **Scripted:** the provider's reply, which stands in for a model.
- **Synthetic:** every value. The Aadhaar number passes its checksum but was never issued, and
  the email uses the reserved `.invalid` domain. Keep it that way if you change the prompt.

To change the animation, edit the prompt and reply in `demo.mjs`, the layout in
`page.template.html`, or the per-step hold times in `build-gif.mjs`. The script fails if the
decorated reply stops matching what the engine restored, so a change to restoration shows up
here instead of in a stale picture.

## Not part of the product

Nothing here is bundled into the extension or published with `india-pii`. The extension build
only follows its own entry points under `src/`, and the package publishes only its `dist`,
`README.md` and `LICENSE`.
