import contextlib
import json
from types import SimpleNamespace

import pytest

import fetch_tiles
import upload_tiles


class FakeStore:
    def __init__(self):
        self.files = {}

    def put_blob(self, path, body, *, access, **_):
        assert access == "private"
        self.files[path] = body if isinstance(body, bytes) else body.read()

    def get_blob(self, path, *, access):
        return SimpleNamespace(body=self.files[path])

    @contextlib.contextmanager
    def stream_blob(self, path, *, access):
        data = self.files[path]
        yield iter([data[:1000], data[1000:]])


@pytest.fixture
def store(monkeypatch):
    fake = FakeStore()
    monkeypatch.setattr(upload_tiles, "blob", fake)
    monkeypatch.setattr(fetch_tiles, "blob", fake)
    return fake


def test_upload_then_fetch(tile_path, tmp_path, store):
    upload_tiles.upload(tile_path.parent)
    meta = fetch_tiles.fetch(tmp_path)
    assert (tmp_path / "tiles.tar").read_bytes() == tile_path.read_bytes()
    assert json.loads((tmp_path / "tiles.json").read_text())["sha256"] == meta["sha256"]


def test_damaged_download_is_refused(tile_path, tmp_path, store):
    meta = upload_tiles.upload(tile_path.parent)
    store.files[meta["pathname"]] += b"x"
    with pytest.raises(SystemExit, match="damaged"):
        fetch_tiles.fetch(tmp_path)
    assert not list(tmp_path.glob("tiles.tar*"))
