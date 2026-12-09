const POPULAR = ["USD", "EUR", "GBP", "AED", "TRY", "CNY", "JPY", "CAD", "AUD", "CHF"];

const STRINGS = {
  fa: {
    title: "نرخ ارز", amount: "مبلغ", from: "از", to: "به", currency: "ارز",
    swap: "جابه‌جایی ارزها", search: "جستجوی ارز", switchTo: "English",
    irrMarket: (d) => `نرخ ریال، نرخ بازار آزاد ایران از tgju.org است (غیررسمی و تقریبی)${d ? ` — ${d}` : ""}. نرخ معاملهٔ واقعی ممکن است کمی متفاوت باشد.`,
    irrReference: "نرخ بازار آزاد در دسترس نیست. نرخ ریال در این لحظه یک نرخ مرجع بین‌المللی است و می‌تواند با بازار ایران تفاوت زیادی داشته باشد.",
    toman: (x) => `≈ ${x} تومان`,
    donateTitle: "حمایت از این سایت",
    donateText: "اگر این سایت برایتان مفید بود، می‌توانید با یک کمک مالی از ادامهٔ کار آن حمایت کنید.",
    donateBtn: "حمایت مالی",
    loading: "در حال بارگذاری نرخ‌ها…",
    updated: (d) => `آخرین به‌روزرسانی: ${d}`,
    stale: (d) => `نرخ‌های ذخیره‌شده نمایش داده می‌شود. آخرین به‌روزرسانی: ${d}`,
    enterNumber: "یک عدد وارد کنید",
    resultLabel: (amt, code, name) => `${amt} ${code} (${name}) برابر است با`,
    rate: (from, r, to) => `۱ ${from} = ${r} ${to}`,
    tableTitle: (c) => `نرخ‌ها برای ۱ ${c}`,
    perUnit: (c) => `به ازای ۱ ${c}`,
    noMatch: (q) => `ارزی با «${q}» پیدا نشد.`,
    loadError: "نرخ‌ها بارگذاری نشد. کمی بعد دوباره تلاش کنید.",
  },
  en: {
    title: "Currency Check", amount: "Amount", from: "From", to: "To", currency: "Currency",
    swap: "Swap currencies", search: "Search a currency", switchTo: "فارسی",
    irrMarket: (d) => `Rial rates are open-market rates in Iran from tgju.org (unofficial, approximate)${d ? ` — ${d}` : ""}. The price you can actually trade at may differ a little.`,
    irrReference: "Open-market rates are unavailable. The rial rate is an international reference rate right now and can differ a lot from the Iranian market.",
    toman: (x) => `≈ ${x} toman`,
    donateTitle: "Support this site",
    donateText: "If you found this site useful, you can help keep it running with a donation.",
    donateBtn: "Donate",
    loading: "Loading rates…",
    updated: (d) => `Rates updated: ${d}`,
    stale: (d) => `Showing saved rates. Last updated: ${d}`,
    enterNumber: "Enter a number to convert",
    resultLabel: (amt, code, name) => `${amt} ${code} (${name}) is`,
    rate: (from, r, to) => `1 ${from} = ${r} ${to}`,
    tableTitle: (c) => `Rates for 1 ${c}`,
    perUnit: (c) => `Per 1 ${c}`,
    noMatch: (q) => `No currency matches "${q}".`,
    loadError: "Could not load rates. Try again in a moment.",
  },
};

const $ = (id) => document.getElementById(id);
const els = {
  amount: $("amount"), from: $("from"), to: $("to"), swap: $("swap"), lang: $("lang"),
  label: $("result-label"), value: $("result-value"), rate: $("result-rate"), toman: $("result-toman"),
  updated: $("updated"), error: $("error"), irr: $("irr-note"),
  rows: $("rows"), filter: $("filter"), tableTitle: $("table-title"), rateCol: $("rate-col"),
};

let lang = "fa";
try { lang = localStorage.getItem("lang") || "fa"; } catch (e) {}
if (!STRINGS[lang]) lang = "fa";

let rates = {};
let meta = { updated: null, stale: false };
let market = null;
let failed = false;
let names = null;

const t = () => STRINGS[lang];
const locale = () => (lang === "fa" ? "fa-IR" : "en-US");
const nameOf = (code) => { try { return (names && names.of(code)) || code; } catch (e) { return code; } };

function fmt(n) {
  const abs = Math.abs(n);
  if (abs > 0 && abs < 1) {
    return new Intl.NumberFormat(locale(), { maximumSignificantDigits: 4 }).format(n);
  }
  const digits = abs >= 1000 ? 0 : 2;
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(n);
}

function fmtDate(text) {
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return text;
  const loc = lang === "fa" ? "fa-IR-u-ca-persian" : "en-US";
  return new Intl.DateTimeFormat(loc, { dateStyle: "medium", timeStyle: "short" }).format(d);
}

