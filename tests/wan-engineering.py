"""Model-free Linux x64 build and test using local pinned source checkouts."""
import argparse
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("sd", type=Path)
parser.add_argument("ggml", type=Path)
args = parser.parse_args()
sd, ggml = args.sd.resolve(), args.ggml.resolve()
for source, revision in [(sd, "241518b35decc6e7042037c1e224142f7c42aee3"),
                         (ggml, "4bf5f6000653b7881d00963cd6ddb665ccd62a8d")]:
    head = subprocess.check_output(["git", "-C", source, "rev-parse", "HEAD"], text=True).strip()
    if head != revision or subprocess.check_output(["git", "-C", source, "status", "--porcelain"]):
        raise ValueError("A clean reviewed source checkout is required")
with tempfile.TemporaryDirectory() as temp:
    overlay = Path(temp) / "overlay"
    subprocess.run([sys.executable, root / "scripts/wan-worker/prepare.py", sd, ggml, overlay], check=True)
    includes = [ggml / "include", ggml / "src", sd / "include", sd / "examples",
                sd / "examples/common", sd / "examples/cli", sd / "thirdparty", sd / "src"]
    flags = ["-std=c++17", *["-I" + str(path) for path in includes]]
    subprocess.run(["c++", *flags, "-fsyntax-only", overlay / "examples/cli/main.cpp"], check=True)
    binary = Path(temp) / "fixture"
    subprocess.run(["c++", *flags, "-pthread", "-ffunction-sections", "-fdata-sections", "-Wl,--gc-sections",
                    root / "tests/wan-fixture.cpp", overlay / "ggml/src/ggml-backend.cpp",
                    overlay / "examples/common/media_io.cpp", sd / "examples/common/log.cpp", "-o", binary], check=True)
    subprocess.run(["node", "--import", "tsx", "tests/wan-engineering.mjs", binary], cwd=root, check=True)
