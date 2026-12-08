"""Représentation de la quantité déclarée d’une prestation aux frontières JSON."""
from decimal import Decimal, InvalidOperation


def readable_quantity(value):
    if not isinstance(value, Decimal):
        return value
    # Un navigateur peut relire ces nombres sans les changer. Conserver les
    # autres sous forme décimale explicite, y compris les témoins historiques.
    if (not value.is_finite() or value.copy_abs() >= 2**53
            or Decimal(str(float(value))) != value):
        return str(value)
    return value


def writable_quantity(value, previous):
    if value is None or value == "":
        return None
    try:
        quantity = Decimal(str(value).replace(",", "."))
    except InvalidOperation:
        raise ValueError("La quantité déclarée doit être un nombre.") from None
    if not quantity.is_finite() and not (value in ("NaN", "Infinity", "-Infinity") and previous == value):
        raise ValueError("La nouvelle quantité déclarée doit être un nombre fini.")
    return str(quantity)
