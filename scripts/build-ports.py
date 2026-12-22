#!/usr/bin/env python3
"""Builds src/assets/ports.json from the World Port Index.

Source: NGA Pub. 150, World Port Index, a work of the US government without copyright.
Download WPI.zip from https://msi.nga.mil/Publications/WPI, unpack it and run:

    python3 -I scripts/build-ports.py path/to/UpdatedPub150.csv

Each port becomes [id, name, other names, country (ISO 3166), UN/LOCODE, latitude, longitude, size].
"""
import collections
import csv
import json
import pathlib
import sys

OUT = pathlib.Path(__file__).resolve().parent.parent / "src/assets/ports.json"
# Countries whose ports have no usable UN/LOCODE to take the code from.
COUNTRIES = {
    "Gibraltar": "GI", "Johnson Atoll": "UM", "Midway Islands": "UM", "Norfolk Island": "NF",
    "Palau": "PW", "Wake Island": "UM", "Western Sahara": "EH",
}
SIZES = {"Large": 4, "Medium": 3, "Small": 2, "Very Small": 1, "": 0}

clean = lambda text: " ".join(text.split())

with open(sys.argv[1], encoding="utf-8-sig", newline="") as f:
    rows = list(csv.DictReader(f))

prefixes = collections.defaultdict(collections.Counter)
for r in rows:
    code = r["UN/LOCODE"].replace(" ", "")
    if len(code) == 5:
        prefixes[r["Country Code"]][code[:2]] += 1
country = {name: COUNTRIES.get(name) or prefixes[name].most_common(1)[0][0] for name in {r["Country Code"] for r in rows}}

ports, seen = [], {}
for r in rows:
    port_id, name, cc = int(float(r["World Port Index Number"])), clean(r["Main Port Name"]), country[r["Country Code"]]
    lat, lon = round(float(r["Latitude"]), 4), round(float(r["Longitude"]), 4)
    assert name and -90 <= lat <= 90 and -180 <= lon <= 180, r
    twin = seen.get(port_id)
    if twin and [round(x, 2) for x in twin[5:7]] == [round(lat, 2), round(lon, 2)]:
        twin[2] = "; ".join(filter(None, [twin[2], name]))  # the same port under another spelling
        continue
    if twin:  # two ports were given the same number: the later one gets a number of its own
        port_id += 1_000_000
    locode = r["UN/LOCODE"].replace(" ", "")
    if len(locode) != 5 or locode[:2] != cc:  # a few are typing errors
        locode = ""
    others = [o for o in map(clean, r["Alternate Port Name"].split(";")) if o and o.lower() != name.lower()]
    port = [port_id, name, "; ".join(others), cc, locode, lat, lon, SIZES[r["Harbor Size"].strip()]]
    seen[port_id] = port
    ports.append(port)

ports.sort(key=lambda p: (p[1].lower(), p[0]))
OUT.write_text("[\n" + ",\n".join(json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in ports) + "\n]\n", encoding="utf-8")
print(len(ports), "ports,", len({p[3] for p in ports}), "countries,", OUT.stat().st_size, "bytes")
