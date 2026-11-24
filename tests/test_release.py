import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from build_release import build
from verify_release import verify


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.workspace = self.root / 'workspace'
        assets = ['server/dist/server.js', 'server/dist/scripts/migrateVersioned.js',
                  'server/dist/routes/healthRoutes.js', 'server/dist/workers/extract_pdf_text.py', 'server/dist/workers/pdf_inspection.py',
                  'server/dist/assets/fonts/DejaVuSans.ttf', 'server/dist/assets/fonts/DejaVu-LICENSE.txt',
                  'server/dist/assets/openapi.json', 'client/dist/index.html',
                  'server/package-lock.json', 'server/requirements.txt', 'scripts/helper.py',
                  'docs/deployment.md', '.nvmrc', 'README.md']
        for name in assets:
            file = self.workspace / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('test asset')
        (self.workspace / 'server/dist/assets/fonts/DejaVuSans.ttf').write_bytes(b'\x00\x01\x00\x00test asset')
        (self.workspace / 'server/package.json').write_text(json.dumps({'engines': {'node': '24.x'}, 'scripts': {'start': 'node dist/server.js'}}))
        (self.workspace / 'server/dist/assets/openapi.json').write_text(json.dumps({'openapi':'3.0.0','paths':{'/api/health/live':{},'/api/health/ready':{}}}))
        self.node = patch('build_release.subprocess.run', return_value=subprocess.CompletedProcess([], 0, 'v24.21.0\n'))
        self.node.start()

    def tearDown(self):
        self.node.stop()
        self.temporary.cleanup()

    def test_split_package_and_every_asset_checksum(self):
        release = self.root / 'release'
        build(self.workspace, release)
        self.assertTrue(verify(release)['splitClientServer'])
        self.assertFalse((release / 'server/database.sqlite').exists())
        self.assertFalse((release / 'client/dist').exists())
        (release / 'server/dist/assets/fonts/DejaVuSans.ttf').write_text('corrupted')
        with self.assertRaisesRegex(ValueError, 'Checksum mismatch'):
            verify(release)

    def test_existing_destination_and_missing_build_are_not_modified(self):
        release = self.root / 'release'
        release.mkdir()
        sentinel = release / 'sentinel'
        sentinel.write_text('keep')
        with self.assertRaisesRegex(ValueError, 'must be new'):
            build(self.workspace, release)
        self.assertEqual(sentinel.read_text(), 'keep')
        (self.workspace / 'client/dist/index.html').unlink()
        with self.assertRaisesRegex(ValueError, 'Build asset missing'):
            build(self.workspace, self.root / 'new')
        self.assertFalse((self.root / 'new').exists())

    def test_a_checksum_cannot_certify_html_disguised_as_a_font(self):
        (self.workspace / 'server/dist/assets/fonts/DejaVuSans.ttf').write_text('<!doctype html>')
        release = self.root / 'release'
        build(self.workspace, release)
        with self.assertRaisesRegex(ValueError, 'Invalid packaged TrueType font'):
            verify(release)

    def test_runtime_data_and_symlinks_cannot_enter_build(self):
        dangerous = self.workspace / 'server/dist/database.sqlite'
        dangerous.write_text('data')
        with self.assertRaisesRegex(ValueError, 'Runtime data'):
            build(self.workspace, self.root / 'release')
        dangerous.unlink()
        (self.workspace / 'server/dist/link').symlink_to(self.workspace / '.nvmrc')
        with self.assertRaisesRegex(ValueError, 'symlinks'):
            build(self.workspace, self.root / 'release')

    def test_forged_manifest_paths_and_missing_runtime_assets_are_rejected(self):
        release = self.root / 'release'
        build(self.workspace, release)
        manifest_path = release / 'release-manifest.json'
        manifest = json.loads(manifest_path.read_text())
        manifest['files']['../outside'] = {'sha256': 'fake', 'size': 0}
        manifest_path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, 'Invalid packaged path'):
            verify(release)
        del manifest['files']['../outside']
        del manifest['files']['server/dist/workers/extract_pdf_text.py']
        manifest_path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, 'Required asset missing'):
            verify(release)

    def test_runtime_imports_cannot_depend_on_development_only_packages(self):
        (self.workspace / 'server/dist/server.js').write_text('require("swagger-jsdoc");')
        release = self.root / 'release'
        build(self.workspace, release)
        with self.assertRaisesRegex(ValueError, 'Runtime import missing'):
            verify(release)
