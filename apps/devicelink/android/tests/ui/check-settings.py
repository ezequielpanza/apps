from pathlib import Path
import xml.etree.ElementTree as ET
root = Path(__file__).resolve().parents[2]
layout = ET.parse(root/"app/src/main/res/layout/activity_settings.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
views = {e.get(ns+"id"): e for e in layout.iter() if e.get(ns+"id")}
assert views["@+id/beat_interval"].tag == "Spinner"
assert views["@+id/beat_estimate"].tag == "TextView"
source = (root/"app/src/main/java/com/chezteam/devicelink/SettingsActivity.kt").read_text()
assert "listOf(5L, 10L, 30L, 60L)" in source
assert "showEstimate(intervals[position])" in source
assert "BeatEstimate.kilobytesPerDay(seconds)" in source
print("Settings layout and interval selection wiring: PASS")
