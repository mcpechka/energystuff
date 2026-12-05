# energystuff

## When to heat

`heating/index.html` is a stand-alone page that tells you, hour by hour, when to heat the house harder and when to hold off. It covers the Netherlands, Belgium, Germany, Luxembourg, France, Austria, Switzerland, Denmark, southern Norway and Sweden, Poland, Czechia, Hungary, Slovenia and northern Italy. It uses:

- Dutch dynamic electricity (hourly) and gas (daily) prices, incl. VAT (EnergyZero, no key needed), or your own fixed contract prices
- for other countries: the day-ahead market price of their bidding zone (Energy-Charts by Fraunhofer ISE, no key needed), plus your taxes and fees and the country's VAT; gas there is your own price
- a wind, sun and temperature forecast (Open-Meteo, no key needed), turned into a rough renewable-share estimate
- optionally, live CO₂ data from Electricity Maps: paste your own free API key in the page; it is stored only in your browser

It compares the cost of a kWh of heat from a heat pump, electric heaters and a gas boiler, and for a hybrid heat pump it tells you which source to run each hour. An appliances section marks peak electricity hours to avoid and gives the cheapest start time (and saving) for 15 common appliances you can pick from, plus any you add yourself.

Open the file in any browser. With GitHub Pages enabled on `main`, it is served at `/heating/`.

Energy-Charts does not allow browser requests from other sites, so `.github/workflows/prices.yml` fetches all zones every two hours (`.github/scripts/fetch_prices.py`) and stores them on the `prices` branch, which the page reads via raw.githubusercontent.com.

Appliance look-up: type an appliance or model number and an AI with web search finds its energy use per run, run time and whether it can run at night, with sources. Choose Claude (Anthropic), ChatGPT (OpenAI Responses API), Gemini (Google Search grounding) or OpenRouter (any model it offers) in the settings panel; you can change the model. It runs in the browser with your own API key, kept only in that browser.

Tests: `node heating/test/verify.js` (needs Playwright with Chromium; all network calls are mocked). The look-up tests also need `npm i @anthropic-ai/sdk esbuild` in the directory you run from; without them they are skipped.
