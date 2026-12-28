from fastapi.testclient import TestClient

from app.main import app


def test_next_dev_server_alternate_port_can_preflight_negotiation_request():
    with TestClient(app) as client:
        response = client.options(
            "/api/v1/negotiate/run",
            headers={
                "Origin": "http://127.0.0.1:3001",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:3001"
