// Runtime configuration for OSINT HUD.
// Security note: Restrict your Mapbox public token by allowed URLs/referrers
// in your Mapbox account dashboard (https://account.mapbox.com/access-tokens/).
window.OSINT_CONFIG = {
  // Put your own Mapbox public token here.
  mapboxToken: '',
  defaultStyle: 'satellite',
  defaultCenter: [20, 15],
  defaultZoom: 2,
  liveWire: {
    enabled: true,
    endpoint: 'https://api.gdeltproject.org/api/v2/doc/doc',
    timeoutMs: 8000,
    maxRecords: 18,
    timespan: '48h',
    autoRefreshMs: 5 * 60 * 1000, // 5 minutes
    queries: {
      all: '(Hormuz OR Iran OR Lebanon OR Ukraine OR Sudan OR Nigeria OR Sahel OR Myanmar OR Taiwan) sourcelang:english',
      mideast: '(Iran OR Israel OR Hormuz OR Lebanon OR Hezbollah OR Houthi) sourcelang:english',
      ukraine: '(Ukraine OR Russia OR Kremlin OR Donetsk OR Kramatorsk) sourcelang:english',
      africa: '(Nigeria OR ISWAP OR "Boko Haram" OR Sahel OR JNIM OR Sudan OR Kordofan) sourcelang:english',
      asia: '(Taiwan OR "South China Sea" OR Myanmar OR Korea) sourcelang:english',
      americas: '(Venezuela OR Maduro OR Mexico cartel OR Cuba) sourcelang:english',
    },
  },
  // Optional: If you obtain an approved ReliefWeb API v2 appname, set it here.
  reliefWebAppName: '',
};
