"""Package the prebuilt server UI and first control/agent slice. No credentials or source ZIPs."""
from pathlib import Path
import hashlib,json,tarfile,shutil,sys
root=Path(__file__).resolve().parent.parent
version='0.1.0-alpha.101'
staging=root/'release'/version
if staging.exists():shutil.rmtree(staging)
staging.mkdir(parents=True)
for name in ['server','installer','build']:
 for source in (root/name).rglob('*'):
  if not source.is_file() or source.suffix in ['.zip','.gz'] or source.name.startswith('.env') or source.name=='bootstrap.sh':continue
  if name=='build' and source.name.endswith('prototype.html'):continue
  target=staging/source.relative_to(root);target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,target)
  if source.suffix=='.sh':target.chmod(0o755)
# The server mode marker must occur in a compiled client chunk, never just in metadata.
assert any('Passwords are hashed on your VPS.' in p.read_text() for p in (staging/'build').rglob('*.js')), 'Run npm run build:server first.'
files={p.relative_to(staging).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(staging.rglob('*')) if p.is_file()}
(staging/'release.json').write_text(json.dumps({'version':version,'mode':'server','minPlatform':'0.1.0-alpha.9','files':files},indent=2)+'\n')
(staging/'version.txt').write_text(version+'\n')
archive=root/'release'/f'vps-manager-{version}.tar.gz'
# Reproducible archive: fixed mtimes, no owner metadata, gzip header without a timestamp.
import gzip,io
raw=io.BytesIO()
with tarfile.open(fileobj=raw,mode='w')as tar:
 for path in sorted(staging.rglob('*')):
  if not path.is_file():continue
  info=tarfile.TarInfo(path.relative_to(staging).as_posix())
  data=path.read_bytes()
  info.size=len(data);info.mtime=0;info.mode=0o755 if path.suffix=='.sh' else 0o644;info.uid=0;info.gid=0;info.uname='';info.gname=''
  tar.addfile(info,io.BytesIO(data))
raw.seek(0)
with open(archive,'wb')as out:
 with gzip.GzipFile(fileobj=out,mode='wb',mtime=0)as gz:gz.write(raw.getvalue())
sha=hashlib.sha256(archive.read_bytes()).hexdigest()
(archive.parent/'SHA256SUMS').write_text(sha+'  '+archive.name+'\n')
print(json.dumps({'archive':str(archive),'sha256':sha,'version':version,'files':len(files)}))
