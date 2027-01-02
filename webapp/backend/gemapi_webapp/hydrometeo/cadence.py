"""Réglages techniques par archive. Seul le leader réévalue les échéances."""
import os

from .archive import digest, put, read

INTERVALS = {"radar": 120, "arome": 3600, "arpege": 3600, "hubeau": 900,
             "vigicrues": 900, "infoclimat": 3600}
EDITABLE = ("hubeau", "vigicrues")
CHOICES = (300, 900, 1800, 3600)


class Conflict(Exception):
    pass


def setting(name, default, low, high):
    n = int(os.getenv("HYDROMETEO_" + name) or default)
    if not low <= n <= high:
        raise ValueError("Réglage hors limites")
    return n


def validate(values):
    if (not isinstance(values, dict) or set(values) != set(EDITABLE)
            or any(type(v) is not int or v not in CHOICES for v in values.values())):
        raise ValueError("Fréquences invalides")


def effective(saved):
    seconds, warnings = {}, {}
    if saved is not None:
        validate(saved["values"])
    for source, default in INTERVALS.items():
        minimum = {"infoclimat": 3600, "radar": 60, "arome": 600, "arpege": 600}
        try:
            value = setting(source.upper() + "_SECONDS", default, minimum.get(source, 300), 86400)
            if source in EDITABLE and value not in CHOICES:
                raise ValueError
        except ValueError:
            value = None
            warnings[source] = "Réglage opérateur invalide"
        if saved and source in EDITABLE:
            if value is not None and value != saved["values"][source]:
                warnings[source] = "Priorité au réglage enregistré"
            value = saved["values"][source]
        seconds[source] = value
    return dict(seconds=seconds, warnings=warnings, revision=digest([saved, seconds]))


def save(store, values, revision):
    validate(values)
    with store.connection(True) as db:
        saved = read(db, "cadence")
        current = effective(saved)
        if current["revision"] != revision:
            raise Conflict
        if saved and saved["values"] == values:
            return current
        record = dict(values=values, version=saved["version"] + 1 if saved else 1)
        put(db, "cadence", record)
        return effective(record)


def reschedule(store, jobs, seconds, now):
    """Sous flock, après un éventuel travail en vol, jamais depuis la requête."""
    changed = [s for s in EDITABLE if s in jobs and seconds[s] and
               jobs[s].get("interval") != seconds[s]]
    if not changed:
        return
    with store.connection(True) as db:
        for source in changed:
            job, interval = jobs[source], seconds[source]
            previous = job.get("interval", 300)
            job["interval"] = interval
            key = "river" if source == "hubeau" else "flood"
            state = read(db, key, {})
            batches = state.get("lots", []) if key == "river" else [state]
            deadlines = []
            for batch in batches:
                if batch.get("next"):
                    last = batch.get("last", batch["next"] - previous)
                    batch["next"] = max(now + 30, last + interval)
                deadlines.append(batch.get("next", 0))
            if state:
                put(db, key, state)
            # Une découverte peut attendre. Les détails, corrections et dettes
            # ont leur propre tour court et ne doivent pas être repoussés.
            if job.get("next") and not job.get("running"):
                due = min(deadlines, default=job.get("attempt", now) + interval)
                if state.get("pending") or job["next"] <= job.get("success", 0) + 31:
                    due = min(due, job["next"])
                job["next"] = max(job.get("retry") or 0, due)
        put(db, "jobs", jobs)