// Accepts Persian/Arabic digits and separators in the amount box.
function parseAmount(text) {
  const map = { "۰": 0, "۱": 1, "۲": 2, "۳": 3, "۴": 4, "۵": 5, "۶": 6, "۷": 7, "۸": 8, "۹": 9,
                "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9 };
  const clean = text.replace(/[۰-۹٠-٩]/g, (d) => map[d]).replace(/[,٬،\s]/g, "").replace("٫", ".");
  const value = parseFloat(clean);
  return Number.isFinite(value) ? value : NaN;
}

// All rates are quoted against USD, so any pair is: amount / rate(from) * rate(to).
// Rial price of 1 unit of a currency: from the market feed when we have it,
// otherwise worked out from USD using the international cross rate.
function rialPrice(code) {
  if (market.prices[code]) return market.prices[code];
  return market.prices.USD / rates[code];
}

function rateBetween(from, to) {
  if (market && (from === "IRR" || to === "IRR")) {
    if (from === to) return 1;
    return from === "IRR" ? 1 / rialPrice(to) : rialPrice(from);
  }
  return rates[to] / rates[from];
}

function applyStaticText() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";
  document.title = t().title;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t()[el.dataset.i18n]; });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t()[el.dataset.i18nPh]; });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t()[el.dataset.i18nAria]); });
  els.lang.textContent = t().switchTo;
  try { names = new Intl.DisplayNames([lang], { type: "currency" }); } catch (e) { names = null; }
}

function fillSelect(select, value) {
  const codes = Object.keys(rates).sort();
  select.innerHTML = codes.map((c) => `<option value="${c}">${c} – ${nameOf(c)}</option>`).join("");
  select.value = value;
}

function refreshStatus() {
  if (failed) { els.error.textContent = t().loadError; els.error.hidden = false; els.updated.textContent = ""; return; }
  els.error.hidden = true;
  if (!meta.updated) { els.updated.textContent = t().loading; return; }
  els.updated.textContent = (meta.stale ? t().stale : t().updated)(fmtDate(meta.updated));
}

function update() {
  refreshStatus();
  if (!Object.keys(rates).length) return;
  const from = els.from.value, to = els.to.value;
  const amount = parseAmount(els.amount.value);
  const involvesIRR = from === "IRR" || to === "IRR";
  els.irr.hidden = !involvesIRR;
  if (involvesIRR) {
    els.irr.textContent = market ? t().irrMarket(market.updated ? fmtDate(market.updated) : "") : t().irrReference;
  }

  const r = rateBetween(from, to);
  els.rate.textContent = t().rate(from, fmt(r), to);
  if (Number.isNaN(amount)) {
    els.label.textContent = t().enterNumber;
    els.value.textContent = "–";
  } else {
    els.label.textContent = t().resultLabel(fmt(amount), from, nameOf(from));
    els.value.textContent = `${fmt(amount * r)} ${to}`;
  }
  els.toman.hidden = !(to === "IRR" && !Number.isNaN(amount));
  if (!els.toman.hidden) els.toman.textContent = t().toman(fmt((amount * r) / 10));
  renderTable();
}

function renderTable() {
  const base = els.from.value;
  const query = els.filter.value.trim();
  const q = query.toLowerCase();
  els.tableTitle.textContent = t().tableTitle(base);
  els.rateCol.textContent = t().perUnit(base);

  const rank = (c) => (POPULAR.includes(c) ? POPULAR.indexOf(c) : 999);
  const codes = Object.keys(rates).filter((c) => c !== base)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  const html = codes
    .filter((c) => !q || c.toLowerCase().includes(q) || nameOf(c).toLowerCase().includes(q))
    .map((c) => `<tr data-code="${c}"><td><span class="code">${c}</span><span class="name">${nameOf(c)}</span></td>` +
                `<td class="num">${fmt(rateBetween(base, c))}</td></tr>`)
    .join("");
  const safe = query.replace(/[<>&"]/g, "");
  els.rows.innerHTML = html || `<tr><td colspan="2">${t().noMatch(safe)}</td></tr>`;
}

async function load() {
  try {
    const res = await fetch("/api/rates");
    const data = await res.json();
    if (!res.ok) throw new Error("bad response");
    rates = data.rates;
    meta = { updated: data.updated, stale: data.stale };
    market = data.market;
    failed = false;
    fillSelect(els.from, "USD");
    fillSelect(els.to, rates.IRR ? "IRR" : rates.EUR ? "EUR" : Object.keys(rates)[0]);
  } catch (err) {
    failed = true;
  }
  update();
}

function setLang(next) {
  lang = next;
  try { localStorage.setItem("lang", lang); } catch (e) {}
  applyStaticText();
  if (Object.keys(rates).length) {
    const f = els.from.value, to = els.to.value;
    fillSelect(els.from, f);
    fillSelect(els.to, to);
  }
  update();
}

els.amount.addEventListener("input", update);
els.from.addEventListener("change", update);
els.to.addEventListener("change", update);
els.filter.addEventListener("input", renderTable);
els.lang.addEventListener("click", () => setLang(lang === "fa" ? "en" : "fa"));
els.swap.addEventListener("click", () => {
  [els.from.value, els.to.value] = [els.to.value, els.from.value];
  update();
});
els.rows.addEventListener("click", (e) => {
  const row = e.target.closest("tr[data-code]");
  if (row) { els.to.value = row.dataset.code; update(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});

applyStaticText();
els.updated.textContent = t().loading;
load();
