function localName(element) {
    return String(element.localName || element.nodeName.split(':').pop()).toLowerCase();
}

function descendants(parent, name) {
    return Array.from(parent.getElementsByTagName('*')).filter(element => localName(element) === name);
}

function readCoordinatePoints(parent, tagName) {
    return descendants(parent, tagName).map(element => {
        const latText = element.getAttribute('lat');
        const lonText = element.getAttribute('lon');
        if (latText === null || lonText === null || latText.trim() === '' || lonText.trim() === '') return null;
        const lat = Number(latText);
        const lon = Number(lonText);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) return null;
        return { lat, lon };
    }).filter(Boolean);
}

export function parseGpxRoute(xmlText) {
    if (typeof DOMParser === 'undefined') return null;
    const xml = new DOMParser().parseFromString(String(xmlText), 'application/xml');
    const root = xml.documentElement;
    if (!root || localName(root) !== 'gpx') return null;

    for (const route of descendants(xml, 'rte')) {
        const points = readCoordinatePoints(route, 'rtept');
        if (points.length) return points;
    }

    for (const track of descendants(xml, 'trk')) {
        const segments = descendants(track, 'trkseg')
            .map(segment => readCoordinatePoints(segment, 'trkpt'))
            .filter(points => points.length);
        if (segments.length) return segments.sort((a, b) => b.length - a.length)[0];
    }

    const waypoints = Array.from(root.children)
        .filter(element => localName(element) === 'wpt')
        .map(element => {
            const latText = element.getAttribute('lat');
            const lonText = element.getAttribute('lon');
            if (latText === null || lonText === null || latText.trim() === '' || lonText.trim() === '') return null;
            const lat = Number(latText);
            const lon = Number(lonText);
            if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) return null;
            return { lat, lon };
        })
        .filter(Boolean);
    return waypoints.length ? waypoints : null;
}

export function createGpxRouteXml(points, name = 'Wind Navigator') {
    if (!Array.isArray(points) || points.length === 0) throw new Error('No route points to export.');
    const escapeXml = value => String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
    })[character]);
    const routeName = escapeXml(name || 'Wind Navigator');
    const routePoints = points.map((point, index) => {
        const lat = Number(point?.lat);
        const lon = Number(point?.lon);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
            throw new Error('Invalid route coordinates.');
        }
        return '    <rtept lat="' + lat.toFixed(7) + '" lon="' + lon.toFixed(7) + '"><name>WP ' + (index + 1) + '</name></rtept>';
    });
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="Wind Navigator" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
        '  <metadata>',
        '    <name>' + routeName + '</name>',
        '    <time>' + new Date().toISOString() + '</time>',
        '  </metadata>',
        '  <rte>',
        '    <name>' + routeName + '</name>',
        ...routePoints,
        '  </rte>',
        '</gpx>',
        '',
    ].join('\n');
}
