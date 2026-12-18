# Gridlook Controls

This page documents Gridlook keyboard, mouse, and touch controls.

## Keyboard Shortcuts

These shortcuts are active in the main viewer.

- <kbd>r</kbd>: start or stop auto-rotation
- <kbd>n</kbd>: turn the globe north up
- <kbd>d</kbd>: toggle distraction-free mode
- <kbd>g</kbd>: switch to the Hyperglobe preset
- <kbd>h</kbd>: open the Hyperglobe presenter view in a second window on desktop

Notes:

- These shortcuts are disabled on the second screen of the presenter mode
- They are ignored while typing in an input, textarea, or select field

## Keyboard Navigation

The arrow keys (<kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>), <kbd>+</kbd> and <kbd>-</kbd> are handled by the focused canvas area.

If the canvas does not react to keyboard navigation, click the viewer once to focus it.

### Nearside Perspective

In the default 3D globe view:

- Arrow keys turn the globe up, down, left and right as seen on the screen; with the view locked north up, in steps of latitude and longitude
- <kbd>+</kbd> zooms in
- <kbd>-</kbd> zooms out

### Flat Projections

In flat projections such as Equirectangular, Mercator, Robinson, or Mollweide:

- Arrow keys pan the map
- <kbd>+</kbd> zooms in
- <kbd>-</kbd> zooms out

## Mouse Controls

Mouse behavior depends on the current projection.

### Nearside Perspective

- Left drag takes hold of the globe: the place under the pointer stays under it, at every latitude and across the poles. Where the pointer is off the globe, the drag turns the globe with the pointer's movement
- Released while moving, the globe glides on and comes to a stop
- Shift + left drag twists the view about its centre instead: what is under the pointer goes round the centre with it, except right next to the centre, where nothing turns. Nothing glides on after it
- Mouse wheel zooms towards the place under the cursor; towards the centre of the view where the cursor is off the globe

Nothing keeps north up on the globe unless the view is locked (see below): dragging and zooming turn it freely. The `Bearing (°)` row in the `Projections` section of the side panel shows where north is: its compass dial points north, and the field next to it holds the compass direction that is up on the screen, from -180 to 180 degrees. Typing a bearing and pressing <kbd>Enter</kbd> or leaving the field turns the view there. Clicking the dial or pressing <kbd>n</kbd> turns the view about its centre until north is up again; straight above a pole, where every direction is south or north, until the prime meridian is down the screen (north pole) or up it (south pole), as on maps of the poles. Auto-rotation spins the globe about its axis whichever way up it is.

The `Keep north up` button at the end of the row locks the view north up. It is on by default: it is highlighted while the view is locked, and the dial and the field cannot be used. Clicking it lets the view turn freely; clicking it again turns north up and locks the view so again.

While the view is locked:

- north stays up under every move, and no move takes the view across a pole, so the north pole stays up the screen and the south pole down it
- a drag still keeps the place under the pointer there, except next to a pole. North up, a place beside a pole stays under the pointer only if the view turns round the pole, by any amount for the smallest move. Where that would turn the view more than four times as far as the same drag turns a view that is not locked, or take it across the pole, the drag steps in latitude and longitude instead, as it does off the globe, and goes on with the place that is under the pointer then. So a drag across a pole turns the globe round it at the pointer's pace, the same on either side of the pole, and a drag towards a pole stops straight above it
- the mouse wheel still zooms towards the place under the cursor, with the same exception: where the place cannot be kept there, the wheel zooms towards the centre of the view and turns nothing
- arrow keys and a drag off the globe step in latitude and longitude, the same step of longitude at every latitude
- the glide after a drag goes on in latitude and longitude only
- shift + left drag has nothing to twist and drags as a left drag does

The lock is part of the link (`northlock`, see below), so a link opens a view locked as it was saved.

If `Data Picker` is enabled, moving the pointer over the canvas also shows the value under the cursor.

### Flat Projections

- Left drag pans the map
- Mouse wheel zooms towards the point under the cursor
- Right drag changes the projection center

For flat projections, the projection center can also be adjusted numerically in the side panel.

## Shareable Camera Parameters

The URL represents a view with these camera parameters:

