#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline store checks. Optional archive check compares what Xcode actually packaged."""
import argparse, os, plistlib, re, subprocess, tempfile
from pathlib import Path
root = Path(__file__).resolve().parents[1]
def check(ok, why):
    if not ok:
        raise SystemExit(why)
def plist(path):
    return plistlib.loads(path.read_bytes())
def valid_host(host):
    return bool(len(host) <= 253 and re.fullmatch(r'(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.)+[a-z]{2,63}', host)
        and not host.endswith(('.local','.localhost','.invalid','.test','.example','.internal','.home','.lan','.arpa')))
args = argparse.ArgumentParser()
args.add_argument('--archive', type=Path)
args.add_argument('--cloud', default='')
args.add_argument('--upload', choices=['testers','cloud','self-hosted'])
a = args.parse_args()
if a.upload:
    check((a.upload != 'self-hosted') == bool(a.cloud), 'Listing and LUKAS_CLOUD disagree')
if a.upload in ('testers','cloud'):
    check(not re.search(r'(^|\.)example\.(com|org|net)$', a.cloud), 'No example domains on upload')
if a.cloud:
    check(valid_host(a.cloud), 'LUKAS_CLOUD must be a public DNS host only')
key='NSPrivacyCollectedDataType'
names='Name EmailAddress UserID PurchaseHistory PhotosorVideos OtherUserContent OtherUsageData EmailsOrTextMessages OtherDataTypes ProductInteraction SearchHistory CustomerSupport DeviceID'.split()
# The address for notifications also goes to the L.U.K.A.S. service when the server is one's own. It is not tied to a person.
apart={'DeviceID'}
personal={'Name','OtherDataTypes','OtherUserContent','EmailsOrTextMessages'}
sources=[root/'Lukas/PrivacyInfo.xcprivacy', root/'store/self-hosted/PrivacyInfo.xcprivacy']
for i,path in enumerate(sources):
    d=plist(path)
    check(d['NSPrivacyTracking'] is False and d['NSPrivacyTrackingDomains']==[], 'Tracking changed')
    check(d['NSPrivacyAccessedAPITypes']==[{'NSPrivacyAccessedAPIType':'NSPrivacyAccessedAPICategoryUserDefaults','NSPrivacyAccessedAPITypeReasons':['CA92.1']}], 'Recheck required reasons')
    rows=d[key+'s']
    check(sorted(x[key] for x in rows)==sorted(key+n for n in (names if i==0 else apart)), 'Wrong manifest categories')
    for row in rows:
        check(row[key+'Linked'] is (row[key][len(key):] not in apart) and row[key+'Tracking'] is False, 'Linkage/tracking mismatch')
        check(row[key+'Purposes']==[key+'PurposeAppFunctionality']+([key+'PurposeProductPersonalization'] if row[key][len(key):] in personal else []), 'Purpose mismatch')
with tempfile.TemporaryDirectory() as work:
    output=Path(work)/'PrivacyInfo.xcprivacy'
    for host in ['', 'account.example.org','']:
        subprocess.run(['bash', str(root/'scripts/privacy.sh')],env=dict(os.environ,LUKAS_CLOUD=host,SCRIPT_INPUT_FILE_0=str(sources[0]),SCRIPT_INPUT_FILE_1=str(sources[1]),SCRIPT_OUTPUT_FILE_0=str(output)),check=True)
        check(plist(output)==plist(sources[0 if host else 1]), 'Wrong build profile')
usage=['NS'+name+'UsageDescription' for name in ('Camera','Microphone','FaceID','LocalNetwork')]
pbx=(root/'Lukas.xcodeproj/project.pbxproj').read_text()
for k in usage:
    check(pbx.count('INFOPLIST_KEY_'+k+' =')==2,'Missing base '+k)
    for locale in ['de','en']:
        s=(root/f'Lukas/{locale}.lproj/InfoPlist.strings').read_text()
        check(re.search('"'+k+r'"\s*=\s*"[^"]+";',s), 'Missing translation '+k)
check('PrivacyInfo.xcprivacy,' in pbx and 'scripts/privacy.sh' in pbx,'Missing manifest phase')
check(plist(root/'Lukas.entitlements')['com.apple.developer.applesignin']==['Default'],'Missing Apple entitlement')
if a.archive:
    app=a.archive/'Products/Applications/Lukas.app'
    actual=plist(app/'Info.plist')
    check(actual.get('LukasCloud','')==a.cloud and actual.get('CFBundleIdentifier')=='digital.hareb.lukas','Wrong host / bundle')
    check(plist(app/'PrivacyInfo.xcprivacy')==plist(sources[0 if a.cloud else 1]),'Incorrect archived manifest')
    check(all(actual.get(k) for k in usage),'Archived usage descriptions missing')
    check(int(re.search(r'iphoneos(\d+)',actual['DTSDKName'])[1])>=26,'SDK below 26')
    check(actual['UIDeviceFamily']==[1],'Review iPad screenshots')
    print('Archived host, SDK, target, purpose strings and manifest checked')
print('Source privacy profiles, selection and purpose strings OK')
