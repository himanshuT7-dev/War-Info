const express = require('express');
const axios = require('axios');
const { cacheMiddleware } = require('../middleware/cache');

const router = express.Router();

router.get('/states', cacheMiddleware('flights', 60), async (req, res) => {
    try {
        const { lamin, lomin, lamax, lomax } = req.query;

        let url = 'https://opensky-network.org/api/states/all';
        const params = {};

        if (lamin && lomin && lamax && lomax) {
            params.lamin = parseFloat(lamin);
            params.lomin = parseFloat(lomin);
            params.lamax = parseFloat(lamax);
            params.lomax = parseFloat(lomax);
        }

        const latSpan = params.lamax && params.lamin ? params.lamax - params.lamin : 0;
        const lonSpan = params.lomax && params.lomin ? params.lomax - params.lomin : 0;
        const isGlobal = latSpan >= 100 || lonSpan >= 300;

        // Primary: OpenSky public API (5 req/min unauthenticated, can throttle cloud IPs)
        try {
            const response = await axios.get(url, {
                params,
                timeout: 8000,
                headers: {
                    'User-Agent': 'WarInfo-CrisisMonitor/1.0 (humanitarian)',
                    'Accept': 'application/json'
                }
            });

            if (response.data && response.data.states) {
                const aircraft = response.data.states.map(s => ({
                    icao24: s[0],
                    callsign: (s[1] || '').trim(),
                    originCountry: s[2],
                    longitude: s[5],
                    latitude: s[6],
                    altitude: s[7] || s[13],
                    onGround: s[8],
                    velocity: s[9],
                    heading: s[10],
                    verticalRate: s[11],
                    squawk: s[14]
                })).filter(a => a.latitude && a.longitude);

                // Cap aircraft for global/worldwide bounds to avoid lag (OpenSky returns thousands)
                const capped = isGlobal ? aircraft.slice(0, 30) : aircraft;
                return res.sendCached(capped);
            }
        } catch (openSkyErr) {
            console.warn('[OpenSky] Failed, trying adsb.fi fallback:', openSkyErr.message);
        }

        // Fallback: adsb.fi open ADS-B API (works reliably from cloud hosts)
        const centerLat = params.lamin !== undefined && params.lamax !== undefined
            ? (params.lamin + params.lamax) / 2
            : 48.0;
        const centerLon = params.lomin !== undefined && params.lomax !== undefined
            ? (params.lomin + params.lomax) / 2
            : 31.0;
        const distNm = isGlobal ? 250 : Math.min(250, Math.max(50, Math.round(Math.max(latSpan, lonSpan) * 35)));

        const fallbackResp = await axios.get(
            `https://opendata.adsb.fi/api/v2/lat/${centerLat.toFixed(2)}/lon/${centerLon.toFixed(2)}/dist/${distNm}`,
            {
                timeout: 10000,
                headers: { 'User-Agent': 'WarInfo-CrisisMonitor/1.0 (humanitarian)' }
            }
        );

        if (fallbackResp.data?.aircraft) {
            const aircraft = fallbackResp.data.aircraft
                .filter(a => a.lat && a.lon)
                .map(a => ({
                    icao24: a.hex,
                    callsign: (a.flight || '').trim(),
                    originCountry: a.r || a.t || 'Unknown',
                    longitude: a.lon,
                    latitude: a.lat,
                    altitude: a.alt_baro === 'ground' ? 0 : (a.alt_baro ? a.alt_baro * 0.3048 : null),
                    onGround: a.alt_baro === 'ground',
                    velocity: a.gs ? a.gs * 0.514444 : null,
                    heading: a.track ?? null,
                    verticalRate: a.baro_rate ? a.baro_rate * 0.00508 : null,
                    squawk: a.squawk || null
                }));

            const capped = isGlobal ? aircraft.slice(0, 30) : aircraft.slice(0, 150);
            return res.sendCached(capped);
        }

        return res.sendWithFallback(null);
    } catch (error) {
        console.error('[OpenSky] Fetch error:', error.message);
        return res.sendFallback();
    }
});

module.exports = router;
