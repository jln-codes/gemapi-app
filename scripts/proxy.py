"""Contrat du frontal HTTPS et de son réseau dédié à une instance."""
from ipaddress import IPv4Address, IPv4Network
import re
import tomllib


def https_host(origin):
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if not re.fullmatch(rf"https://{label}(?:\.{label})+", origin) or len(origin) > 261:
        raise ValueError("Origine HTTPS attendue avec un nom DNS canonique et le port standard.")
    return origin.removeprefix("https://")


PRIVATE_RANGES = tuple(map(IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def settings(path, origin):
    host = https_host(origin)
    with path.open("rb") as stream:
        config = tomllib.load(stream)
    if set(config) != {"network", "front", "backend"} or not all(isinstance(v, str) for v in config.values()):
        raise ValueError("Le frontal attend trois chaînes network, front et backend.")
    network = config["network"]
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", network):
        raise ValueError("Nom du réseau frontal incorrect.")
    edge = IPv4Address(config["front"])
    subnet = IPv4Network(config["backend"])
    if (subnet.prefixlen != 29 or edge in subnet
            or not any(subnet.subnet_of(block) for block in PRIVATE_RANGES)
            or not any(edge in block for block in PRIVATE_RANGES)):
        raise ValueError("Prévoir une adresse privée du frontal et un réseau privé /29 distinct.")
    return {
        "GEMAPI_EDGE_NETWORK": network,
        "GEMAPI_EDGE_ADDRESS": str(edge),
        "GEMAPI_SITE_HOST": host,
        "GEMAPI_BACKEND_NETWORK": str(subnet),
        "GEMAPI_CADDY_ADDRESS": str(subnet[2]),
        "GEMAPI_WEB_POOL": str(subnet[4]) + "/30",
    }
