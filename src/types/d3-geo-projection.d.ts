declare module "d3-geo-projection" {
  import { GeoProjection } from "d3-geo";

  export function geoCylindricalEqualArea(): GeoProjection;
  export function geoMollweide(): GeoProjection;
  export function geoRobinson(): GeoProjection;
}
