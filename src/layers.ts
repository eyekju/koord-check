import L from 'leaflet';

const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende';
const SWISSTOPO = '© <a href="https://www.swisstopo.admin.ch">swisstopo</a>';

interface Def { name: string; url: string; max: number; attribution: string; sub?: string }

export const LAYERS: Def[] = [
  { name: 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19, attribution: OSM },
  {
    name: 'OpenTopoMap', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', max: 17, sub: 'abc',
    attribution: `${OSM}, SRTM | Darstellung: © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
  },
  {
    name: 'Landeskarte Schweiz', max: 19,
    url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg',
    attribution: SWISSTOPO,
  },
  {
    name: 'Luftbild Schweiz', max: 20,
    url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
    attribution: SWISSTOPO,
  },
  {
    name: 'CyclOSM', url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', max: 20, sub: 'abc',
    attribution: `${OSM} | Darstellung: <a href="https://www.cyclosm.org">CyclOSM</a>, gehostet von <a href="https://openstreetmap.fr">OSM France</a>`,
  },
];

/** maxNativeZoom lässt Leaflet darüber hinaus vergrössern, statt leere Kacheln zu zeigen. */
export const tileLayer = (d: Def): L.TileLayer =>
  L.tileLayer(d.url, { maxZoom: 21, maxNativeZoom: d.max, attribution: d.attribution, subdomains: d.sub ?? 'abc' });
