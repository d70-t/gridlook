# Changelog

## [1.10.0](https://github.com/d70-t/gridlook/compare/v1.9.0...v1.10.0) (2026-12-11)


### Features

* add GeoJSON layers to the layer stack and the layers URL parameter ([72b2b47](https://github.com/d70-t/gridlook/commit/72b2b47064a3db918668c465d29c8f94b5b69196))
* free globe camera with zoom to cursor and fingers, compass and north lock ([75d3267](https://github.com/d70-t/gridlook/commit/75d3267d430a5f83c2784189fa30d5c23b75fcb3))
* GeoJSON layers ([63fb632](https://github.com/d70-t/gridlook/commit/63fb6320c7c9ae67852b5bd9fe62deea71aee48d))
* **lib:** add a globe camera that turns freely about the globe's centre ([09df203](https://github.com/d70-t/gridlook/commit/09df2036a84ec85ac1047faceb6df8e052f880bd))
* **lib:** keep a north-locked globe camera north up and off the far side of the poles ([ed9f04b](https://github.com/d70-t/gridlook/commit/ed9f04bacc025747f537138554e4b2d8eca2a0e9))
* **lib:** read GeoJSON and build GPU-projected fills, lines and points from it ([3fc9acd](https://github.com/d70-t/gridlook/commit/3fc9acd71433ecd56434bb3b5e08c099f6bbbedd))
* replace multiscale level checkboxes with inline controls ([04e4e7e](https://github.com/d70-t/gridlook/commit/04e4e7e404544c6ca938b15aa18683e0c94c5772))
* replace multiscale level checkboxes with inline controls ([6c6370c](https://github.com/d70-t/gridlook/commit/6c6370c4785b0c26f4c04b14eb4579fc9c1bb226))
* **ui:** better variable search ([82fcb63](https://github.com/d70-t/gridlook/commit/82fcb63534f8056a74a55fa4328a02084a208134))
* **ui:** better variable search ([a6a2cc5](https://github.com/d70-t/gridlook/commit/a6a2cc55844da3c6b3e83b6d112c43c567bc2f3d))
* **ui:** draw, style and inspect GeoJSON layers ([91f416f](https://github.com/d70-t/gridlook/commit/91f416f69872ab733914d311bba95c437ad700e6))
* **ui:** grab the globe on a drag, turn it with shift and zoom towards the cursor ([058abdb](https://github.com/d70-t/gridlook/commit/058abdb6a49cc52d2d6d0f6fc57a43a4d92df81f))
* **ui:** keep the globe's bearing in the URL and send it to a presenter display ([0d99281](https://github.com/d70-t/gridlook/commit/0d99281c1c9d7b815d3688d51ddb6847d1ed05c6))
* **ui:** lock the globe north up from the compass, an action and the URL; move the compass up left ([f8ba700](https://github.com/d70-t/gridlook/commit/f8ba70059674d4f2406dc07c22b632fcdde0965c))
* **ui:** show a compass on the globe and turn north up from it, a button or the n key ([f5a77fd](https://github.com/d70-t/gridlook/commit/f5a77fd9e86c5661500a8281d4849627aef0f686))
* **ui:** zoom towards the fingers on a pinch and move the view with them ([90c568b](https://github.com/d70-t/gridlook/commit/90c568bafa9ebfced19845d60f4fa093962de92e))


### Bug Fixes

* drop unused export of assertMetadataJson ([140e417](https://github.com/d70-t/gridlook/commit/140e417ad331562b5a9f5381ac9642ebd27d18d8))
* **lib:** corrected view when lon appears before lat ([669b003](https://github.com/d70-t/gridlook/commit/669b003e2c66cad3ca8b8e6942c939d1284e3201))
* **lib:** corrected view when lon appears before lat ([f1cdbad](https://github.com/d70-t/gridlook/commit/f1cdbad7d244bf3d6edef93dcfe59424796d24df))
* **lib:** decode the base64 _FillValue xarray writes on Zarr v3 ([91eb5e6](https://github.com/d70-t/gridlook/commit/91eb5e6ddead12b2057aa27b7a03f69e923052d3))
* **lib:** decode the base64 _FillValue xarray writes on Zarr v3 ([dd783a4](https://github.com/d70-t/gridlook/commit/dd783a4ca291e7045c9cffbebfdf082c890b0673))
* lower `using` declarations in dev so Safari can parse them ([52b46d2](https://github.com/d70-t/gridlook/commit/52b46d2a76d07f2f670d26e286c543ea8a21370a))
* name the file when Zarr metadata is not valid JSON ([6c75457](https://github.com/d70-t/gridlook/commit/6c754578368acda48d8c80ac21929459f8e4abfa))
* name the file when Zarr metadata is not valid JSON ([79d1aa6](https://github.com/d70-t/gridlook/commit/79d1aa6708897ec757ffeab7d3977065f866bf7d))
* read out proj_params for CRS-information ([743c590](https://github.com/d70-t/gridlook/commit/743c590ac0e20cc45addcfc195aa01cf86fc1c17))
* report missing Zarr metadata for local directories ([5cb254c](https://github.com/d70-t/gridlook/commit/5cb254c726503f4fe57f72043be0452fd178354c))
* report missing Zarr metadata for local directories (Safari) ([3cdd231](https://github.com/d70-t/gridlook/commit/3cdd2310f470f4fddd48f46d59739c7e773cc6de))
* state only observed facts in local Zarr metadata error ([c7540b0](https://github.com/d70-t/gridlook/commit/c7540b0c9ba12b50f75232b2d989f20c5943425d))
* suggest another browser when local Zarr lacks hidden files ([b05e985](https://github.com/d70-t/gridlook/commit/b05e985907c257baa60b6ac7872c7c92c9608af2))
* treat time without "&lt;unit&gt; since &lt;date&gt;" units as a plain dimension ([d6b66e7](https://github.com/d70-t/gridlook/commit/d6b66e7e896d7036d53cbce84bcc7ce4f600737d))
* **ui:** smooth the globe camera by having it follow the drag over time ([e1e437d](https://github.com/d70-t/gridlook/commit/e1e437de08b6616ac2c6e0cebf825211a26f9eb1))
* **ui:** steady the shift twist at the centre and forget a pointer whose release was lost ([5774489](https://github.com/d70-t/gridlook/commit/57744896349246bf22452276437917ca69a95e47))

## [1.9.0](https://github.com/d70-t/gridlook/compare/v1.8.1...v1.9.0) (2026-11-20)


### Features

* accept negative dimIndices (e.g. -1 = latest) in the URL ([27000fb](https://github.com/d70-t/gridlook/commit/27000fbe39a52e6fac686fddae7dbad80ff9b109))
* allow opening NetCDF-Files in jupyter ([c152715](https://github.com/d70-t/gridlook/commit/c15271599852575ac21ea0c2085c306e35eb514a))
* **lib:** build a CRS from the CF polar_stereographic grid mapping ([8291837](https://github.com/d70-t/gridlook/commit/829183756c4693c08a196ebe727887a9a30f8135))
* **lib:** reproject rotated and projected axes for the irregular grids ([9d84e6c](https://github.com/d70-t/gridlook/commit/9d84e6c4aef6b4dc1ab503e79b124e0604952273))
* **lib:** start the colour range from the CF actual_range attribute ([436cbe6](https://github.com/d70-t/gridlook/commit/436cbe6ea8e40c304b831853ec707bc681b10020))
* **lib:** support curvilinear grids with time-dependent lat/lon ([525d119](https://github.com/d70-t/gridlook/commit/525d11988559043eaa1d39a19809effc787d86fd))
* **lib:** support for remote NetCDF-Files ([14a17cf](https://github.com/d70-t/gridlook/commit/14a17cf614c8c011e784ad84526031773af31f9f))
* **lib:** support time-dependent lat/lon and non-georeferenced x/y grids ([253f615](https://github.com/d70-t/gridlook/commit/253f6152f8059e439f9453c85e691043dcf03ed1))
* support for lambert_azimuthal_equal_area ([ef5fe8e](https://github.com/d70-t/gridlook/commit/ef5fe8eda0e8cf2d14e005386e294bea62163693))
* **ui:** add an RGB composite layer ([c5dae9a](https://github.com/d70-t/gridlook/commit/c5dae9a0b25cdab93d0bb772f03b332db733c257))
* **ui:** advanced HTTP-Settings ([e9ced9d](https://github.com/d70-t/gridlook/commit/e9ced9d77385561ebed4d2e758911d90f6c19966))
* **ui:** visualize dataset chunking ([8fd1e79](https://github.com/d70-t/gridlook/commit/8fd1e793a165cadc8e64c75937930cc9d2b07e0f))
* zoom-driven level selection and view-based loading for multiscales datasets ([#235](https://github.com/d70-t/gridlook/issues/235)) ([cda2ee8](https://github.com/d70-t/gridlook/commit/cda2ee834137a5a12585a02d2ccf062a272aa3ca))


### Bug Fixes

* faster reset of Info Panel when switching datasets ([62432f1](https://github.com/d70-t/gridlook/commit/62432f1d6f870d53f77cbbabfca1319d041641d9))
* **lib:** find xdggs `cell_ids` when no dggs coordinate is given ([5641993](https://github.com/d70-t/gridlook/commit/564199357157f6d377eddb4c94607afb589dd5cd))
* **lib:** ignore coordinate fill values in irregular grids ([58fbfb7](https://github.com/d70-t/gridlook/commit/58fbfb728122f445c39f1465300ed5c3740fff1a))
* **lib:** mask a zero fill_value ([4bf54fb](https://github.com/d70-t/gridlook/commit/4bf54fb04645e4751ca614b05d2bd4363651f219))
* **lib:** mesh dense HEALPix faces over their finite values only ([ad77dc8](https://github.com/d70-t/gridlook/commit/ad77dc815ca7e34773837b13da2c77009f2a1123))
* **lib:** Prevent a NetCDF attribute named "name" from overwriting the real variable name ([a1691a1](https://github.com/d70-t/gridlook/commit/a1691a19142e1c35399319a3e1a295e8bd0477e7))
* Presenter mode works with local datasets ([c2004c6](https://github.com/d70-t/gridlook/commit/c2004c6857e32a66fb79e611f2aa95055b6295a9))
* render Gaussian reduced grids per fragment instead of per-cell quads ([864061c](https://github.com/d70-t/gridlook/commit/864061cdfe7428cb3b1b0381a98fe95b097af283))
* **ui:** show the selected variable's attributes when its render fails ([1a70e8e](https://github.com/d70-t/gridlook/commit/1a70e8eddd8b9949140d3edb261f72c6465ab7e2))

## [1.8.1](https://github.com/d70-t/gridlook/compare/v1.8.0...v1.8.1) (2026-10-28)


### Bug Fixes

* move jupyter publish workflow into release.yml ([02ad7c2](https://github.com/d70-t/gridlook/commit/02ad7c291907cad2fec47ff1621b5ece730a8b65))

## [1.8.0](https://github.com/d70-t/gridlook/compare/v1.7.0...v1.8.0) (2026-10-28)


### Features

* add gridlook-jupyter, a jupyter-server extension with an Open with Gridlook Lab plugin ([f916e68](https://github.com/d70-t/gridlook/commit/f916e6840bd84bd3c3fe08de2bcff7f2a0789b79))
* **lib:** open Kerchunk reference files ([36ebc77](https://github.com/d70-t/gridlook/commit/36ebc77ba8bbe3ec7c8c65eed065fd65a37dba4c))


### Bug Fixes

* **lib:** Delaunay Azimuthal creates less glitches ([2d82b32](https://github.com/d70-t/gridlook/commit/2d82b3240d9cfb5276b8ccfe679afba9e69d3670))
* **lib:** Fixed seam-issue for certain km-scale datasets ([8c4119c](https://github.com/d70-t/gridlook/commit/8c4119c00dc4df583d07eb9be0bced13bd80cf50))
* optimize curvilinear rendering with reusable texture-backed meshes and cached hover indexes ([5973ccb](https://github.com/d70-t/gridlook/commit/5973ccb1e3b6e7ee4a85938ebd3450918e1a8685))
* Show error when no Variable is visualizable instead of endless loading ([a1045c4](https://github.com/d70-t/gridlook/commit/a1045c434147328650f6fb422c9719fcc83276bb))
* **ui:** stop v-word-break from parsing dataset text as HTML ([38cacb8](https://github.com/d70-t/gridlook/commit/38cacb86c6d20000187625daeaa588b49d87d402))

## [1.7.0](https://github.com/d70-t/gridlook/compare/v1.6.1...v1.7.0) (2026-10-21)


### Features

### Features

* Added Basemaps (Versatiles and OpenStreetMaps) to replace old Land/Sea-Masks ([6370a99](https://github.com/d70-t/gridlook/commit/6370a990140b7dc9b8461e251cbd5781ce5bb50c))
* **lib:** opacity-slider for the data layer ([4f83341](https://github.com/d70-t/gridlook/commit/4f83341946eb1661deaf62961ed2258e4e1d8721))
* **ui:** convenience features for data input and catalogs  ([044220e](https://github.com/d70-t/gridlook/commit/044220e1acd68026c56d4d327dac4a9daa35791b)) (#239)
* **ui:** split "Data Information"-Panel into two tabs for a better overview ([b33fe04](https://github.com/d70-t/gridlook/commit/b33fe0435c838d6e3895165216e61abfb8cd7765))


### Bug Fixes

* **lib:** fixed several visualization issues concerning the `as image layer`-Functionality ([3fede4e](https://github.com/d70-t/gridlook/commit/3fede4ea480b8e8f14a6eedd4282b7f911948e9a))
* **lib:** URL has all layer options now ([016a364](https://github.com/d70-t/gridlook/commit/016a3646e7085234eb453002a504f752489e6f62)) (#218)
* Snapshots no longer appear too bright ([9cdc927](https://github.com/d70-t/gridlook/commit/9cdc927b222b9bfe16577254c9323fb0b126e001))
* **ui:** Info-panel does not refresh anymore when only dimension has been updated ([8060d75](https://github.com/d70-t/gridlook/commit/8060d753bc7051d81a957518e39ce04ea23638e4))

## [1.6.1](https://github.com/d70-t/gridlook/compare/v1.6.0...v1.6.1) (2026-09-21)


### Bug Fixes

* **lib:** fixed `Object is not disposable.` for Volume rendering on Safari Browsers ([4b028b5](https://github.com/d70-t/gridlook/commit/4b028b587655dc9a872f0b52d6ba34a2e40fc168))

## [1.6.0](https://github.com/d70-t/gridlook/compare/v1.5.0...v1.6.0) (2026-09-18)


### Features

* added distance scale ([605689b](https://github.com/d70-t/gridlook/commit/605689b070ead8de0f7a865c9062a26cf9446fed)) (#8)
* volume rendering as a layer ([a8e2241](https://github.com/d70-t/gridlook/commit/a8e2241580668969cef9e822da147871a7b7424d))
* local zarr support ([eccbc49](https://github.com/d70-t/gridlook/commit/eccbc4924bf5c2c83e26e2c9dd42253a0dd484e5)) (#219)
* Play button for other dimensions than time ([31e42cc](https://github.com/d70-t/gridlook/commit/31e42ccf0d16d62e3542ae8cd5f5a9875adb16ab))
* support multidimensional streamline fields ([8c9d364](https://github.com/d70-t/gridlook/commit/8c9d36485480d4297bc332d069c891f4e1e7cf2a)) (#202)
* UGRID support ([3b4d197](https://github.com/d70-t/gridlook/commit/3b4d19788f553c6ea4a469e65d697621fc038cb1)) (#170)
* **lib:** recognize volume axes from coordinate metadata ([39e7566](https://github.com/d70-t/gridlook/commit/39e7566656edc712f08b0c37b0e1a35bc3f77f80))

### Bug Fixes

* camera zoom gets closer to the surface now ([4b0c5ac](https://github.com/d70-t/gridlook/commit/4b0c5acda6de4e9fdcd723bf82fbba8eb3f267ef))
* fixed wrong decoding of float time values ([bf31527](https://github.com/d70-t/gridlook/commit/bf31527481065d2dafbd530cf8b275a35f5bc2de)) (#209)
* healpix level 13 works with chrome now ([62db9b6](https://github.com/d70-t/gridlook/commit/62db9b61c1c0eb4f4640a8b4edb695e54ce25f4a)) (#197)
* **lib:** fix error message and name the codec when a dataset cannot be decoded ([b0244c5](https://github.com/d70-t/gridlook/commit/b0244c5b2b6520695311629bb21379663e74228b))
* **ui:** Layer and Colormap-Selects have readable texts in dark mode again ([4df68c5](https://github.com/d70-t/gridlook/commit/4df68c5aed0dc0d17caffddd036d3917fe27173a))
* zoom-level in URL gets updated on closest position again ([a79dc82](https://github.com/d70-t/gridlook/commit/a79dc82ddca94f39fd3a6209c25427b6c3951eb5))

## [1.5.0](https://github.com/d70-t/gridlook/compare/v1.4.1...v1.5.0) (2026-09-09)


### Features

* local NetCDF-Support ([dc2ce3d](https://github.com/d70-t/gridlook/commit/dc2ce3db77f24830a21c427e19d53d2a86b82da9))
* add loco support for live datasets ([#198](https://github.com/d70-t/gridlook/issues/198)) ([56b1942](https://github.com/d70-t/gridlook/commit/56b1942036a4c099da9f3a9797103a5e0616dc62))
* hide formula terms coordinates from selection ([7c69842](https://github.com/d70-t/gridlook/commit/7c69842e8bf613485f6fbcf538cfd9d5c65b0127))
* added logbins codec ([07c181a](https://github.com/d70-t/gridlook/commit/07c181af2afa595d48893a7c6ae5915e0cac00e7))
* added experimental gribscan codec ([12a438d](https://github.com/d70-t/gridlook/commit/12a438d40df3d6fcf43f475dadba6bd649f3a4d4))
* support ellipsoidal healpix ([45dd830](https://github.com/d70-t/gridlook/commit/45dd830384e2d18cf43f4aac346c76a0cae83f87))
* **ui:** added group attributes for sub groups ([c1cfbe6](https://github.com/d70-t/gridlook/commit/c1cfbe6fc120c7937b604065f180de39386517e6))
* **ui:** camera is now stored as x y and z ([7df88b6](https://github.com/d70-t/gridlook/commit/7df88b6adb51e47ede607387559f05cad9f6e841))

### Bug Fixes

* **ui:** resolve colormap swatches against the app base URL ([2fcbf7f](https://github.com/d70-t/gridlook/commit/2fcbf7f023e5af0919b4f9a452bb8d1f0592054e))
* **ui:** Toasts are above other UI-Elements again ([05eafcc](https://github.com/d70-t/gridlook/commit/05eafcc43d3ad145ac048320c67e011e6f2f7ba1))

## [1.4.1](https://github.com/d70-t/gridlook/compare/v1.4.0...v1.4.1) (2026-07-14)


### Bug Fixes

* fixed Lon 0 to 360 geotiffs with masks ([cfe8ac8](https://github.com/d70-t/gridlook/commit/cfe8ac83490d481c2534a1c1ad7be63de6b2903d))

## [1.4.0](https://github.com/d70-t/gridlook/compare/v1.3.0...v1.4.0) (2026-07-14)


### Features

* added texture/layer-feature: Import your own PNGs/JPEGs and (WGS84)-Geotiffs into Gridlook ([5b997de](https://github.com/d70-t/gridlook/commit/5b997dee2c9c0a890cd82880b1ea41bd44fcd115))
* **ui** moved Dataset Info button to the title ([bd2e822](https://github.com/d70-t/gridlook/commit/bd2e822582f77b743a81d551b25ee184bd69e06b))
* **ui** replaced turbo by viridis as default colormap ([ed7a016](https://github.com/d70-t/gridlook/commit/ed7a0167ec8fc374ffe114a95c461f15b63ffdfa))
* **ui:** added 15deg lat/lon grid and 10m coastlines ([4685917](https://github.com/d70-t/gridlook/commit/4685917a629f093c78f534e1d93ca9a48c98cb37))
* **ui:** Dataset info shows groups in dropdowns now ([f966413](https://github.com/d70-t/gridlook/commit/f96641315039f2609058ef5984ca1d1f99eec752))

## [1.3.0](https://github.com/d70-t/gridlook/compare/v1.2.0...v1.3.0) (2026-06-15)


### Features

* added hide high button ([e9002a1](https://github.com/d70-t/gridlook/commit/e9002a15efc3c8cf9922188d9ea2d14e40854538))
* support for icechunk-groups as datasets ([511b192](https://github.com/d70-t/gridlook/commit/511b192a63d7a252cd4fc484eacb55a9319eb36d))
* support for pcodec ([45a7ab8](https://github.com/d70-t/gridlook/commit/45a7ab84821620a1490c9bbd2671bb6b13cd1c63))
* detect the grid type from the zarr dggs convention (Currently only Healpix) ([633a442](https://github.com/d70-t/gridlook/commit/633a442ffa854c2324a5f9eb70c523db612019af))

### Bug Fixes

* **lib:** better dataset recognition for Curvilinear and Regular Datasets ([43b5708](https://github.com/d70-t/gridlook/commit/43b570888461f20b191960fefbd9d7dc13870551))
* **lib:** fixed EPSG3857 if spatial_ref is a coordinate ([2cf5790](https://github.com/d70-t/gridlook/commit/2cf5790ee8de2bd1311118f70a958ec13cb3e369))

## [1.2.0](https://github.com/d70-t/gridlook/compare/v1.1.0...v1.2.0) (2026-06-08)


### Features

* **lib:** added EPSG 3857-support ([0037dcf](https://github.com/d70-t/gridlook/commit/0037dcf3b538ac452848e438db7d632e0839917d))
* **lib:** support for groups ([46393d1](https://github.com/d70-t/gridlook/commit/46393d1810ae6c2bc413fafa9043349f1d1514e3))


### Bug Fixes

* **lib:** added handling of add_offset and scale_factor. ([cdfaaa1](https://github.com/d70-t/gridlook/commit/cdfaaa16a898d50b31d7dfa9eb75217940ea323b))
* **lib:** better wrapping for regional curvilinear datasets on flat projections ([6a53e9c](https://github.com/d70-t/gridlook/commit/6a53e9cffa2e62b93986b37bee2d211669e09b2f))
* **ui:** fixed hanging UI-bug when changing projection during rotation ([728c349](https://github.com/d70-t/gridlook/commit/728c34980c9c995d55f0a38c3990828336608d5d))

## [1.1.0](https://github.com/d70-t/gridlook/compare/v1.0.0...v1.1.0) (2026-06-01)


### Features

* **lib:** added fletcher32 codec ([1e50788](https://github.com/d70-t/gridlook/commit/1e507889f0ecb0498b7d42af264f087bd0495bda))
* **lib:** added icechunk support ([23adb98](https://github.com/d70-t/gridlook/commit/23adb98d94ae93c947933e288711541ed10ef32c))
* **ui:** add auto-contrast button to colormap ([0aa9225](https://github.com/d70-t/gridlook/commit/0aa9225479861900fff4a65c0ab9c7aea7dd73f5))
* **ui:** added play-button for time dimension ([a8b4cab](https://github.com/d70-t/gridlook/commit/a8b4cabb82d4fe7a8560d4f0c08e315a2a84fec7))
* **ui:** added QR-Codes to the about-pages for easy mobile access ([ea8208a](https://github.com/d70-t/gridlook/commit/ea8208ae45626a4b54478ec4edf8a7a09d996555))
* **ui:** data picker follows cursor and shows color ([4787ee6](https://github.com/d70-t/gridlook/commit/4787ee64939d2f90e3497924701fa6c81ef2c022))
* **ui:** made control sections collapsible ([86a0ab3](https://github.com/d70-t/gridlook/commit/86a0ab39b9b862529b430c3ef1f8d5a756d60975))


### Bug Fixes

* **lib:** Center-Based Alignment for Curvilinear Grids ([0a00e2f](https://github.com/d70-t/gridlook/commit/0a00e2f204a845febf3894e00c14d9744abd00c0))
* **lib:** fixed choppy edges on flat projections for still images ([3c93a4c](https://github.com/d70-t/gridlook/commit/3c93a4cbe88d12a8be53c5db51685d5283f464e1))
* **lib:** fixed disappearing Healpix-Globe when zooming out ([8ed27ca](https://github.com/d70-t/gridlook/commit/8ed27caddd52c14f2ab7ee4d6b5c714754515739))
* **lib:** fixed several healpix glitches ([0d3b957](https://github.com/d70-t/gridlook/commit/0d3b9574489a6a49e4f73555d309332786500abc))
* **lib:** improved snapshot-functionality ([7f9c3f3](https://github.com/d70-t/gridlook/commit/7f9c3f38f247d7555e1eb614a75fb4e842001b4b))
* **lib:** much faster regular grid ([251be1b](https://github.com/d70-t/gridlook/commit/251be1b3d7e90c7a4491c6704719e4e74137c263))
* **ui:** data picker works for 2D-projections on touch devices now ([c6ed6f3](https://github.com/d70-t/gridlook/commit/c6ed6f3b8017751ba05d9007e5af09111b571982))
* **ui:** better naming ([95c07c8](https://github.com/d70-t/gridlook/commit/95c07c82b6bb3e7d491ef97609ffad0135f56230))
* **ui:** better recognition of time dimension ([e52eb26](https://github.com/d70-t/gridlook/commit/e52eb263f576168337ddadb05a24ecc2dfa5c6c6))
* **ui:** data picker shows very low values correctly now ([9f4d810](https://github.com/d70-t/gridlook/commit/9f4d8104df4b22fcf8ad7d483b13b2f9a7697764))
* **ui:** Dataset info no longer executes unnecessary var-lookups, when consolidated metadata exists ([d3606b7](https://github.com/d70-t/gridlook/commit/d3606b73f58d1f312b722cce1c63ccd5c4b4589d))
* **ui:** invert is no longer enabled by default ([eaa9b57](https://github.com/d70-t/gridlook/commit/eaa9b571fbb6a72e2f76b12a244a470a14a82931))
* **ui:** prevent globe from disappearing when zooming out after switching projections ([c2e95b9](https://github.com/d70-t/gridlook/commit/c2e95b9904430696515afaa62c07a859930ea85d))
* **ui:** Fixed date-picker issues by replacing PrimeVue-Datepicker by vue-datepicker ([e22c127](https://github.com/d70-t/gridlook/commit/e22c1279c4ea4df397d502649ade3b19a7cce0a1))

## 1.0.0 (2026-04-30)


### Features

* **config:** added changelog for previous PRs ([e2eb2e8](https://github.com/d70-t/gridlook/commit/e2eb2e862046901f1db78df78d09f98a844727a1))
* **lib:** added functionality to make min-bound values transparent ([230d01e](https://github.com/d70-t/gridlook/commit/230d01efa66ef9ffc22f63c26cdf50cff2291ae2))
* **lib:** URL-Camerastate is now compressed via fflate. Backwards-compatibility is ensured ([2ee270d](https://github.com/d70-t/gridlook/commit/2ee270d94fc95a04b3d51576bd17ead469c539c3))
* **ui:** Added Catalog-Feature ([48c304a](https://github.com/d70-t/gridlook/commit/48c304af5c261d1391e6af3ea1f3c743edf92068))
* **ui:** added distraction free-mode controllable via URL ([a376c61](https://github.com/d70-t/gridlook/commit/a376c617a7275a220bf8c658de33d7aed72f4945))
* **ui:** added information for coordinates and dimensions into Dataset Info ([b4899bf](https://github.com/d70-t/gridlook/commit/b4899bf7e74e3effe9957f9cdea85dc2b6716a34))
* **ui:** added possibility to change resolution for snapshots ([c40d835](https://github.com/d70-t/gridlook/commit/c40d835b49059b83bf038f66396b257bd67efb50))
* **ui:** added QR-Code to the share button ([15fed7e](https://github.com/d70-t/gridlook/commit/15fed7eb9b444d397b582699231edda8d2273f14))


### Bug Fixes

* **lib:** fixed broken cellCoords for Healpix ([7d4464f](https://github.com/d70-t/gridlook/commit/7d4464f2ec13f49d4196a1e146777d965b80015e))
* **lib:** fixed broken dimension value information, when the value is a string ([3ea3c64](https://github.com/d70-t/gridlook/commit/3ea3c64782b5ad24ebc8cc1a9fe028f0658fc505))
* **lib:** fixed broken time info when time dimension is not at first pos ([0115aaa](https://github.com/d70-t/gridlook/commit/0115aaa4739154e18dbc9e23c6cf3b4bbe853d16))
* **lib:** fixed noisy filled values under windows ([9c52b38](https://github.com/d70-t/gridlook/commit/9c52b38056801137706724c6b02e0f01cb4a12c1))
* **lib:** fixed occasionally disappearing coastlines when zooming ([c63a62a](https://github.com/d70-t/gridlook/commit/c63a62a2b5e228cd6be216c81055290a87e2d334))
* **lib:** projections no longer disappear on certain zoom-levels ([b18d5c7](https://github.com/d70-t/gridlook/commit/b18d5c7845f0cecf26fa43f67353db86b978139c))
* **lib:** sharper and faster land/sea-mask ([e484f1f](https://github.com/d70-t/gridlook/commit/e484f1f918866ef13ef4698d5adc9b0a2d3fe936))
* **ui:** fixed hidden bottom control elements on mobile devices ([cb495eb](https://github.com/d70-t/gridlook/commit/cb495eb7d90689c6cd169c28e907891b24e1e9f7))
* **ui:** fixed name truncation for colormap selector in Chrome ([86f0156](https://github.com/d70-t/gridlook/commit/86f0156f16e1a330e3d99af14f3b2603f4203dab))
* **ui:** fixed prematurely cancelled inertia animation ([5a1daa2](https://github.com/d70-t/gridlook/commit/5a1daa2bc383b26ab7bc58f36463096b424c1369))
* **ui:** graticules and coastlines are now visible even when mask is enabled ([5ea1526](https://github.com/d70-t/gridlook/commit/5ea15265bf863ebce10cdac0fe22ee2e60398b56))

## Pre-Versioning Changelog

For the period covered below, this changelog was organized in a conventional-commit-inspired format, inferred from merge request and pull request titles rather than commit messages.

Because the project did not use version tags yet, entries were grouped by month instead of release version. Category assignments were approximate when a PR title spanned more than one conventional-commit type.

## 2026-03

### Features

- [#111](https://github.com/d70-t/gridlook/pull/111) Presenter Mode
- [#105](https://github.com/d70-t/gridlook/pull/105) Hover Values
- [#103](https://github.com/d70-t/gridlook/pull/103) Hyperglobe-Support and License
- [#102](https://github.com/d70-t/gridlook/pull/102) Redesign
- [#101](https://github.com/d70-t/gridlook/pull/101) Info Panel improvement and more data compatibility
- [#100](https://github.com/d70-t/gridlook/pull/100) Distribution Plot and Ranged Sliders

### Fixes

- [#104](https://github.com/d70-t/gridlook/pull/104) Moved CoastLine/GeoJson-Calculation into WebGL

## 2026-02

### Features

- [#98](https://github.com/d70-t/gridlook/pull/98) Support for Zarr V3
- [#97](https://github.com/d70-t/gridlook/pull/97) Posterization and Histogram
- [#93](https://github.com/d70-t/gridlook/pull/93) Added way to switch between rendering methods, if grid type allows it

### Fixes

- [#99](https://github.com/d70-t/gridlook/pull/99) Better Grid-Compatibility
- [#96](https://github.com/d70-t/gridlook/pull/96) Fixed Projections

## 2026-01

### Features

- [#92](https://github.com/d70-t/gridlook/pull/92) Info panel
- [#91](https://github.com/d70-t/gridlook/pull/91) Share button
- [#89](https://github.com/d70-t/gridlook/pull/89) Datetime Picker
- [#86](https://github.com/d70-t/gridlook/pull/86) Time handling
- [#85](https://github.com/d70-t/gridlook/pull/85) Open new dataset -> Modal
- [#84](https://github.com/d70-t/gridlook/pull/84) Inertia
- [#80](https://github.com/d70-t/gridlook/pull/80) Added Data Input Form
- [#88](https://github.com/d70-t/gridlook/pull/88) Caching

### Fixes

- [#81](https://github.com/d70-t/gridlook/pull/81) Refactoring and smaller bug fixes

## 2025-12

### Features

- [#75](https://github.com/d70-t/gridlook/pull/75) Rotation on flat projections
- [#74](https://github.com/d70-t/gridlook/pull/74) Added Projections
- [#72](https://github.com/d70-t/gridlook/pull/72) Added Debug-Panel
- [#70](https://github.com/d70-t/gridlook/pull/70) Implemented varying Dimensions

### Fixes

- [#69](https://github.com/d70-t/gridlook/pull/69) Updated Controls

## 2025-11

### Features

- [#68](https://github.com/d70-t/gridlook/pull/68) Curvilinear grid
- [#67](https://github.com/d70-t/gridlook/pull/67) Optional time
- [#62](https://github.com/d70-t/gridlook/pull/62) Irregular Grid changes
- [#61](https://github.com/d70-t/gridlook/pull/61) Gaussian reduced
- [#59](https://github.com/d70-t/gridlook/pull/59) Shuffle Codec
- [#53](https://github.com/d70-t/gridlook/pull/53) Dimension sliders
- [#50](https://github.com/d70-t/gridlook/pull/50) Land sea mask

### Fixes

- [#66](https://github.com/d70-t/gridlook/pull/66) Missing values
- [#52](https://github.com/d70-t/gridlook/pull/52) Error logging: write errors to console, including traceback

## 2025-10

### Features

- [#48](https://github.com/d70-t/gridlook/pull/48) Added About Modal

## 2025-07

### Fixes

- [#39](https://github.com/d70-t/gridlook/pull/39) Regular Grid fixes

## 2025-06

### Features

- [#33](https://github.com/d70-t/gridlook/pull/33) Irregular grid

## 2025-05

### Features

- [#28](https://github.com/d70-t/gridlook/pull/28) Responsive design
- [#23](https://github.com/d70-t/gridlook/pull/23) Regular grid
- [#22](https://github.com/d70-t/gridlook/pull/22) Include standard name
- [#20](https://github.com/d70-t/gridlook/pull/20) Add very simple dark theme support
- [#17](https://github.com/d70-t/gridlook/pull/17) Include standard_name
- [#15](https://github.com/d70-t/gridlook/pull/15) On the fly index
- [#14](https://github.com/d70-t/gridlook/pull/14) Healpix par
- [#12](https://github.com/d70-t/gridlook/pull/12) Healpix
- [#10](https://github.com/d70-t/gridlook/pull/10) Zarrita

### Fixes

- [#30](https://github.com/d70-t/gridlook/pull/30) The responsive-PR introduced some annoying border-shadows
- [#26](https://github.com/d70-t/gridlook/pull/26) CRS detection: allow differently named crs variables
- [#16](https://github.com/d70-t/gridlook/pull/16) be more forgiving when detecting healpix crs

## 2024-08

### Features

- !4 Rotating Earth

## 2022-05

### Features

- !1 Visible defaults
