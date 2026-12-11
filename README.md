# Sound Trails

Open **index.html** in Chrome or Safari to play locally. Keep the site files in the same directory. The application uses Canvas and Web Audio and runs without a server, account, or external assets.

## Play

- **Shape Music** starts selected. Draw a closed outline from the guide. Leave a little space between separate shapes. The app keeps uncertain outlines as freehand artwork.
- For **High Do**, draw two nested circles in consecutive strokes, lifting between them. A circle plays Do (C4) as soon as you release. Draw the second nested circle next to replace Do with High Do (C5) in the melody.
- Use **Play** to hear your notes in drawing order. **Pause** stops the sound and keeps your place. **Loop** repeats the melody. **Tempo** sets the speed from 60 to 160 BPM, and **Volume** applies to every sound. Click or tap a shape to bounce it and hear its note again. Dragging from a shape still starts a new drawing. Larger shapes play louder, and the master Volume control adjusts the full mix.
- Pick **Piano**, **Marimba**, **Synthesizer**, or **Music Box** from the Instrument guide to hear a short sample. The selected instrument plays newly drawn shapes, tapped shapes, and melody notes. Each instrument synthesizes its tones locally, and longer notes can fade naturally between beats.
- Use **Edit note** to pick a drawing by its place in the melody. **Play note** auditions it. Select a replacement shape and choose **Apply** to correct its note while preserving its position, size, and order. The editor works with Tab and the arrow keys.
- In **Free Draw**, drag to create moving trails. Higher strokes play higher notes from the C-major scale. Faster movement thickens the trail and makes it louder. Existing shapes and trails remain when switching modes.
- To draw with a keyboard, Tab to the canvas. Use the arrow keys to move, and press Space to start or finish a stroke. Hold two arrows for diagonal movement. Press Space twice without moving over a recognized shape to audition it.
- Draw **Ti (B4)** as a plus sign, with two crossing strokes, a continuous retraced cross, or a closed outline.
- Select **Eraser** and drag over the part of a trail you want to remove. Touching a musical shape removes the whole shape and its note. Select **Eraser** again to return to drawing.
- Use **Undo** to remove the last drawing, or **Clear** to start over. **Reduce motion** stops particles and idle animation. Its initial value follows your device setting. Artwork and melodies stay on the canvas for the current page session.

## Change the project

| File | What it controls |
| --- | --- |
| `index.html` | Page structure, instructions, and buttons |
| `style.css` | Ivory theme, typography, and responsive layout |
| `shapes.js` | Shape paths, colors, note mappings, and recognition |
| `script.js` | Drawing, animation, input, audio, and melody playback |

The recognizer compares a closed stroke to equally spaced shape templates in both drawing directions. It adjusts for position and scale, allows rough ovals and small gaps in outlines, and checks corners and crossings for imperfect triangles and stars, and leaves ambiguous matches as trails. Nearly upright squares and diagonally oriented diamonds match separate templates. Very small, open, heavily retraced, or unusual outlines may need to be redrawn. It recognizes single outlines, some outlines with one pen lift, and two-stroke nested circles.

## Publish after review

The redesign can be served by GitHub Pages as a static site. After approving the preview, merge the redesign into the publishing branch and push it. The current public repository uses **main / (root)** under **Settings → Pages**. Check the Pages deployment in **Actions**, then verify the public URL in a signed-out window. A fresh public deployment is separate from opening the local preview.
