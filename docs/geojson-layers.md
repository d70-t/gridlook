# GeoJSON layers

Gridlook draws [GeoJSON](https://datatracker.ietf.org/doc/html/rfc7946) on top
of (or below) the data: regions, tracks, station locations, or anything else
that comes as polygons, lines and points. A GeoJSON layer is one more entry of
the layer stack, next to coastlines, basemaps and image layers, and is drawn
in every projection.

## Add a layer

Open the **Add layer…** menu of the layer panel, or use drag and drop:

- **Upload image or GeoJSON layer** opens a file picker. Pick a `.geojson` or
  `.json` file.
- **Drag** one or more GeoJSON files from your file manager and **drop** them
  anywhere on the Gridlook window.
- **GeoJSON layer from URL** asks for the address of a GeoJSON document.
  The server has to allow browser requests through
  [CORS](../README.md#cors--hosting-notes), like a dataset.

A file is read in the browser and never uploaded. A layer from a file lasts
until the page is reloaded, also when you open another dataset. A layer from a
URL is stored in the [URL](#layers-in-the-url), so it comes back with a
reload and can be shared.

A file that cannot be read as GeoJSON is not added; a message says why. A
layer from a URL that cannot be downloaded or read, and any layer that cannot
be drawn, stays in the layer panel, marked with a warning sign, and draws
nothing. Its **…** button shows the reason and, after a failed download, a
**Retry** button. Such a layer also stays in the URL, so a link opened while
the server is unreachable keeps it. Entering the URL of a failed layer again
tries it again; remove the layer to drop it.

## Supported GeoJSON

- The document may be a `FeatureCollection`, a single `Feature`, or a bare
  geometry.
- All geometry types are drawn: `Point`, `MultiPoint`, `LineString`,
  `MultiLineString`, `Polygon`, `MultiPolygon` and `GeometryCollection`
  (nested collections included). Polygons are filled and outlined, with their
  holes cut out.
- Coordinates are longitude and latitude in degrees (WGS 84), as GeoJSON
  requires. Other coordinate reference systems are not reprojected, and a
  third coordinate (elevation) is ignored. Longitudes may be any number;
  those beyond ±180, as in data written across the antimeridian, are wrapped
  around.
- Features without a location (a `null` geometry or empty `coordinates`) are
  skipped.
- Features that cannot be drawn are left out, and the rest of the document
  still loads: those with an unknown geometry type, and those whose
  coordinates are not positions nested as their type requires or have a
  latitude that is not a number from -90 to 90. Of a `GeometryCollection`
  only the members concerned are left out. One message per load says how
  many features this happened to, and why.
- A document of which nothing can be drawn is rejected. This is what happens
  to data in a projected coordinate system (coordinates in metres): convert
  it to WGS 84 first.
- Lines and polygon edges run straight in longitude and latitude between two
  vertices and take the shorter way around the globe, so features that cross
  the antimeridian need not be split. A polygon whose outline runs once around
  a pole is filled over the pole.

## Style a layer

Drag a layer to change its place in the stack, and use the eye button to hide
it. The **…** button of a layer opens its controls:

| Control        | Applies to                                 |
| -------------- | ------------------------------------------ |
| **Fill**       | Color of polygons and points               |
| **Lines**      | Color of lines and polygon outlines        |
| **Point size** | Diameter of points, in pixels (1 to 32)    |
| **Opacity**    | Polygons and points; lines are drawn solid |

## Color by a property

If the features have numeric properties, **Color by** lists them. Choosing
one colors every polygon and point by its value of that property (a
choropleth), and adds:

- **Colormap**: any of Gridlook's colormaps.
- **Range**: the values at both ends of the colormap. An empty field takes
  the smallest or largest value in the layer.

Features without the property, or with a value that is not a number, keep the
**Fill** color. Lines and outlines keep the **Lines** color. A legend with
the layer's name, the property, the colormap and its range is shown in the
lower left corner while the layer is visible.

## Read feature properties

With the **Data Picker** enabled (see [Controls](Controls.md)), hovering a
feature shows its properties below the pointer, next to the value of the data
grid. Where features overlap, the topmost one is shown: layers higher in the
stack first, and within a layer points over lines over polygons. Lines and
points are picked a few pixels around the pointer. The readout lists the first
12 properties.

## Layers in the URL

A layer loaded from a URL is one entry of the `layers`
[URL parameter](url-parameters.md), at its place in the stack:

```text
geojson,<visible>,<opacity>,<url>,<fill>,<lines>,<point size>,<color by>,<colormap>,<range low>,<range high>
```

| Field        | Value                                              | Default   |
| ------------ | -------------------------------------------------- | --------- |
| `visible`    | `1` or `0`                                         | `1`       |
| `opacity`    | `0` to `1`                                         | `0.35`    |
| `url`        | Address of the GeoJSON, encoded as described below | required  |
| `fill`       | Color as six hex digits, without `#`               | `3388ff`  |
| `lines`      | Color as six hex digits, without `#`               | `88ccff`  |
| `point size` | Whole number of pixels, `1` to `32`                | `6`       |
| `color by`   | Name of a numeric property, encoded like the URL   | none      |
| `colormap`   | Colormap name                                      | `viridis` |
| `range low`  | Number                                             | from data |
| `range high` | Number                                             | from data |

Fields may be left empty and trailing fields left out; they take their
default. Unlike the other kinds of layer, `geojson` may appear several times,
once per URL.

The URL and the property name are percent-encoded like a URL component
(`encodeURIComponent` in JavaScript), with every `%` then replaced by `~` and
the characters `! ' ( ) * ~` encoded as well. Only letters, digits, `-`, `_`,
`.` and `~` remain, so the text cannot collide with the `,` and `;` of the
`layers` parameter or the `::` and `=` of the hash.

```text
https://example.org/regions.geojson  →  https~3A~2F~2Fexample.org~2Fregions.geojson
```

Example with a GeoJSON layer above the coastlines and the data, colored by
its `area` property from 0 to 500:

```text
https://gridlook.pages.dev/#https://example.org/data.zarr::layers=geojson,1,0.6,https~3A~2F~2Fexample.org~2Fregions.geojson,3388ff,ffffff,6,area,turbo,0,500;coastlines;grid
```

The easiest way to get a valid entry is to add and style the layer in
Gridlook and copy the address. Layers from files are not written to the URL,
as others could not load them.

## Size limits

A GeoJSON document may be at most **50 MB**, from a file or a URL; a larger
one is rejected with a message. For a URL the limit counts the bytes of the
document itself, also when the server sends it compressed, and the download
is cancelled once it is passed. The limit is there because a layer is
processed as a whole in the browser: all of it is parsed, its polygons are
triangulated, and hovering compares the pointer with every feature of the
layer. Well below the limit, layers with many thousands of detailed features
can already make hovering slow.

The polygons of one layer are filled with at most **2 million triangles**; a
layer that needs more is marked as failed. Polygons are cut into triangles
no larger than 2° in longitude and latitude, so both many detailed polygons
and many large ones add up. Detailed outlines need about 1.4 triangles per
vertex: the 1:10m countries of Natural Earth (13 MB, 550 000 vertices) need
860 000 triangles and its 1:10m states and provinces (40 MB, 1.3 million
vertices) 1.8 million, which take one to two seconds to prepare and about
200 MB of memory per million triangles.

Simplify geometry that passes a limit, or split it into several documents,
before loading it.

## Limitations

- Lines are one pixel wide.
- Lines and polygon outlines are not colored by a property.
- A polygon that winds around a pole more than once, or around both poles, is
  not filled correctly.
- On a flat map centered off the equator, a fill is drawn wrongly within 2°
  of the two points that such a map stretches into a line.
- Close to a pole, an outline cuts across between two vertices that are far
  apart in longitude, while the fill follows the edge straight in longitude
  and latitude; the two differ visibly only for coarse outlines.
- The values a layer is colored by are stored with about seven significant
  digits (32-bit floats); larger values that differ only beyond that get the
  same color.
- The point size is set for the pixel density of the screen at the time; it
  is not adjusted when the window moves to a screen with another density
  until the layer's style is changed.
- Hovering does not work in the Azimuthal Hybrid projection, like the value
  readout of the data grid.
