#!/usr/bin/env python3
"""
Export WebUntis teachingContent + homeworks from 01.08.2026 until today
into a plain text file.
"""

import os
import re
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

SCHOOL = os.environ.get("WEBUNTIS_SCHOOL", "bbsgut")
USERNAME = os.environ["WEBUNTIS_USERNAME"]
PASSWORD = os.environ["WEBUNTIS_PASSWORD"]
BASE = f"https://{SCHOOL}.webuntis.com"

START_DATE = date(2026, 8, 1)
TZ = ZoneInfo("Europe/Berlin")

SUBJECT_MAP = {
    "BBU_Fahr": "BBU",
    "ReEt": "Ethik",
}

WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]

def login(session: requests.Session) -> str:
    r = session.get(f"{BASE}/WebUntis/?school={SCHOOL}", timeout=30)
    r.raise_for_status()

    csrf = None
    m = re.search(r'name="_csrf"\s+value="([^"]+)"', r.text)
    if m:
        csrf = m.group(1)

    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "Origin": BASE,
        "Referer": f"{BASE}/WebUntis/?school={SCHOOL}",
        "Accept": "application/json",
        "X-Requested-With": "XMLHttpRequest",
    }
    if csrf:
        headers["X-CSRF-TOKEN"] = csrf

    data = {
        "school": SCHOOL,
        "j_username": USERNAME,
        "j_password": PASSWORD,
        "token": "",
    }
    if csrf:
        data["_csrf"] = csrf

    r = session.post(
        f"{BASE}/WebUntis/j_spring_security_check",
        data=data,
        headers=headers,
        timeout=30,
    )
    r.raise_for_status()
    body = r.json()
    if body.get("state") != "SUCCESS":
        raise RuntimeError(f"Login failed: {body}")

    r = session.get(f"{BASE}/WebUntis/api/token/new", timeout=30)
    r.raise_for_status()
    token = r.text.strip().strip('"')
    if not token.startswith("eyJ"):
        raise RuntimeError("Did not receive a JWT")
    return token

def get_person_id(token: str) -> int:
    import base64
    import json

    payload = token.split(".")[1]
    payload += "=" * (-len(payload) % 4)
    data = json.loads(base64.urlsafe_b64decode(payload))
    return int(data["person_id"])

def get_schoolyear_id(session: requests.Session, token: str) -> int:
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    r = session.get(f"{BASE}/WebUntis/api/rest/view/v1/schoolyears", headers=headers, timeout=30)
    r.raise_for_status()
    years = r.json()
    today = datetime.now(TZ).date().isoformat()
    for y in years:
        dr = y.get("dateRange") or {}
        if dr.get("start", "") <= today <= dr.get("end", "9999"):
            return int(y["id"])
    return int(years[0]["id"])

def fetch_entries(session: requests.Session, token: str, person_id: int, start: str, end: str) -> dict:
    url = (
        f"{BASE}/WebUntis/api/rest/view/v1/timetable/entries"
        f"?start={start}&end={end}"
        f"&format=1&resourceType=STUDENT&resources={person_id}"
        f"&periodTypes=&timetableType=MY_TIMETABLE&layout=START_TIME"
    )
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    r = session.get(url, headers=headers, timeout=30)
    r.raise_for_status()
    return r.json()

def fetch_detail(
    session: requests.Session,
    token: str,
    person_id: int,
    schoolyear_id: int,
    start: str,
    end: str,
):
    if len(start) == 16:
        start = start + ":00"
    if len(end) == 16:
        end = end + ":00"

    url = (
        f"{BASE}/WebUntis/api/rest/view/v2/calendar-entry/detail"
        f"?elementId={person_id}&elementType=5"
        f"&startDateTime={start}&endDateTime={end}"
        f"&homeworkOption=DUE"
    )
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "x-webuntis-api-school-year-id": str(schoolyear_id),
        "tenant-id": "2580700",
    }
    try:
        r = session.get(url, headers=headers, timeout=20)
        if r.status_code != 200:
            return None
        data = r.json()
        entries = data.get("calendarEntries") or []
        return entries[0] if entries else None
    except Exception:
        return None

def is_cancelled(entry: dict, detail) -> bool:
    status = (entry.get("status") or "").upper()
    if status in ("CANCELLED", "CANCELED", "DELETED", "ABSENT"):
        return True
    if detail and (detail.get("status") or "").upper() in ("CANCELLED", "CANCELED", "DELETED"):
        return True
    detail_status = (entry.get("statusDetail") or "").upper()
    if "CANCEL" in detail_status or "ENTFALL" in detail_status:
        return True
    sub = (entry.get("substitutionText") or "").lower()
    if "entfällt" in sub or "entfall" in sub:
        return True
    return False

