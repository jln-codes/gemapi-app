"""Remplacer uniquement les fichiers inventoriés dans une installation autonome."""
import hashlib
import json
import os
from tempfile import NamedTemporaryFile

import demo_distribution as distribution
import demo_images
from demo_env import read_private, replace_private
from local_postgres import persist


def replace_file(source, destination, expected, staging):
    destination.parent.mkdir(parents=True, exist_ok=True)
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Le fichier source a changé pendant la copie : {destination.name}.")
    with NamedTemporaryFile(dir=staging, delete=False) as temporary:
        path = staging / os.path.basename(temporary.name)
        try:
            temporary.write(data)
            temporary.flush()
            os.fchmod(temporary.fileno(), 0o644)
            os.fsync(temporary.fileno())
            path.replace(destination)
        finally:
            path.unlink(missing_ok=True)


def update(source, target, private):
    if source == target or source.is_relative_to(target) or target.is_relative_to(source):
        raise ValueError("Décompresser le nouveau kit dans un répertoire distinct de l’installation.")
    if (private / "reset.json").exists():
        raise ValueError("Terminer la réinitialisation de la démonstration avant la mise à jour.")
    incoming = distribution.load(source, demo_images.REGISTRY)
    journal = private / "kit-update.json"
    installed = distribution.load(target, demo_images.REGISTRY, verify_files=False)
    previous = installed
    if journal.exists():
        pending = json.loads(read_private(journal))
        if pending["incoming"] != incoming:
            raise ValueError("Mise à jour interrompue. Relancer avec le même kit.")
        previous = distribution.validate_manifest(pending["previous"], demo_images.REGISTRY)
        if installed not in (previous, incoming):
            raise ValueError("Le manifeste installé ne correspond pas au journal de mise à jour.")
    if previous["revision"] == incoming["revision"] and previous != incoming:
        raise ValueError("Deux manifestes différents désignent la même révision.")
    if distribution.model_files(previous) != distribution.model_files(incoming):
        raise ValueError("Le modèle SQL a changé. Mise à jour en place incompatible.")
    # La reprise et l'installateur historique vérifient les copies des JPEG
    # dans le volume installé par rapport à ce plan.
    if distribution.media_fixture(previous) != distribution.media_fixture(incoming):
        raise ValueError("Le plan photographique de référence a changé. Vérification du volume installé incompatible.")
    old, new = previous["files"], incoming["files"]
    for name in sorted(old.keys() | new.keys()):
        path = target / name
        if path.resolve() != path or path.is_symlink():
            raise ValueError(f"Lien inattendu dans l’installation : {name}.")
        if path.exists():
            accepted = {old.get(name), new.get(name)} if journal.exists() else {old.get(name)}
            if distribution.file_digest(path) not in accepted:
                raise ValueError(f"Le kit refuse d’écraser un fichier local modifié : {name}.")
        elif name in old and (not journal.exists() or name in new):
            raise ValueError(f"Fichier distribué manquant dans l’installation : {name}.")
    demo_images.resolve(incoming["revision"], incoming["images"])
    if not journal.exists():
        persist(journal, json.dumps({"previous": previous, "incoming": incoming}).encode(), staging=private)
    for name, digest in sorted(new.items()):
        path = target / name
        if not path.exists() or distribution.file_digest(path) != digest:
            replace_file(source / name, path, digest, private)
    for name in sorted(old.keys() - new.keys()):
        (target / name).unlink(missing_ok=True)
    manifest_path = target / distribution.MANIFEST
    replace_private(manifest_path, read_private(manifest_path), json.dumps(incoming, indent=2) + "\n", staging=private)
    distribution.load(target, demo_images.REGISTRY)
    journal.unlink()
    print("Kit remplacé. Relancer l’installateur dans le répertoire de l’installation.")
