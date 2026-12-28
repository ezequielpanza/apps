from pathlib import Path
import xml.etree.ElementTree as ET
root = Path(__file__).resolve().parents[2]
layout = ET.parse(root/"app/src/main/res/layout/activity_settings.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
ids = {e.get(ns+"id") for e in layout.iter()}
assert "@+id/ping_interval" in ids and "@+id/ping_estimate" in ids
assert "@+id/beat_interval" not in ids and "@+id/beat_estimate" not in ids
assert "@+id/transport_mode" not in ids
source = root/"app/src/main/java/com/chezteam/devicelink"
for f in source.iterdir():
    s=f.read_text()
    assert not any(x in s for x in ["DeviceHttp", "checkCommands(", "withConnection(", "TransportSettings.websocket(", "schedulePoll(", "/api/device/commands"]), f
assert "wss://devicelink.ezequielpanza.workers.dev/socket" in (source/"DeviceSocketTransport.kt").read_text()
print("Exclusive WSS settings and no HTTP polling: PASS")
