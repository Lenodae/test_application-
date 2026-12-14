# Isolated macOS integration test; never injects faults into the personal instance.
from pathlib import Path
import json,os,subprocess,time
root=Path(__file__).resolve().parents[2]
app=root/'Mac小组件/dist/留白.app'
temp=Path(subprocess.check_output(['getconf','DARWIN_USER_TEMP_DIR'],text=True).strip())
cases={'healthy':[], 'main':['--diagnostics-block-main'], 'web':['--diagnostics-block-web']}
pids={}
for name,args in cases.items():
 subprocess.run(['open','-n',str(app),'--args','--diagnostics-fixture','--diagnostics-scenario',name,*args],check=True)
start=time.monotonic()
while time.monotonic()-start<8:
 lines=subprocess.check_output(['ps','-axo','pid=,command='],text=True).splitlines()
 for name in cases:
  found=[int(line.strip().split(None,1)[0]) for line in lines if '/Contents/MacOS/Liubai ' in line and '--diagnostics-fixture' in line and '--diagnostics-scenario '+name in line]
  if len(found)==1: pids[name]=found[0]
 if len(pids)==3: break
 time.sleep(.5)
assert len(pids)==3, 'Three isolated fixture processes must launch'
while time.monotonic()-start<33: time.sleep(.5)
results={}
allowed={'schema','pid','version','startedAt','writtenAt','mainHeartbeatAt','webHeartbeatAt','webReady','sleeping','wakeAt','saveStatus','webTerminations'}
for name,pid in pids.items():
 file=temp/f'liubai-test-{pid}'/'health'/f'health-{pid}.json'
 d=json.loads(file.read_text()); now=time.time()
 ages={key:round(now-d[key],2) for key in ['writtenAt','mainHeartbeatAt','webHeartbeatAt']}
 assert set(d)<=allowed, 'Unexpected fields could expose personal data'
 assert file.stat().st_mode&0o777==0o600
 assert ages['writtenAt']<8 and d['webReady'], (name,ages)
 if name=='main': assert ages['mainHeartbeatAt']>20, ages
 else: assert ages['mainHeartbeatAt']<8, (name,ages)
 if name=='web': assert ages['webHeartbeatAt']>20, ages
 if name=='healthy': assert ages['webHeartbeatAt']<12, ages
 results[name]=ages
print(json.dumps({'ok':True,'liveFaultInjection':results,'privateState':'isolated','healthFilePermissions':'0600'},indent=2),flush=True)
while time.monotonic()-start<55:
 lines=subprocess.check_output(['ps','-axo','pid='],text=True).splitlines()
 active=set(int(s.strip()) for s in lines)
 if all(pid not in active for pid in pids.values()): break
 time.sleep(.5)
assert all(pid not in active for pid in pids.values()), 'Fixture failed to exit'
print('All three fixtures exited normally.',flush=True)
