# energystuff

## When to heat

`heating/index.html` is a stand-alone page that tells you, hour by hour, when to heat the house harder and when to hold off in the Netherlands. It uses:

- Dutch day-ahead electricity prices, incl. VAT (EnergyZero, no key needed)
- a wind, sun and temperature forecast (Open-Meteo, no key needed), turned into a rough renewable-share estimate
- optionally, live CO₂ data from Electricity Maps: paste your own free API key in the page; it is stored only in your browser

Open the file in any browser. With GitHub Pages enabled on `main`, it is served at `/heating/`.
