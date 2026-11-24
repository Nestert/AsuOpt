#!/usr/bin/env python3
"""Verify every packaged asset and the split client/server runtime contract."""
import argparse
import json
import re
from pathlib import Path
from build_release import sha256

FONT = 'server/dist/assets/fonts/DejaVuSans.ttf'
FONT_LICENSE = 'server/dist/assets/fonts/DejaVu-LICENSE.txt'


def verify(release):
    if (release / 'INCOMPLETE').exists():
        raise ValueError('Release is incomplete')
    manifest = json.loads((release / 'release-manifest.json').read_text())
    if manifest.get('formatVersion') != 1 or not manifest.get('nodeVersion', '').startswith('v24.'):
        raise ValueError('Unsupported release manifest')
    for relative, expected in manifest['files'].items():
        path = Path(relative)
        file = release / path
        if path.is_absolute() or '..' in path.parts or file.is_symlink() or not file.resolve().is_relative_to(release.resolve()):
            raise ValueError(f'Invalid packaged path: {relative}')
        if not file.is_file() or sha256(file) != expected['sha256'] or file.stat().st_size != expected['size']:
            raise ValueError(f'Checksum mismatch: {relative}')
    for relative in ['client/index.html', 'server/dist/server.js', 'server/dist/scripts/migrateVersioned.js',
                     'server/dist/routes/healthRoutes.js', 'server/dist/workers/extract_pdf_text.py', 'server/dist/workers/pdf_inspection.py',
                     FONT, FONT_LICENSE, 'server/dist/assets/openapi.json', 'server/package-lock.json', 'server/requirements.txt']:
        if relative not in manifest['files']:
            raise ValueError(f'Required asset missing: {relative}')
    with (release / FONT).open('rb') as font:
        if font.read(4) != b'\x00\x01\x00\x00':
            raise ValueError('Invalid packaged TrueType font')
    if any(relative.startswith('server/dist/assets/') and relative.endswith('.html') for relative in manifest['files']):
        raise ValueError('Unexpected client HTML in server assets')
    package = json.loads((release / 'server/package.json').read_text())
    if package.get('engines', {}).get('node') != '24.x' or package.get('scripts', {}).get('start') != 'node dist/server.js':
        raise ValueError('Invalid server launch contract')
    builtins = {'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'events', 'fs', 'http', 'http2', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'querystring', 'readline', 'stream', 'string_decoder', 'timers', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib'}
    production = set(package.get('dependencies', {}))
    for relative in manifest['files']:
        if relative.startswith('server/dist/') and relative.endswith('.js'):
            for module in re.findall(r'require\([\"\']([^\"\']+)[\"\']\)', (release / relative).read_text()):
                if module.startswith(('.', 'node:')):
                    continue
                name = '/'.join(module.split('/')[:2]) if module.startswith('@') else module.split('/')[0]
                if name not in production and name not in builtins:
                    raise ValueError(f'Runtime import missing from production dependencies: {module} in {relative}')
    openapi = json.loads((release / 'server/dist/assets/openapi.json').read_text())
    if not str(openapi.get('openapi', '')).startswith('3.') or not all(path in openapi.get('paths', {}) for path in ['/api/health/live', '/api/health/ready']):
        raise ValueError('Invalid built OpenAPI asset')
    forbidden = [relative for relative in manifest['files'] if Path(relative).name.startswith('.env') or
                 Path(relative).suffix in ('.sqlite', '.sqlite3') or 'uploads' in Path(relative).parts or 'node_modules' in Path(relative).parts]
    if forbidden:
        raise ValueError('Runtime data embedded in release')
    return {'verified': True, 'files': len(manifest['files']), 'nodeVersion': manifest['nodeVersion'],
            'splitClientServer': True, 'workerIncluded': True, 'fontIncluded': True, 'openapiIncluded': True, 'runtimeImportsVerified': True, 'runtimeDataEmbedded': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(args.release)))


if __name__ == '__main__':
    main()
