
import os
import re
import time

import requests
from flask import Flask, jsonify, render_template

app = Flask(__name__)
from flask import Flask

app = Flask(__name__)

@app.route("/")
def home():
    return "Application is running!"

@app.route("/health")
def health():
    return {"status": "ok"}, 200
# Paste your payment/donation link here,
# or set the DONATION_URL environment variable.
DONATION_URL = os.environ.get("DONATION_URL", "")

# International reference rates
INTL_URL = "https://open.er-api.com/v6/latest/USD"
INTL_TTL = 30 * 60

# Iranian open-market rates
TGJU_URL = "https://call1.tgju.org/ajax.json"
TGJU_TTL = 5 * 60

# code -> (key in the feed, units the quoted price is for)
TGJU_CURRENCIES = {
    "USD": ("price_dollar_rl", 1),
    "EUR": ("price_eur", 1),
    "AED": ("price_aed", 1),
    "GBP": ("price_gbp", 1),
    "TRY": ("price_try", 1),
    "CHF": ("price_chf", 1),
    "CNY": ("price_cny", 1),
    "JPY": ("price_jpy", 100),
    "KRW": ("price_krw", 1),
    "CAD": ("price_cad", 1),
    "AUD": ("price_aud", 1),
    "NZD": ("price_nzd", 1),
}

HEADERS = {
    "User-Agent": "currency-check/1.0",
    "Accept": "application/json"
}

MAX_BYTES = 5_000_000

_DIGITS = str.maketrans(
    "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩",
    "01234567890123456789"
)

_INT = re.compile(r"[0-9]{1,15}")


def fetch_json(url):
    response = requests.get(
        url,
        headers=HEADERS,
        timeout=8
    )

    response.raise_for_status()

    if len(response.content) > MAX_BYTES:
        raise ValueError("response too large")

    return response.json()


def fetch_intl():
    payload = fetch_json(INTL_URL)

    if payload.get("result") != "success":
        raise ValueError("API did not return success")

    return {
        "rates": payload["rates"],
        "updated": payload.get("time_last_update_utc")
    }


def _price(value):
    text = (
        str(value)
        .translate(_DIGITS)
        .replace(",", "")
        .replace("٬", "")
        .strip()
    )

    if not _INT.fullmatch(text) or int(text) <= 0:
        raise ValueError("bad price")

    return int(text)


def fetch_market():
    """Rial price of 1 unit of each currency on the free market."""

    feed = fetch_json(TGJU_URL)

    current = feed.get("current")

    if not isinstance(current, dict):
        raise ValueError("unexpected feed shape")

    prices = {}

    for code, (key, unit) in TGJU_CURRENCIES.items():

        item = current.get(key) or {}

        try:
            prices[code] = _price(item.get("p")) / unit

        except (TypeError, KeyError, ValueError, AttributeError):
            continue

    if "USD" not in prices:
        raise ValueError("no USD price")

    updated = None

    usd_item = current.get("price_dollar_rl") or {}

    ts = str(usd_item.get("ts") or "").strip()

    if re.fullmatch(
        r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}",
        ts
    ):
        updated = ts.replace(" ", "T") + "+03:30"

    return {
        "prices": prices,
        "updated": updated
    }


_caches = {
    "intl": {
        "data": None,
        "at": 0.0
    },
    "market": {
        "data": None,
        "at": 0.0
    }
}


def cached(name, ttl, fetch):
    """Return (data, stale). Falls back to the last good data if the source is down."""

    entry = _caches[name]
    now = time.time()

    if entry["data"] and now - entry["at"] < ttl:
        return entry["data"], False

    try:
        entry["data"], entry["at"] = fetch(), now

        return entry["data"], False

    except (
        requests.RequestException,
        ValueError,
        AttributeError
    ):

        if entry["data"]:
            return entry["data"], True

        return None, False


@app.route("/")
def index():

    url = DONATION_URL.strip()

    if not url.startswith("https://"):
        url = ""

    return render_template(
        "index.html",
        donation_url=url
    )


@app.route("/api/rates")
@app.route("/api/rates")
def api_rates():
    intl, intl_stale = cached("intl", INTL_TTL, fetch_intl)
    market, market_stale = cached("market", TGJU_TTL, fetch_market)

    if intl:
        rates = dict(intl["rates"])
        updated = intl["updated"]
        stale = intl_stale
    elif market:
        usd = market["prices"]["USD"]
        rates = {
            "USD": 1.0,
            **{c: usd / p for c, p in market["prices"].items() if c != "USD"},
        }
        updated = market["updated"]
        stale = market_stale
    else:
        return jsonify(error="Could not load exchange rates."), 502

    if market:
        rates["IRR"] = market["prices"]["USD"]

    return jsonify(
        base="USD",
        rates=rates,
        updated=updated,
        stale=stale,
        market=(
            {
                "prices": market["prices"],
                "updated": market["updated"],
                "stale": market_stale,
            }
            if market
            else None
        ),
    )


if __name__ == "__main__":
    app.run(debug=True)