def pos(entry, n, key="longName"):
    p = entry.get(f"position{n}")
    if not p:
        return ""
    cur = p[0].get("current") or {}
    return cur.get(key) or cur.get("shortName") or ""

def extract_period(entry: dict, detail) -> dict | None:
    if is_cancelled(entry, detail):
        return None

    teacher_long = pos(entry, 1, "longName")
    teacher_short = pos(entry, 1, "shortName")
    subject_raw = pos(entry, 2, "shortName") or pos(entry, 2, "longName")

    if detail:
        if detail.get("teachers"):
            t = detail["teachers"][0]
            teacher_long = t.get("longName") or teacher_long
            teacher_short = t.get("shortName") or teacher_short
        if detail.get("subject"):
            subject_raw = detail["subject"].get("shortName") or subject_raw

    subject = SUBJECT_MAP.get(subject_raw, subject_raw)
    teacher = teacher_short or teacher_long or "?"

    teaching = ""
    if detail and detail.get("teachingContent"):
        teaching = detail["teachingContent"].strip()
    if not teaching:
        teaching = (entry.get("lessonText") or "").strip()

    homework_parts = []
    if detail and detail.get("homeworks"):
        for hw in detail["homeworks"]:
            txt = (hw.get("text") or hw.get("title") or "").strip()
            if txt:
                homework_parts.append(txt)
    notes = (entry.get("notesAll") or "").strip()
    if notes:
        homework_parts.append(notes)
    homework = " / ".join(homework_parts)

    if not teaching and not homework:
        return None

    start = entry["duration"]["start"]
    day = start.split("T")[0]
    return {
        "day": day,
        "subject": subject,
        "teacher": teacher,
        "teaching": teaching,
        "homework": homework,
        "start": start,
    }

def build_text(periods: list[dict]) -> str:
    by_day: dict[str, list[dict]] = defaultdict(list)
    for p in periods:
        by_day[p["day"]].append(p)

    for day in by_day:
        by_day[day].sort(key=lambda x: x["start"])

    lines = []
    sorted_days = sorted(by_day.keys())

    for i, day in enumerate(sorted_days):
        d = date.fromisoformat(day)
        wd = WEEKDAYS[d.weekday()]
        date_str = d.strftime("%d.%m.%y")
        lines.append(f"{wd}, {date_str}")
        lines.append("")

        for j, p in enumerate(by_day[day]):
            lines.append(f"{p['subject']}, {p['teacher']}:")
            lines.append("")
            if p["teaching"]:
                lines.append(p["teaching"])
            else:
                lines.append("-")
            lines.append("")
            if p["homework"]:
                lines.append(f"HA: {p['homework']}")
            else:
                lines.append("HA: -")
            lines.append("")

            if j < len(by_day[day]) - 1:
                lines.append("——————")
                lines.append("")

        if i < len(sorted_days) - 1:
            lines.append("############")
            lines.append("")

    return "\n".join(lines).rstrip() + "\n"

def main():
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (compatible; WebUntis-Export/1.0)",
            "Accept-Language": "de-DE,de;q=0.9",
        }
    )

    print("Logging in …")
    token = login(session)
    person_id = get_person_id(token)
    print(f"person_id = {person_id}")

    schoolyear_id = get_schoolyear_id(session, token)
    print(f"schoolyear_id = {schoolyear_id}")

    today = datetime.now(TZ).date()
    if today < START_DATE:
        print(f"Today ({today}) is before start date {START_DATE} – nothing to export")
        out = os.environ.get("TXT_PATH", "bbs_untis.txt")
        with open(out, "w", encoding="utf-8") as f:
            f.write("")
        return

    start = START_DATE.isoformat()
    end = today.isoformat()
    print(f"Fetching timetable {start} → {end}")

    data = fetch_entries(session, token, person_id, start, end)
    days = data.get("days") or []
    total = sum(len(d.get("gridEntries") or []) for d in days)
    print(f"Got {total} periods – fetching details …")

    periods = []
    for day in days:
        for entry in day.get("gridEntries") or []:
            s = entry["duration"]["start"]
            e = entry["duration"]["end"]
            detail = fetch_detail(session, token, person_id, schoolyear_id, s, e)
            period = extract_period(entry, detail)
            if period:
                periods.append(period)
                tc = (period["teaching"] or "")[:50]
                print(f"  {s}: {period['subject']} – {tc!r}")

    print(f"Collected {len(periods)} periods with content")

    text = build_text(periods)
    out = os.environ.get("TXT_PATH", "bbs_untis.txt")
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"Wrote {out} ({len(text)} bytes)")

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)