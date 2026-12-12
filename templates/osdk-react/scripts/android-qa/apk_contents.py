"""Validate the unsigned APK container before running Android SDK tools."""
import json
from pathlib import Path
import re
import struct
import sys
from zipfile import BadZipFile, ZIP_STORED, ZipFile
from zlib import error as ZipDecodeError


class ArtifactError(ValueError):
    pass


class SignedError(ArtifactError):
    pass


def extract(apk, destination, shell_library="libitonami_series_app_lib.so"):
    data = apk.read_bytes()
    eocd = data.rfind(b"PK\x05\x06", max(len(data) - 65557, 0))
    if eocd < 0 or len(data) - eocd < 22:
        raise ArtifactError("missing or truncated ZIP end record")
    disk, start_disk, count, total, size, offset, comment = struct.unpack_from("<4H2IH", data, eocd + 4)
    if disk or start_disk or count != total or offset + size != eocd or eocd + 22 + comment != len(data):
        raise ArtifactError("invalid ZIP directory boundaries")
    try:
        with ZipFile(apk) as archive:
            names = archive.namelist()
            if len(names) != total or len(set(names)) != total or archive.testzip() is not None:
                raise ArtifactError("invalid ZIP entries or CRC")
            if "AndroidManifest.xml" not in names or "classes.dex" not in names:
                raise ArtifactError("APK manifest or DEX is missing")
            jar_entries = r"META-INF/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)"
            if data[offset - 16:offset] == b"APK Sig Block 42" or any(re.fullmatch(jar_entries, n, re.I) for n in names):
                raise SignedError("APK signing block or JAR signing entries present")

            native = [n for n in names if n.startswith("lib/") and not n.endswith("/")]
            if not native or any(not re.fullmatch(r"lib/arm64-v8a/[\w.-]+\.so", n) for n in native):
                raise ArtifactError("expected arm64-v8a native libraries only")
            if "lib/arm64-v8a/" + shell_library not in native:
                raise ArtifactError("synthetic shell library is missing")
            dex = [n for n in names if re.fullmatch(r"classes\d*\.dex", n)]
            for name in native:
                if archive.getinfo(name).compress_type != ZIP_STORED:
                    raise ArtifactError(f"{name} is compressed and cannot satisfy ZIP page alignment")
            for name in native + dex:
                # Extract only known basenames to this run's new temporary directory.
                (destination / Path(name).name).write_bytes(archive.read(name))
            return {"native": [Path(n).name for n in native], "dex": dex}
    except (BadZipFile, RuntimeError, ZipDecodeError) as error:
        raise ArtifactError(str(error)) from error


if __name__ == "__main__":
    try:
        print(json.dumps(extract(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])))
    except SignedError as error:
        sys.exit(f"Signed artifact rejected: {error}")
    except (ArtifactError, OSError) as error:
        sys.exit(f"Malformed or invalid APK artifact: {error}")
