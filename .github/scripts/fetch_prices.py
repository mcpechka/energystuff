"""Fetch day-ahead electricity prices per bidding zone from Energy-Charts
(Fraunhofer ISE, CC BY 4.0) and write one small JSON file per zone.

Energy-Charts does not allow browser requests from other sites (CORS), so the
heating page reads these files instead. Run: python3 fetch_prices.py OUTDIR
"""
import json, sys, time, urllib.request, urllib.error
from datetime import date, datetime, timedelta, timezone

ZONES = ["BE", "DE-LU", "FR", "AT", "CH", "DK1", "DK2", "NO2", "SE4",
         "PL", "CZ", "HU", "SI", "IT-North", "NL"]
API = "https://api.energy-charts.info/price?bzn={z}&start={a}&end={b}"


def fetch(zone, a, b, tries=5):
    url = API.format(z=zone, a=a, b=b)
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "energystuff-price-cache"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 and n < tries - 1:
                wait = int(e.headers.get("Retry-After") or 0) or 20 * (n + 1)
                print(f"{zone}: rate limited, waiting {wait}s", flush=True)
                time.sleep(wait)
                continue
            raise


def hourly(d):
    """Average 15-minute (or hourly) prices per hour, EUR/MWh."""
    sums, counts = {}, {}
    for t, p in zip(d.get("unix_seconds", []), d.get("price", [])):
        if p is None:
            continue
        h = t // 3600 * 3600
        sums[h] = sums.get(h, 0.0) + p
        counts[h] = counts.get(h, 0) + 1
    return [[h, round(sums[h] / counts[h], 3)] for h in sorted(sums)]


def main(out):
    today = date.today()
    a, b = today - timedelta(days=1), today + timedelta(days=2)
    failed = []
    for z in ZONES:
        try:
            hours = hourly(fetch(z, a.isoformat(), b.isoformat()))
            if not hours:
                raise ValueError("no prices")
            doc = {"bzn": z, "unit": "EUR/MWh",
                   "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                   "source": "Energy-Charts (Fraunhofer ISE), CC BY 4.0",
                   "hours": hours}
            with open(f"{out}/{z}.json", "w") as f:
                json.dump(doc, f, separators=(",", ":"))
            print(f"{z}: {len(hours)} hours, last {datetime.fromtimestamp(hours[-1][0], timezone.utc):%Y-%m-%d %H:%M} UTC", flush=True)
        except Exception as e:  # keep the previous file for this zone
            failed.append(z)
            print(f"{z}: FAILED {e}", flush=True)
        time.sleep(4)
    if len(failed) == len(ZONES):
        sys.exit("all zones failed")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
