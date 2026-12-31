"""Inspect pinned npm archives without installing or executing package code."""

import base64
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import csv
import argparse


def inventory():
    raw = Path("bun.lock").read_text()
    lock = json.loads(re.sub(r",\s*([}\]])", r"\1", raw))
    root = json.loads(Path("package.json").read_text())
    for section in ("dependencies", "devDependencies", "optionalDependencies"):
        if root.get(section, {}) != lock["workspaces"][""].get(section, {}):
            raise ValueError("Stale bun.lock: " + section)
    pins = {}
    for item in lock["packages"].values():
        key, registry, _, integrity = item
        name, _, version = key.rpartition("@")
        if (
            registry
            or not re.fullmatch(r"(?:@[\w.-]+/)?[\w.-]+", name)
            or not re.fullmatch(r"[\w.+-]+", version)
            or ".." in name
        ):
            raise ValueError("Unsupported package " + key)
        if pins.setdefault(key, integrity) != integrity:
            raise ValueError("Conflicting integrity for " + key)
    return pins


def inspect_archive(data, key, integrity):
    if (
        "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
        != integrity
    ):
        raise ValueError("Archive integrity mismatch")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        texts = {}
        meta = {}
        for entry in archive:
            if not entry.isfile() or not re.fullmatch(
                r"[^/]+/(?:package\.json|(?:licen[cs]e|copying|notice|copyright)(?:[._-][^/]*)?)",
                entry.name,
                re.I,
            ):
                continue
            if entry.size > 2000000:
                raise ValueError("Oversized metadata")
            content = archive.extractfile(entry).read()
            filename = entry.name.split("/", 1)[1]
            if filename == "package.json":
                meta = json.loads(content)
            else:
                texts[filename] = content.decode("utf8", errors="replace").strip()
        if meta.get("name", "") + "@" + meta.get("version", "") != key:
            raise ValueError("Package identity mismatch")
        license_id = meta.get("license") or meta.get("licenses")
        if isinstance(license_id, dict):
            license_id = license_id.get("type")
        return {"package": key, "license": license_id, "texts": texts}


def scan(item):
    key, integrity = item
    name, _, version = key.rpartition("@")
    url = f"https://registry.npmjs.org/{name}/-/{name.split('/')[-1]}-{version}.tgz"
    for attempt in range(3):
        try:
            data = subprocess.check_output(
                [
                    "curl",
                    "-q",
                    "--fail",
                    "--silent",
                    "--retry",
                    "2",
                    "--max-time",
                    "60",
                    "--max-filesize",
                    "104857600",
                    url,
                ]
            )
            return inspect_archive(data, key, integrity)
        except (
            ValueError,
            KeyError,
            tarfile.TarError,
            subprocess.CalledProcessError,
            EOFError,
        ) as error:
            if attempt < 2:
                continue
            print(
                key, type(error).__name__, str(error)[:120], file=sys.stderr, flush=True
            )
            return {
                "package": key,
                "license": None,
                "texts": {},
                "error": type(error).__name__,
            }


REPORT = Path("docs/releasing/dependency-licenses.csv")


def render(records, pins, output):
    if sorted(row["package"] for row in records) != sorted(pins):
        raise ValueError("Incomplete package inventory")
    output.mkdir(exist_ok=True, parents=True)
    root = json.loads(Path("package.json").read_text())
    resolved = json.loads(re.sub(r",\s*([}\]])", r"\1", Path("bun.lock").read_text()))[
        "packages"
    ]
    table = output / REPORT.name
    with (
        table.open("w", newline="") as stream,
        (output / "license-evidence.txt").open("w") as evidence,
    ):
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(
            ["package", "scope", "declared_license", "root_files", "review", "sha512"]
        )
        for row in records:
            key = row["package"]
            name = key.rsplit("@", 1)[0]
            license_id = row["license"]
            if (
                row.get("error")
                or not isinstance(license_id, str)
                or not license_id.strip()
            ):
                raise ValueError("Missing or invalid package evidence: " + key)
            direct = name in root["dependencies"] or name in root["devDependencies"]
            scope = "transitive"
            if direct and resolved[name][0] == key:
                scope = "direct" if name in root["dependencies"] else "direct-dev"
            texts = row["texts"]
            flags = []
            if not any(
                k.lower().startswith(("license", "licence", "copying")) and v
                for k, v in texts.items()
            ):
                flags.append("locate-text")
            if license_id not in {
                "MIT",
                "Apache-2.0",
                "BSD-2-Clause",
                "BSD-3-Clause",
                "ISC",
                "0BSD",
            }:
                flags.append("review-terms")
            writer.writerow(
                [
                    key,
                    scope,
                    license_id,
                    " | ".join(sorted(texts)),
                    " | ".join(flags),
                    pins[key],
                ]
            )
            print("\n==", key, license_id, "==", file=evidence)
            for path, text in sorted(texts.items()):
                print(path, text, sep="\n", file=evidence)
    return table


def review_inputs():
    clients = json.loads(REPORT.with_name("client-manifests.json").read_text())
    for name, digest in clients.items():
        if hashlib.sha256(Path(name).read_bytes()).hexdigest() != digest:
            raise ValueError("Review changed client manifest: " + name)
    with REPORT.open() as stream:
        expected = {r["package"]: r["sha512"] for r in csv.DictReader(stream)}
    if expected != inventory():
        raise ValueError(
            "Lockfile changed. Regenerate and review dependency-licenses.csv"
        )


