#!/usr/bin/env python3
"""Turn a California county tax-default or tax-auction PDF into CSV rows.

Usage:
  python3 -I scripts/parse_tax_list.py default LIST.pdf > default.csv
  python3 -I scripts/parse_tax_list.py default_situs LIST.pdf > default.csv   (lists that include an address)
  python3 -I scripts/parse_tax_list.py auction AUCTION.pdf > auction.csv

Built on San Joaquin's lists as posted in 2026:
  default: "ASSESSOR'S PARCEL NUMBER  ASSESSEE NAME  AMOUNT TO REDEEM"
           094-300-370-000 01 ENTRUST GROUP INC $1,998.05
  auction: "Item Number  APN  Default Number  Assessee  Situs  Minimum Bid  Comments"
           3 013-200-040-000 DEF-200-000-112 TAMAYO JONATHAN TORRES ETAL 3091 E ACAMPO RD $ 18,500.00
  Stanislaus (2026 formats):
  default_situs: 071-061-044-000 ABDAL ALMAS E TR 4217 MADISON LN Turlock CA 95382 $ 17,701.03
  auction: 1 018-070-039-000 POSTMA PAUL 2312 CHARLES ST, HUGHSON 180000272 2017/2018 $ 10,057.32 $ 10,100.00
Lines with an APN that don't parse go to stderr, so nothing is dropped silently.
Auction items marked "Redeemed" are skipped (the owner paid).
"""
import csv, re, sys

APN = re.compile(r"\b(\d{3}-\d{3}-\d{2,3}(?:-\d{1,3})?)\b")
MONEY = re.compile(r"\$\s*([\d,]+\.\d{2})")
DEFNO = re.compile(r"\bDEF-[\d-]+\b")


def money(s):
    return f"{float(s.replace(',', '')):.2f}"


def parse_default(line):
    m = APN.search(line)
    a = re.search(r"\$?\s*([\d,]+\.\d{2})\s*$", line)
    if not (m and a):
        return None
    name = re.sub(r"\s+", " ", line[m.end():a.start()]).strip(" $")
    return {"apn": m.group(1), "owner": name, "amount": money(a.group(1)), "address": ""}


def split_situs(mid):
    """Owner name first, then the address from the first house number on."""
    s = re.match(r"^(.*?\D)\s(\d+[A-Z]?\s.+)$", mid)
    return (s.group(1).strip(), s.group(2).strip()) if s else (mid, "")


def parse_default_situs(line):
    row = parse_default(line)
    if row:
        row["owner"], row["address"] = split_situs(row["owner"])
    return row


def parse_auction(line):
    m, a = APN.search(line), MONEY.search(line)
    if not (m and a):
        return None
    if re.search(r"redeemed|withdrawn|removed", line[a.end():], re.I):
        return "skip"
    mid = DEFNO.sub("", line[m.end():a.start()])
    mid = re.sub(r"\s+", " ", mid).strip()
    mid = re.sub(r"\s\d{6,}\s\d{4}/\d{4}$", "", mid)  # Stanislaus: default number + year of default
    owner, address = split_situs(mid)
    return {"apn": m.group(1), "owner": owner, "amount": money(a.group(1)), "address": address}


def main(kind, path):
    import pdfplumber
    parse = {"auction": parse_auction, "default": parse_default, "default_situs": parse_default_situs}[kind]
    out = csv.DictWriter(sys.stdout, fieldnames=["apn", "owner", "amount", "address"])
    out.writeheader()
    kept = skipped = missed = 0
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            for line in (page.extract_text() or "").splitlines():
                row = parse(line)
                if row == "skip":
                    skipped += 1
                elif row:
                    out.writerow(row); kept += 1
                elif APN.search(line):
                    missed += 1
                    print(f"unparsed: {line}", file=sys.stderr)
    print(f"kept {kept}, redeemed/skipped {skipped}, unparsed {missed}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("default", "default_situs", "auction"):
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
