"""Export a Community App Store directory for an already published immutable image."""

import re
import sys
from pathlib import Path

image, dest = sys.argv[1:]
if not re.fullmatch(r"[a-z0-9.-]+/[a-z0-9._/-]+@sha256:[0-9a-f]{64}", image):
    raise SystemExit("Specify registry/owner/image@sha256:<64 hex digits>")
source = Path(__file__).parent / "store"
out = Path(dest)
out.mkdir(exist_ok=False)
# Allowlist files. Never copy a data directory, even from a used installation.
for name in (
    "umbrel-app-store.yml",
    "tsumibit-dca/umbrel-app.yml",
    "tsumibit-dca/docker-compose.yml",
):
    target = out / name
    target.parent.mkdir(exist_ok=True)
    target.write_text(
        (source / name).read_text().replace("tsumibit-local:0.1.0", image)
    )
for d in ("db", "keys"):
    directory = out / "tsumibit-dca/data" / d
    directory.mkdir(parents=True)
    (directory / ".gitkeep").touch()
