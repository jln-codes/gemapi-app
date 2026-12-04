"""Serveur HTTP de recette partagé, limité à la boucle locale et à un port éphémère."""
from contextlib import contextmanager
import socket
import threading
import time

import requests
import uvicorn


@contextmanager
def http_client(app):
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{sock.getsockname()[1]}"

    class Client:
        def request(self, method, url, **kwargs):
            return requests.request(method, base_url + url, timeout=10, **kwargs)

        def get(self, url, **kwargs):
            return self.request("GET", url, **kwargs)

        def post(self, url, **kwargs):
            return self.request("POST", url, **kwargs)

        def put(self, url, **kwargs):
            return self.request("PUT", url, **kwargs)

    try:
        for _ in range(200):
            if server.started:
                break
            time.sleep(0.025)
        assert server.started
        yield Client()
    finally:
        server.should_exit = True
        thread.join(timeout=5)
        sock.close()
