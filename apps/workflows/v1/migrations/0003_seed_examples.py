"""A fresh install starts with the example workflows (../examples/*.md copied into data/)."""

import shutil
from pathlib import Path

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"


def up(con, data_dir):
    if any(data_dir.glob("*.md")) or (data_dir / ".trash").exists() or (data_dir / "folders.json.imported").exists():
        return  # there is data already: not a fresh install
    for f in sorted(EXAMPLES.glob("*.md")):
        shutil.copyfile(f, data_dir / f.name)
