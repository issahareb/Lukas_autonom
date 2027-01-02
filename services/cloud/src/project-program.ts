// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// This program runs only as lukas inside offline(). The entire account disk is
// the trust boundary. Project folders are organizational, not separate tenants.
export const projectName = (s:unknown):s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(s);
export const projectProgram = String.raw`
import os,sys,subprocess as sp, tempfile,shutil,json,hashlib,base64,pty
from pathlib import Path
action, project, request=sys.argv[1:4]
root=Path.cwd()
def safe_dir(p):
    p.mkdir(exist_ok=True)
    if p.is_symlink() or not p.is_dir(): sys.exit('Unsafe directory')
    return p
projects=safe_dir(root/'projects')
history=safe_dir(safe_dir(root/'.lukas-history')/project)
folder=projects/project
def git(*args,**kw):
    return sp.check_output(['git',*args],**kw)
def backup():
    tmp=history/('.tmp-'+request)
    sp.run(['cp','-a','--reflink=auto','--',str(folder),str(tmp)],check=True)
    tmp.rename(history/request)
    copies=sorted([p for p in history.iterdir() if len(p.name)==36 and not p.is_symlink() and p.is_dir()],key=lambda p:p.stat().st_ctime_ns,reverse=True)
    for old in copies[5:]: shutil.rmtree(old)
def relative(s):
    parts=s.split('/')
    if any(v in ('','.','..') or v.lower()=='.git' for v in parts) or len(s)>500: sys.exit('Invalid path')
    p=folder
    for v in parts:
        p=p/v
        if p.is_symlink(): sys.exit('Symbolic link')
    return p
def read(p):
    if not p.is_file() or p.stat().st_size>262144: sys.exit('Expected a regular file up to 256 KiB')
    return p.read_bytes()
def sha(b): return hashlib.sha256(b).hexdigest()
if action=='checkout':
    if folder.exists() or folder.is_symlink(): sys.exit('Choose a new project for checkout')
    tmp=Path(tempfile.mkdtemp(dir=projects))
    try:
        os.chdir(tmp)
        commit=sys.argv[4]
        git('init','-q','-b','lukas/work')
        Path('.git/shallow').write_text(commit+'\n')
        git('index-pack','--stdin',stdin=sys.stdin.buffer)
        git('reset','--hard',commit)
        git('fsck','--no-dangling')
        tmp.rename(folder)
        print(commit)
    finally:
        if tmp.exists(): shutil.rmtree(tmp)
    sys.exit(0)
if action=='restore':
    archive=history/sys.argv[4]
    if archive.is_symlink() or not archive.is_dir(): sys.exit('Missing snapshot')
    dest=projects/sys.argv[5]
    if dest.exists() or dest.is_symlink(): sys.exit('Choose a new project')
    sp.run(['cp','-a','--reflink=auto','--',str(archive),str(dest)],check=True)
    print(dest.name)
    sys.exit(0)
if action=='create':
    folder.mkdir()
    os.chdir(folder)
    git('init','-q','-b','main')
    git('-c','user.name=Lukas','-c','user.email=workspace@localhost','commit','--allow-empty','-qm','Initial project')
    print(project)
    sys.exit(0)
if folder.is_symlink() or not folder.is_dir(): sys.exit('Create or import the project first')
os.chdir(folder)
prefix='/opt/lukas/project-'+project
for key,entry in [('PATH',prefix+'/node_modules/.bin:'+prefix+'/py/bin'),('NODE_PATH',prefix+'/node_modules'),('PYTHONPATH',prefix+'/py')]:
    os.environ[key]=entry+':'+os.environ.get(key,'')
if action=='snapshots':
    print('\n'.join(p.name for p in sorted(history.iterdir(),key=lambda f:f.lstat().st_ctime_ns,reverse=True) if len(p.name)==36))
elif action=='snapshot':
    backup()
    print(request)
elif action=='changes':
    sp.run(['git','status','--short','--branch'],check=True)
    sp.run(['git','diff','--no-ext-diff','--no-textconv',sys.argv[4] if len(sys.argv)>4 else 'HEAD','--'],check=True)
elif action=='export':
    base=sys.argv[4]
    env=dict(os.environ,GIT_INDEX_FILE=str(Path(tempfile.mkdtemp())/'index'))
    git('read-tree',base,env=env)
    git('add','-A','--','.',':(exclude)node_modules',env=env)
    paths=git('diff','--cached','--name-only','--no-renames','-z',base,'--',env=env).split(b'\0')[:-1]
    if len(paths)>100: sys.exit('Too many changes for a single review')
    result=[]
    for raw in paths:
        name=raw.decode()
        p=relative(name)
        if p.exists():
            content=read(p).decode('utf-8')
            mode='100755' if p.stat().st_mode & 0o111 else '100644'
            result.append(dict(path=name,content=content,mode=mode))
        else: result.append(dict(path=name,remove=True))
    print(json.dumps(result,ensure_ascii=False))
elif action=='setup':
    plan={}
    locked={}
    if Path('package-lock.json').is_file() and relative('package-lock.json').stat().st_size<=8000000:
        locked=json.loads(relative('package-lock.json').read_text()).get('packages',{})
    if Path('package.json').is_file():
        cfg=json.loads(read(relative('package.json')))
        deps={**cfg.get('dependencies',{}),**cfg.get('devDependencies',{})}
        plan['npm']=[k+'@'+locked.get('node_modules/'+k,{}).get('version',v) for k,v in deps.items()]
        plan['scripts']=list(cfg.get('scripts',{}))
    if Path('requirements.txt').is_file():
        plan['pip']=[l.strip() for l in read(relative('requirements.txt')).decode().splitlines() if l.strip() and not l.strip().startswith('#')]
    plan['missing']=[pkg for manifest,binary,pkg in [('tsconfig.json','tsc','node-typescript'),('go.mod','go','golang-go'),('Cargo.toml','cargo','cargo'),('pom.xml','mvn','maven'),('build.gradle','gradle','gradle'),('composer.json','php','php-cli')] if Path(manifest).exists() and not shutil.which(binary)]
    plan['locks']=[p for p in ['package-lock.json','pnpm-lock.yaml','yarn.lock','poetry.lock','Cargo.lock','go.sum','composer.lock'] if Path(p).exists()]
    print(json.dumps(plan))
elif action in ('open','edit','download'):
    job=json.load(sys.stdin)
    p=relative(job['name'])
    if action=='open':
        data=read(p)
        print(json.dumps(dict(name=job['name'],sha=sha(data),text=data.decode()),ensure_ascii=False))
    else:
        expected=job.get('sha','')
        if (sha(read(p)) if p.exists() else '')!=expected: sys.exit('File changed. Reopen before editing.')
        backup()
        p.parent.mkdir(parents=True,exist_ok=True)
        data=base64.b64decode(job['source']) if action=='download' else job['source'].encode()
        with tempfile.NamedTemporaryFile(dir=p.parent,delete=False) as f:
            f.write(data)
            if p.exists(): os.fchmod(f.fileno(),p.stat().st_mode & 0o777)
        os.replace(f.name,p)
        print(sha(data))
elif action in ('terminal','interactive'):
    backup()
    os.environ.update(TERM='dumb',PS1='$ ',GIT_TERMINAL_PROMPT='0',
                      GIT_AUTHOR_NAME='Lukas',GIT_AUTHOR_EMAIL='workspace@localhost',
                      GIT_COMMITTER_NAME='Lukas',GIT_COMMITTER_EMAIL='workspace@localhost')
    modules=Path(prefix)/'node_modules'
    local=Path('node_modules')
    if modules.is_dir() and not local.exists() and not local.is_symlink():
        local.symlink_to(modules,target_is_directory=True)
        if Path('.git/info').is_dir():
            with open('.git/info/exclude','a') as ignores: ignores.write('\n/node_modules\n')
    if action=='interactive':
        sys.exit(os.waitstatus_to_exitcode(pty.spawn(['/bin/bash','--noprofile','--norc','-i'])))
    command=sys.stdin.read()
    if not command.strip(): sys.exit('Missing script')
    os.execl('/bin/bash','bash','--noprofile','--norc','-c',command)
else: sys.exit('Unknown action')
`;
