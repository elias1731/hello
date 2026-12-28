#!/usr/bin/env python3
"""
Combines my local "A.R.T." ICS feeds (home + work) into one muellkalender.ics + custom titles/locations/alarms
"""

import os
import re
import sys
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

TZ = ZoneInfo("Europe/Berlin")

def _require_env(name: str) -> str:
    val = os.environ.get(name)
    if not val:
        raise RuntimeError(
            f"Missing required environment variable '{name}'. "
            "Set it as a GitHub Actions secret and pass it in the workflow env block."
        )
    return val

# ics feeds
_HOME = _require_env("ART_ICS_HOME")
_WORK = _require_env("ART_ICS_WORK")

SOURCES = {
    "home": {"url": _HOME, "loc": "🏠 — Zuhause", "tag": "home"},
    "work": {"url": _WORK, "loc": "🛠️ — Werkstatt", "tag": "work"},
}

def easter(y: int) -> date:
    a = y % 19
    b, c = divmod(y, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(y, month, day + 1)

def is_holiday(d: date) -> bool:
    """German public holidays relevant for RP (incl. Fronleichnam, Allerheiligen)."""
    y = d.year
    fixed = {
        date(y, 1, 1),   # Neujahr
        date(y, 5, 1),   # Tag der Arbeit
        date(y, 10, 3),  # Tag der Deutschen Einheit
        date(y, 11, 1),  # Allerheiligen (RP)
        date(y, 12, 25), # 1. Weihnachtstag
        date(y, 12, 26), # 2. Weihnachtstag
    }
    if d in fixed:
        return True
    e = easter(y)
    movable = {
        e - timedelta(days=2),  # Karfreitag
        e + timedelta(days=1),  # Ostermontag
        e + timedelta(days=39), # Christi Himmelfahrt
        e + timedelta(days=50), # Pfingstmontag
        e + timedelta(days=60), # Fronleichnam (RP)
    }
    return d in movable

def previous_workday(d: date) -> date:
    """Day before d, skipping weekends + holidays (walk back)."""
    cand = d - timedelta(days=1)
    while cand.weekday() >= 5 or is_holiday(cand):
        cand -= timedelta(days=1)
    return cand

def _escape(s: str) -> str:
    return (
        s.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\n", "\\n")
        .replace("\r", "")
    )

def extract_muelltyp(summary: str) -> str:
    m = re.match(r"^(.+?)\s*-\s*", summary.strip())
    if m:
        return m.group(1).strip()
    return summary.strip() or "Abfall"

def parse_events(ics_text: str, source: str) -> list[dict]:
    events = []
    blocks = re.split(r"BEGIN:VEVENT", ics_text, flags=re.I)[1:]
    for block in blocks:
        if "SUMMARY:A.R.T. Wichtiger Hinweis" in block:
            continue  # skip the "not found" placeholder

        uid_m = re.search(r"^UID:(.+)$", block, re.M | re.I)
        sum_m = re.search(r"^SUMMARY:(.+)$", block, re.M | re.I)
        start_m = re.search(
            r"^DTSTART(?:;TZID=[^:]+)?:(\d{8}(?:T\d{6})?)", block, re.M | re.I
        )
        if not (uid_m and sum_m and start_m):
            continue

        raw_sum = sum_m.group(1).strip()
        muell = extract_muelltyp(raw_sum)
        start_s = start_m.group(1)
        if "T" in start_s:
            start = datetime.strptime(start_s, "%Y%m%dT%H%M%S").replace(tzinfo=TZ)
        else:
            start = datetime.strptime(start_s, "%Y%m%d").replace(tzinfo=TZ)

        # keep same end = start (point-in-time style like source)
        slug = re.sub(r"[^a-z0-9]+", "-", muell.lower()).strip("-")
        events.append(
            {
                "uid": f"{source}-{start.date().isoformat()}-{slug}",
                "title": f"{muell} • Abfuhrtermin",
                "location": SOURCES[source]["loc"],
                "start": start,
                "source": source,
                "muell": muell,
            }
        )
    return events

def alarm_for(ev: dict) -> datetime:
    """Return the local datetime of the reminder."""
    d = ev["start"].date()
    if ev["source"] == "home":
        # previous calendar day 20:00
        ad = d - timedelta(days=1)
        return datetime(ad.year, ad.month, ad.day, 20, 0, tzinfo=TZ)

    # work: previous workday 08:50
    # special rule for Monday collections already covered by previous_workday
    ad = previous_workday(d)
    return datetime(ad.year, ad.month, ad.day, 8, 50, tzinfo=TZ)

def build_ics(events: list[dict]) -> str:
    now = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//ART-Muellkalender//DE",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:🚮 • 𝗔.𝗥.𝗧. Abfuhrkalender",
        "X-WR-TIMEZONE:Europe/Berlin",
        "BEGIN:VTIMEZONE",
        "TZID:Europe/Berlin",
        "BEGIN:DAYLIGHT",
        "TZOFFSETFROM:+0100",
        "TZOFFSETTO:+0200",
        "TZNAME:CEST",
        "DTSTART:19700329T020000",
        "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
        "END:DAYLIGHT",
        "BEGIN:STANDARD",
        "TZOFFSETFROM:+0200",
        "TZOFFSETTO:+0100",
        "TZNAME:CET",
        "DTSTART:19701025T030000",
        "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
        "END:STANDARD",
        "END:VTIMEZONE",
    ]

    for ev in events:
        start = ev["start"]
        # point event
        end = start
        alarm_dt = alarm_for(ev)
        alarm_utc = alarm_dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

        lines += [
            "BEGIN:VEVENT",
            f"UID:{ev['uid']}@muell.local",
            f"DTSTAMP:{now}",
            f"DTSTART;TZID=Europe/Berlin:{start.strftime('%Y%m%dT%H%M%S')}",
            f"DTEND;TZID=Europe/Berlin:{end.strftime('%Y%m%dT%H%M%S')}",
            f"SUMMARY:{_escape(ev['title'])}",
            f"LOCATION:{_escape(ev['location'])}",
            "DESCRIPTION:Der Abfall wird im Laufe des Tages abgeholt.",
            "BEGIN:VALARM",
            f"TRIGGER;VALUE=DATE-TIME:{alarm_utc}",
            "ACTION:DISPLAY",
            f"DESCRIPTION:{_escape(ev['title'])}",
            "END:VALARM",
            "END:VEVENT",
        ]

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"

def fetch(session: requests.Session, url: str) -> str:
    r = session.get(url, timeout=30)
    r.raise_for_status()
    r.encoding = "utf-8"  # server sometimes claims latin-1
    return r.text

def main():
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (compatible; Muell-ICS/1.0)",
            "Accept": "text/calendar, text/plain, */*",
        }
    )

    all_events = []
    for key, cfg in SOURCES.items():
        print(f"Fetching {key} …")
        text = fetch(session, cfg["url"])
        evs = parse_events(text, key)
        print(f"  {len(evs)} events")
        all_events.extend(evs)

    all_events.sort(key=lambda e: (e["start"], e["source"]))

    ics = build_ics(all_events)
    out = os.environ.get("ICS_PATH", "assets/muellkalender.ics")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w", encoding="utf-8", newline="") as f:
        f.write(ics)
    print(f"Wrote {len(all_events)} events → {out}")

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)