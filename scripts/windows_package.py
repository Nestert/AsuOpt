"""Pack a local Windows x64 runtime, without any project data."""
import argparse
import shutil
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
for key in ('python','packages','exe','output'):
    parser.add_argument('--'+key, type=Path, required=True)
args = parser.parse_args()
with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)/'AsuOpt'
    runtime = folder/'python'
    runtime.mkdir(parents=True)
    for name in ('python.exe','python3.dll','python312.dll','vcruntime140.dll','vcruntime140_1.dll','LICENSE.txt'):
        shutil.copyfile(args.python/name, runtime/name)
    shutil.copyfile(runtime/'python.exe', runtime/'python3.exe')
    for name in ('DLLs','Lib'):
        shutil.copytree(args.python/name,runtime/name,
                        ignore=shutil.ignore_patterns('test','tests','__pycache__','site-packages','idlelib','tkinter'))
    shutil.copytree(args.packages,runtime/'Lib/site-packages',ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copytree(root/'client/build',folder/'web')
    shutil.copyfile(args.exe,folder/'AsuOpt.exe')
    (folder/'workers').mkdir()
    for worker in ('render_pdf_page.py','extract_pdf_text.py','export_signals_pdf.py','questionnaire_export.py'):
        shutil.copyfile(root/'server/src/workers'/worker,folder/'workers'/worker)
    for name in ('backup_workspace.py','pilot_migration.py','010_engineering.sql','011_loops.sql','012_workbooks.sql'):
        (folder/'scripts').mkdir(exist_ok=True)
        shutil.copyfile(root/'scripts'/name, folder/'scripts'/name)
    for number in range(5,10):
        migrations = Path('server/src/migrations')
        (folder/migrations).mkdir(exist_ok=True, parents=True)
        shutil.copy(next((root/migrations).glob(f'{number:03}_*.sql')),folder/migrations)
    shutil.copyfile(root/'scripts/AsuOpt.ps1',folder/'AsuOpt.ps1')
    guide = (root/'docs/user_guide.md').read_text(encoding='utf-8').split('## Архивное руководство', 1)[0]
    (folder/'user_guide.md').write_text(guide.replace('windows-pilot.md#','README.md#'), encoding='utf-8')
    readme = (root/'docs/windows-pilot.md').read_text(encoding='utf-8')
    (folder/'README.md').write_text(readme+'\n[Руководство по импорту Excel и CSV](user_guide.md)\n', encoding='utf-8')
    shutil.make_archive(str(args.output),'zip',tmp,'AsuOpt')
