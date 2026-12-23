from app.main import app
from app.routing.engine import get_engine
from fastapi.testclient import TestClient


def test_health(tile_path, monkeypatch):
    monkeypatch.setenv("VALHALLA_TILE_PATH", str(tile_path))
    get_engine.cache_clear()
    try:
        body = TestClient(app).get("/api/health").json()
    finally:
        get_engine.cache_clear()
    assert body == {"status": "ok", "engine_loaded": True, "tiles_date": "2027-01-01T00:00:00Z"}


def test_health_without_road_data(tmp_path, monkeypatch):
    monkeypatch.setenv("VALHALLA_TILE_PATH", str(tmp_path / "missing.tar"))
    get_engine.cache_clear()
    response = TestClient(app).get("/api/health")
    assert response.status_code == 503
    assert response.json()["code"] == "ROAD_DATA_MISSING"


def test_benchmark_is_off_by_default():
    assert TestClient(app).get("/api/benchmark").status_code == 404
