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
