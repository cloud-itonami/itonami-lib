import struct
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from apk_contents import ArtifactError, SignedError, extract


class ApkContentsTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.apk = self.root / "fixture.apk"

    def fixture(self, abi="arm64-v8a", extra=None, compression=ZIP_STORED):
        with ZipFile(self.apk, "w") as archive:
            archive.writestr("AndroidManifest.xml", b"test manifest bytes")
            archive.writestr("classes.dex", b"test DEX bytes")
            archive.writestr(f"lib/{abi}/libitonami_series_app_lib.so", b"test native bytes", compression)
            if extra:
                archive.writestr(extra, b"test signature bytes")

    def test_unsigned_container(self):
        self.fixture()
        result = extract(self.apk, self.root)
        self.assertEqual(result, {"native": ["libitonami_series_app_lib.so"], "dex": ["classes.dex"]})

    def test_signing_metadata_rejected(self):
        self.fixture(extra="META-INF/CERT.RSA")
        with self.assertRaises(SignedError):
            extract(self.apk, self.root)

    def test_signing_block_marker_rejected(self):
        self.fixture()
        data = bytearray(self.apk.read_bytes())
        eocd = data.rfind(b"PK\x05\x06")
        offset, = struct.unpack_from("<I", data, eocd + 16)
        block = struct.pack("<QQ", 24, 24) + b"APK Sig Block 42"
        struct.pack_into("<I", data, eocd + 16, offset + len(block))
        self.apk.write_bytes(data[:offset] + block + data[offset:])
        with self.assertRaises(SignedError):
            extract(self.apk, self.root)

    def test_truncated_zip_reports_artifact_error(self):
        self.fixture()
        self.apk.write_bytes(self.apk.read_bytes()[:-9])
        with self.assertRaisesRegex(ArtifactError, "truncated"):
            extract(self.apk, self.root)

    def test_wrong_abi_rejected(self):
        self.fixture(abi="x86_64")
        with self.assertRaisesRegex(ArtifactError, "arm64-v8a"):
            extract(self.apk, self.root)

    def test_compressed_library_rejected(self):
        self.fixture(compression=ZIP_DEFLATED)
        with self.assertRaisesRegex(ArtifactError, "compressed"):
            extract(self.apk, self.root)


if __name__ == "__main__":
    unittest.main()