- `lat` and `lon` are the projection center in degrees
- `alt` is the camera height above the spherical Earth surface at that center, in metres
- `px` and `py` are horizontal and vertical camera-plane offsets in projected metres
- `bearing` is the compass direction that is up on the screen at the centre of the globe view, in degrees clockwise from north. It is written only when north is not up; a link without it opens north up. Like `px` and `py` it is read only from a link that also has `alt`: without `alt` it is ignored. Flat projections have none
- `northlock=false` lets the globe view turn freely, as the `Keep north up` button next to the bearing does when clicked off. Without it the view opens locked north up; a locked view writes no `bearing`, and one that a link has besides is ignored.

Positive `px` moves right in the projection plane and positive `py` moves up.
Gridlook models Earth as a sphere with the IUGG mean radius of
`6,371,008.8 m`. For the globe, `alt` is the camera's radial distance minus
that radius. For flat projections it is the conceptual camera's perpendicular
height above the projection plane. Consequently, the same `alt` remains the
same physical height when changing projections; local map distortion can still
make ground resolution differ between projection types.

The main view uses a fixed `7.5°` vertical field of view. For example, at an
`alt` of `6,000,000 m`, the corresponding tangent plane spans approximately
`787 km` vertically before accounting for globe curvature or the viewport's
aspect ratio.

## Touch Controls

Touch behavior also depends on the current projection.

### Nearside Perspective

- One-finger drag takes hold of the globe as a left drag does, also with the finger that is left down after a pinch
- A pinch zooms about the place between the two fingers, which stays between them: spreading or closing the fingers zooms, moving both moves the globe with them. Where they are beside the globe it zooms towards the centre of the view, and moving them turns the globe as a drag beside it does. With the view locked north up it stays so, with the exception a drag has next to a pole. Closing the fingers and spreading them again ends at the altitude it began at. Twisting the two fingers does not turn the view

### Flat Projections

- One-finger drag changes the projection center
- A pinch zooms about the place between the two fingers and moves the map with them. The finger left down after it does nothing until it is lifted

## Flow Streamlines

Gridlook detects matching `u`/`v`, `ua`/`va`, `uas`/`vas`, or `u10`/`v10`
variable pairs on regular, curvilinear, reduced Gaussian, HEALPix, triangular,
and irregular grids. Streamlines are disabled by default; use the visibility
button on the **Flow streamlines** layer to start them. Enabling the layer also
reveals its U and V menus, which can assign any compatible eastward/x and
northward/y component, including ocean-current variables. The animated
particles follow cached trajectories through the steady vector field at the
currently selected time and level. Adaptive RK4/3 integration runs when that
field changes, not on every animation frame. Dense, short traces fade in and
out. The layer panel can hide, reorder, or adjust their opacity. This state is
included in shared URLs: automatically detected components only add
`streamlines=true`, while manually selected components also add `streamlineu`
and `streamlinev`.

## Point Size of Irregular Grids

Irregular grids draw their data as points. The **Data grid** layer has two
sliders for them behind its `…` button:

- `Max point size` scales the points in sparse regions, relative to their
  automatic size
- `Density scaling` makes points smaller where they are dense: at 0 all points
  have the same size, at 1 their size is proportional to the local point spacing

Both are included in shared URLs.

## RGB Composite

On HEALPix and regular grids, the **RGB composite** layer shows three entries
of one dimension of the current variable as the red, green, and blue channels
of one image, for example the B04/B03/B02 bands of a Sentinel-2 `band`
dimension. Add it from **Add layer…**, then choose the dimension and the
entry for each channel. Only band-like dimensions are offered: not spatial,
not time, with 3 to 32 entries. All three channels share one display range;
leave it empty to use the range of the loaded channels, or enter e.g. `0` and
`0.3` for reflectances.

With **Source: Three variables**, the channels are three variables instead,
taken from the group of the current variable and with its shape, for example
`b04`, `b03` and `b02` of a Sentinel-2 `measurements/reflectance` group without
a quicklook. `b04`/`b03`/`b02` and `red`/`green`/`blue` are picked by default.
On a multi-resolution dataset the layer reads the three variables of the level
shown. Without a band-like dimension or three such variables, the layer cannot
be added.
The gamma slider brightens (above 1) or darkens (below 1) the image. A pixel
missing in any of the three channels stays transparent. The other dimensions
follow the sliders of the data grid. The layer and its settings are part of
the `layers` URL parameter.

## Notes

- Presenter mode is only available on desktop
- Hover-based value inspection depends on the `Data Picker` action being enabled
