const express = require('express');
const axios = require('axios');
const { cacheMiddleware } = require('../middleware/cache');

const router = express.Router();

router.get('/search', cacheMiddleware('geocode', 3600), async (req, res) => {
    try {
        const { q, limit = 5 } = req.query;

        if (!q) {
            return res.status(400).json({ error: 'Search query required' });
        }

        try {
            const response = await axios.get('https://nominatim.openstreetmap.org/search', {
                params: {
                    q,
                    format: 'json',
                    limit: parseInt(limit),
                    addressdetails: 1
                },
                timeout: 8000,
                headers: {
                    'User-Agent': 'WarInfo-CrisisMonitor/1.0 (https://github.com/himanshuT7-dev/War-Info)'
                }
            });

            if (Array.isArray(response.data) && response.data.length > 0) {
                const results = response.data.map(place => ({
                    name: place.display_name,
                    lat: parseFloat(place.lat),
                    lon: parseFloat(place.lon),
                    type: place.type,
                    address: place.address || {}
                }));
                return res.sendCached(results);
            }
        } catch (nominatimErr) {
            console.warn('[Geocode] Nominatim failed, trying Photon fallback:', nominatimErr.message);
        }

        // Fallback to Photon (OpenStreetMap-based, friendlier to cloud IPs)
        const photonResp = await axios.get('https://photon.komoot.io/api/', {
            params: { q, limit: parseInt(limit) },
            timeout: 8000,
            headers: { 'User-Agent': 'WarInfo-CrisisMonitor/1.0' }
        });

        if (photonResp.data?.features?.length) {
            const results = photonResp.data.features.map(f => {
                const p = f.properties || {};
                const [lon, lat] = f.geometry?.coordinates || [0, 0];
                const parts = [p.name, p.city || p.state, p.country].filter(Boolean);
                return {
                    name: parts.join(', ') || q,
                    lat: parseFloat(lat),
                    lon: parseFloat(lon),
                    type: p.osm_value || p.type || 'place',
                    address: {
                        city: p.city,
                        state: p.state,
                        country: p.country
                    }
                };
            });
            return res.sendCached(results);
        }

        return res.sendWithFallback([]);
    } catch (error) {
        console.error('[Geocode] Error:', error.message);
        return res.sendFallback();
    }
});

module.exports = router;
