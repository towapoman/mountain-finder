# Mountain Finder

Point your phone at the mountains of Asturias. The app draws their outline over the camera picture and names each peak. Tap a mountain to see the view from its top.

## Use it

- **Android:** install `mountain-finder.apk` from the latest release. It works without signal.
- **Browser:** serve this folder over https (or localhost) and open it. Camera and sensors need https.

The compass of a phone is often 5 to 15 degrees off. Hold the phone still on the skyline: the app matches the computed skyline with the one in the picture and locks on. From then on the gyroscope carries the lines while you look around, and small matches keep them right. Drag the line to move it by hand; tap **Locked on** to search again.

## How it works

- `js/view.js` sends out 7,200 rays, up to 420 km, over the real terrain. It accounts for the shape of the Earth and for the way air bends light (13%).
- `js/pose.js` turns the motion sensors into a camera direction. `js/align.js` matches the computed skyline with the one in the picture.
- `data/terrain/` holds four levels of detail, about 25 to 200 m per cell. Coarser levels keep the highest ground, so far summits lose no height.
- `android/` is a small shell that shows the same app from files inside the APK.

Covered: you can stand anywhere in Asturias and about 40 km around it. Mountains are drawn from Galicia to the western Pyrenees and south to the Sistema Central.

## Limits

- The terrain has one height every 25 m. Sharp tops come out up to about 20 m low, and very near ground is rough.
- Trees, buildings and clouds are not known to the app.
- Names and heights come from OpenStreetMap and can be wrong. Not for navigation.

## Work on it

```
python tools/build_terrain.py CACHE   # needs numpy scipy pillow; downloads about 1.5 GB
python tools/build_peaks.py CACHE
python tests/accuracy.py CACHE        # skyline against a separate calculation
python tests/camera.py OUT            # made-up camera picture, wrong compass
python tests/matching.py OUT          # skyline matching from many starting points
python tests/follow.py                # lines stay on the scene while the phone moves
python tests/screens.py OUT           # walk through the screens
```

To cover more of Spain, widen `BOXES` in `tools/build_terrain.py` and run both build scripts.

GitHub Actions builds the APK on each push, tries it on an emulated phone and makes a release. The app looks for a newer release when it starts, checks its signature, and uses it from the next start (`Updates.java`). Updates hold everything but the terrain and the Android shell, and need the releases to be public. The signing key is in the repository secrets `KEYSTORE_B64` and `KEYSTORE_PASS`.

## Data

Terrain: MDT25 CC-BY 4.0 [scne.es](https://www.scne.es/), and [Tilezen Joerd](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) for Portugal and France. Peaks: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL.
