#!/usr/bin/env python3
"""Builds src/assets/ports.json from the World Port Index.

Source: NGA Pub. 150, World Port Index, a work of the US government without copyright.
Download WPI.zip from https://msi.nga.mil/Publications/WPI, unpack it and run:

    python3 -I scripts/build-ports.py path/to/UpdatedPub150.csv

Without that file, the ports of the index stay as they are and only extra-ports.csv is read again.

Ports missing there come from extra-ports.csv: chosen by hand, positions from Wikidata (CC0). Their
id is minus the Wikidata number, so it never looks like a World Port Index number. The sizes in that
file are our own estimate. For a town it is the position of the town, so near the port but not at the quay.

extra-names.csv has the names under which ports of the index are known today, by number and name.

Two ports in the index can have the same number, so a port is identified by number and name.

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

# Common spellings the index does not know, by World Port Index number.
SPELLINGS = {
    48140: "Jeddah", 57920: "Kaohsiung", 57955: "Taichung", 60320: "Incheon", 49850: "Penang; George Town", 57680: "Haiphong",
    49480: "Visakhapatnam", 49454: "Ennore", 48262: "Fujairah", 48338: "Jubail", 48370: "Shuwaikh", 46130: "Apapa",
    42230: "Piraeus", 28410: "Ust-Luga", 23139: "Sture", 11035: "Caucedo", 57572: "Cai Mep", 57745: "Fangcheng; Fangchenggang",
    59990: "Zhangjiagang", 49650: "Yangon", 57777: "Shenzhen Shekou", 57857: "Shenzhen Yantian", 60725: "Vostochny",
}

clean = lambda text: " ".join(text.split())

def read_index(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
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
        locode = r["UN/LOCODE"].replace(" ", "")
        if len(locode) != 5 or locode[:2] != cc:  # a few are typing errors
            locode = ""
        others = [o for o in map(clean, (r["Alternate Port Name"] + ";" + SPELLINGS.pop(port_id, "")).split(";")) if o and o.lower() != name.lower()]
        port = [port_id, name, "; ".join(others), cc, locode, lat, lon, SIZES[r["Harbor Size"].strip()]]
        seen[port_id] = port
        ports.append(port)

    assert not SPELLINGS, f"numbers that no longer exist: {SPELLINGS}"
    return ports

ports = read_index(sys.argv[1]) if len(sys.argv) > 1 else [p for p in json.loads(OUT.read_text(encoding="utf-8")) if p[0] > 0]

with open(pathlib.Path(__file__).with_name("extra-ports.csv"), encoding="utf-8", newline="") as f:
    for r in csv.DictReader(f):
        ports.append([-int(r["wikidata"][1:]), r["name"], r["other_names"], r["country"], r["locode"], float(r["lat"]), float(r["lon"]), int(r["size"])])

with open(pathlib.Path(__file__).with_name("extra-names.csv"), encoding="utf-8", newline="") as f:
    for r in csv.DictReader(f):
        port = next(p for p in ports if p[0] == int(r["id"]) and p[1] == r["name"])
        known = [n for n in port[2].split("; ") if n]
        port[2] = "; ".join(known + [n for n in r["other_names"].split("; ") if n not in known])

ports.sort(key=lambda p: (p[1].lower(), p[0]))
OUT.write_text("[\n" + ",\n".join(json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in ports) + "\n]\n", encoding="utf-8")
print(len(ports), "ports,", len({p[3] for p in ports}), "countries,", OUT.stat().st_size, "bytes")
