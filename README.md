# energystuff

## When to heat

`heating/index.html` is a stand-alone page that tells you, hour by hour, when to heat the house harder and when to hold off in the Netherlands. It uses:

- Dutch dynamic electricity (hourly) and gas (daily) prices, incl. VAT (EnergyZero, no key needed), or your own fixed contract prices
- a wind, sun and temperature forecast (Open-Meteo, no key needed), turned into a rough renewable-share estimate
- optionally, live CO₂ data from Electricity Maps: paste your own free API key in the page; it is stored only in your browser

It compares the cost of a kWh of heat from a heat pump, electric heaters and a gas boiler, and for a hybrid heat pump it tells you which source to run each hour. An appliances section marks peak electricity hours to avoid and gives the cheapest start time (and saving) for the dishwasher, washing machine, tumble dryer and EV charging.

Open the file in any browser. With GitHub Pages enabled on `main`, it is served at `/heating/`.
