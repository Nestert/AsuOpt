#!/usr/bin/env python3
"""Package completed builds in a new directory; never copy live data or secrets."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
from datetime import datetime, timezone


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def build(workspace, destination):
    workspace = workspace.resolve()
    destination = destination.absolute()
    if destination.exists():
        raise ValueError('Release destination must be new')
    node = subprocess.run(['node', '--version'], check=True, text=True, capture_output=True).stdout.strip()
    if not node.startswith('v24.'):
        raise ValueError('Build with Node.js 24')
    sources = {
        'server/dist': workspace / 'server/dist',
        'client': workspace / 'client/dist',
        'server/package.json': workspace / 'server/package.json',
        'server/package-lock.json': workspace / 'server/package-lock.json',
        'server/requirements.txt': workspace / 'server/requirements.txt',
        'scripts': workspace / 'scripts',
        'docs': workspace / 'docs',
        '.nvmrc': workspace / '.nvmrc',
        'README.md': workspace / 'README.md',
    }
    if (workspace / 'deploy').is_dir():
        sources['deploy'] = workspace / 'deploy'
    if (workspace / 'AGENTS.md').is_file():
        sources['AGENTS.md'] = workspace / 'AGENTS.md'
    for relative in ['server/dist/server.js', 'server/dist/workers/extract_pdf_text.py', 'server/dist/workers/pdf_inspection.py',
                     'server/dist/assets/fonts/DejaVuSans.ttf', 'server/dist/assets/openapi.json', 'client/dist/index.html']:
        if not (workspace / relative).is_file():
            raise ValueError(f'Build asset missing: {relative}')
    entries = {}
    for relative, source in sources.items():
        if not source.exists():
            raise ValueError(f'Packaging source missing: {relative}')
        files = list(source.rglob('*')) if source.is_dir() else [source]
        for file in files:
            if file.is_symlink():
                raise ValueError(f'Packaging symlinks is prohibited: {file}')
            if not file.is_file() or '__pycache__' in file.parts or file.suffix in ('.pyc', '.pyo'):
                continue
            if source.is_dir():
                target = Path(relative) / file.relative_to(source)
            else:
                target = Path(relative)
            if file.name.startswith('.env') or file.suffix in ('.sqlite', '.sqlite3') or 'node_modules' in file.parts or 'uploads' in file.parts:
                raise ValueError(f'Runtime data must remain outside the release: {file}')
            entries[target.as_posix()] = file
    original_hashes = {relative: sha256(source) for relative, source in entries.items()}
    try:
        destination.mkdir(parents=True)
        for relative, source in sorted(entries.items()):
            target = destination / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            if sha256(source) != original_hashes[relative] or sha256(target) != original_hashes[relative]:
                raise ValueError(f'Build changed while packaging: {relative}')
        manifest = {'formatVersion': 1, 'createdAt': datetime.now(timezone.utc).isoformat(), 'nodeVersion': node,
                    'files': {relative: {'sha256': sha256(destination / relative), 'size': (destination / relative).stat().st_size}
                              for relative in sorted(entries)}}
        (destination / 'release-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        return manifest
    except Exception:
        (destination / 'INCOMPLETE').write_text('Packaging failed. Do not deploy.\n')
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    result = build(args.workspace, args.output)
    print(json.dumps({'release': str(args.output.absolute()), 'files': len(result['files']), 'nodeVersion': result['nodeVersion']}))


if __name__ == '__main__':
    main()