TREATMENTS = {
    "python": ("argparse", "Python-2.0"),
    "axe": ("axe-core", "MPL-2.0"),
    "lightning": ("lightningcss", "MPL-2.0"),
    "data": ("caniuse-lite", "CC-BY-4.0"),
    "unlicense": ("isbot|postgres", "Unlicense"),
    "blueoak": ("minimatch", "BlueOak-1.0.0"),
    "victory": ("victory-vendor", "MIT AND ISC"),
}


def verify_terms(inventory_rows, reviews):
    expected = [r for r in inventory_rows if "review-terms" in r["review"]]
    if len(reviews) != len(expected):
        raise ValueError("Incomplete license terms review")
    for item, review in zip(expected, reviews):
        if any(item[k] != review[k] for k in ("package", "declared_license", "sha512")):
            raise ValueError("Stale terms review for " + item["package"])
        treatment = review["treatment"]
        names, license_id = TREATMENTS.get(treatment, ("", ""))
        name = item["package"].rsplit("@", 1)[0]
        if treatment == "lightning" and name.startswith("lightningcss-"):
            name = "lightningcss"
        if name not in names.split("|") or license_id != item["declared_license"]:
            raise ValueError("Incorrect treatment for " + item["package"])


def notice_bytes(source):
    if re.fullmatch(r"notices/[a-zA-Z0-9._-]+[.]txt", source):
        path = REPORT.parent / source
        if path.is_symlink() or path.resolve().parent != REPORT.parent.resolve() / "notices":
            raise ValueError("Unsafe notice path")
        return path.read_bytes()
    if not re.fullmatch(
        r"https://raw[.]githubusercontent[.]com/[\w.-]+/[\w.-]+/[a-f0-9]{40}/[\w.-]+",
        source,
    ) or ".." in source.split("/"):
        raise ValueError("Expected a pinned upstream source or reviewed local notice")
    return subprocess.check_output([
        "curl", "-qfsS", "--retry", "2", "--max-time", "30",
        "--max-filesize", "2000000", source,
    ])


def validate_evidence(rows, data):
    if not data.strip() or len(data) > 2000000:
        raise ValueError("Empty or oversized notice")
    for row in rows:
        if row["sha256"] != hashlib.sha256(data).hexdigest():
            raise ValueError("Changed upstream evidence: " + row["package"])


def upstream_evidence(output):
    with REPORT.with_name("upstream-licenses.csv").open() as stream:
        sources = list(csv.DictReader(stream))
    with REPORT.open() as stream:
        records = list(csv.DictReader(stream))
    with REPORT.with_name("terms-review.csv").open() as stream:
        verify_terms(records, list(csv.DictReader(stream)))
    missing = [r["package"] for r in records if "locate-text" in r["review"]]
    if [r["package"] for r in sources] != missing:
        raise ValueError("Review upstream-licenses.csv against missing archive texts")
    if any(not r["source"] or not r["sha256"] for r in sources):
        raise ValueError("Missing supplemental notice or digest")
    with (output / "upstream-evidence.txt").open("w") as evidence:
        for url in sorted({r["source"] for r in sources}):
            rows = [r for r in sources if r["source"] == url]
            data = notice_bytes(url)
            validate_evidence(rows, data)
            for row in rows:
                print(row["package"], file=evidence)
            print(url, data.decode("utf8"), sep="\n", file=evidence)
    print(len(sources), "supplemental records verified")


def notice_bundle(output):
    """Include the full inventory, including build tools, without claiming they all ship."""
    sections = [
        "Bablefy third-party notices",
        "This inventory covers locked npm dependencies, including optional and build-only "
        "packages. Inclusion does not establish that a component is distributed. "
        "Further attribution and source information is in docs/releasing/rights-and-notices.md.",
        "Can I use data by Alexis Deveria and contributors, https://caniuse.com/ "
        "under https://creativecommons.org/licenses/by/4.0/ (packaged by caniuse-lite).",
        "argparse.js port of Python argparse. Copyright (C) 2010-2020 Python Software "
        "Foundation. Copyright (C) 2020 argparse.js authors.",
        "Archive licenses and notices",
        (output / "license-evidence.txt").read_text(),
        "Supplemental notices",
        (output / "upstream-evidence.txt").read_text(),
    ]
    text = "\n\n".join(sections)
    return ("\n".join(line.rstrip() for line in text.splitlines()).rstrip() + "\n").encode()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--update", action="store_true", help="Refresh the review inventory"
    )
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--write-notices", action="store_true", help="Regenerate reviewed notices")
    args = parser.parse_args()
    if args.update and args.write_notices:
        parser.error("Review updated inventory before generating notices")
    if not args.update:
        review_inputs()
    pins = inventory()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        records = list(pool.map(scan, sorted(pins.items())))
    report = render(records, pins, args.output)
    if args.update:
        REPORT.write_bytes(report.read_bytes())
    elif report.read_bytes() != REPORT.read_bytes():
        raise SystemExit(
            "License inventory changed. Review the report and update the snapshot."
        )
    if not args.update:
        upstream_evidence(args.output)
        bundle = notice_bundle(args.output)
        notices = Path("THIRD_PARTY_NOTICES.txt")
        if args.write_notices:
            notices.write_bytes(bundle)
        elif notices.read_bytes() != bundle:
            raise SystemExit("Third-party notices changed. Review and regenerate with --write-notices.")
    print(
        len(records),
        "verified npm archives. Check distribution contents before rights approval.",
    )


if __name__ == "__main__":
    main()
