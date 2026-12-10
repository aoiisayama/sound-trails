# Sound Trails

Sound Trails turns movement into glowing artwork and musical tones. Open **index.html** in Chrome or Safari on macOS. Keep all four project files in the same folder. The app runs locally and offline, with no installation or server.

## How to play

- Click and drag across the canvas with a mouse or trackpad. On a touchscreen, drag with one finger.
- Draw higher for higher notes and warmer colors. Draw lower for lower notes and cooler colors.
- Move faster for thicker, louder trails. Move slower for thinner, quieter trails.
- Release or leave the canvas to fade out the sound. The trails stay on the canvas.
- For keyboard drawing, press Tab until the canvas is focused. Move the cursor with the arrow keys and press Space to toggle drawing. Use the arrows while drawing to create a trail. Leaving canvas focus ends the stroke.
- **Volume** adjusts the whole instrument. **Brightness** adjusts all trails, including existing ones. **Clear canvas** erases the artwork.

## Make it your own

| File | What to edit |
| --- | --- |
| `index.html` | Title, instructions, and controls. |
| `style.css` | Layout, dark theme, typography, and vertical color guide. |
| `script.js` | Drawing, keyboard and pointer controls, and sound. |

- **Colors** — Edit `COLORS` in `script.js` with six-digit hex colors, ordered from top to bottom. Use at least two colors. The canvas, keyboard cursor, and color guide use the same palette.
- **Sounds** — Edit `SCALE` in `script.js` to change the MIDI notes. Keep them in ascending order for the same vertical mapping. The defaults use C major pentatonic. The sine-wave overtone in `startAudio` has its own gain. Lower it for a purer tone.
- **Trail thickness** — Edit `MIN_WIDTH` and `MAX_WIDTH` in `script.js`. Lower `MAX_SPEED` to make the widest brush thickness easier to reach. The width and opacity pairs in `GLOW_LAYERS` control the glow.

The canvas preserves artwork while the page is open. Resizing centers the artwork and scales both axes equally. Adding more ink after a resize makes that composition the starting point for the next resize. Reloading closes the current drawing session and starts with a blank canvas. Keyboard movement has a fixed travel speed.

## Publish with GitHub Pages

Use a GitHub repository named `sound-trails` with these four files at the root of `main`. In the repository, go to **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then select **main** and **/ (root)** and save. After deployment, copy the public HTTPS URL shown under Pages and open it in a signed-out browser window.

To update the live site, change the files in `main` using GitHub’s editor or push a commit to `main`. Check the Pages deployment in **Actions**, then reload the public URL once it succeeds.

For a release check, draw with a mouse or trackpad, repeat with touch on a phone or tablet, and try the keyboard. Compare slow and fast strokes near the top and bottom of the canvas. Test sound on release, canvas exit, and tab switch. Rotate or resize the window with a drawing on the canvas. On browsers that unlock Web Audio only on touch release, the first gesture may draw silently and enable sound for the next stroke.
