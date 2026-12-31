import csv
import base64
import hashlib
import io
import runpy
import tarfile
import unittest
from pathlib import Path

audit = runpy.run_path(str(Path(__file__).with_name("audit-licenses.py")))


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as archive:
            for name, data in [
                (
                    "example/package.json",
                    b'{"name":"@types/example","version":"1","license":"MIT"}',
                ),
                ("example/LICENSE", b"fixture"),
                ("example/NOTICE", b"attribution"),
                ("example/vendor/LICENSE", b"nested"),
            ]:
                info = tarfile.TarInfo(name)
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        self.data = buf.getvalue()
        self.pin = (
            "sha512-" + base64.b64encode(hashlib.sha512(self.data).digest()).decode()
        )

    def test_inventory_matches_manifests_and_pins(self):
        audit["review_inputs"]()

    def test_local_evidence_and_terms(self):
        report = audit["REPORT"]
        with report.open() as stream:
            inventory = list(csv.DictReader(stream))
        with report.with_name("terms-review.csv").open() as stream:
            reviews = list(csv.DictReader(stream))
        audit["verify_terms"](inventory, reviews)
        with report.with_name("upstream-licenses.csv").open() as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(
            [r["package"] for r in rows],
            [r["package"] for r in inventory if "locate-text" in r["review"]],
        )
        for row in rows:
            self.assertTrue(row["source"])
            self.assertRegex(row["sha256"], r"^[a-f0-9]{64}$")
            if row["source"].startswith("notices/"):
                data = audit["notice_bytes"](row["source"])
                audit["validate_evidence"]([row], data)
                with self.assertRaisesRegex(ValueError, "Changed upstream"):
                    audit["validate_evidence"]([row], data + b"changed")

    def test_rejects_stale_terms(self):
        item = dict(package="postgres@1", declared_license="Unlicense",
                    sha512="hash", review="review-terms")
        review = dict(item, treatment="unlicense")
        audit["verify_terms"]([item], [review])
        for rows in ([], [dict(review, sha512="new")],
                     [dict(review, treatment="axe")], [review, review]):
            with self.assertRaises(ValueError):
                audit["verify_terms"]([item], rows)

    def test_rejects_unsafe_notice_sources(self):
        for bad in ("", "notices/../LICENSE", "notices/a/b.txt",
                    "https://raw.githubusercontent.com/a/b/main/LICENSE"):
            with self.assertRaises(ValueError):
                audit["notice_bytes"](bad)

    def test_scoped_archive(self):
        row = audit["inspect_archive"](self.data, "@types/example@1", self.pin)
        self.assertEqual(row["texts"], {"LICENSE": "fixture", "NOTICE": "attribution"})

    def test_rejects_mismatch(self):
        with self.assertRaisesRegex(ValueError, "integrity"):
            audit["inspect_archive"](b"corrupt", "@types/example@1", self.pin)
        with self.assertRaisesRegex(ValueError, "identity"):
            audit["inspect_archive"](self.data, "other@1", self.pin)


if __name__ == "__main__":
    unittest.main()
