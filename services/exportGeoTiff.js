import { writeArrayBuffer } from 'geotiff';
import { getGeoTiffCoordsWGS84 } from './geoUtils.js';

const buildWgs84GeoTiffExport = async (terrainData, center, timestamp) => {
    const { width, height, heightMap } = terrainData;
    // (placed by the map's own bounds, which are exact (services/mapFrame.js) and follow a tile's crop: placed from the
    // picked centre and the pixel count taken as metres, every tile of a map of several got the same spot, the whole
    // map of several tiles sat on its anchor tile, and any map not at 1 m per pixel came out the wrong size (review
    // 2026-11-30). A turned map's bounds are the box round it: no north-up placing fits it, the centre is used as before)
    const b = terrainData.bounds;
    const byBounds = b && !(b.angle && b.frame) && [b.north, b.south, b.east, b.west].every(Number.isFinite) && b.east > b.west && b.north > b.south;
    const coords = byBounds
        ? { topLeftLng: b.west, topLeftLat: b.north, pixelSizeLng: (b.east - b.west) / width, pixelSizeLat: (b.south - b.north) / height }
        : getGeoTiffCoordsWGS84(center.lat, center.lng, width, height);

    const metadata = {
        height,
        width,
        ModelPixelScale: [coords.pixelSizeLng, -coords.pixelSizeLat, 0],
        ModelTiepoint: [0, 0, 0, coords.topLeftLng, coords.topLeftLat, 0],
        GeographicTypeGeoKey: 4326,
        GTModelTypeGeoKey: 2,
        GTRasterTypeGeoKey: 1
    };

    const arrayBuffer = await writeArrayBuffer(heightMap, metadata);

    return {
        blob: new Blob([arrayBuffer], { type: 'image/tiff' }),
        filename: `Heightmap_WGS84_${timestamp}.tif`
    };
};


export const exportGeoTiff = async (
    terrainData,
    center,
    { part = false } = {}
) => {
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    
    // (the source file as it came: only for the whole map, never as one tile's file)
    if (terrainData.sourceGeoTiffs && !part) {
        const { arrayBuffers, source } = terrainData.sourceGeoTiffs;
        
        if (arrayBuffers.length === 1) {
            return {
                blob: new Blob([arrayBuffers[0]], { type: 'image/tiff' }),
                filename: `${source.toUpperCase()}_${timestamp}.tif`
            };
        }
    }

    return buildWgs84GeoTiffExport(terrainData, center, timestamp);
};
