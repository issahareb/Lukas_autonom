#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline store checks. Optional archive check compares what Xcode actually packaged."""
import argparse, os, plistlib, re, subprocess, sys, tempfile
from datetime import datetime, timezone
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
package = args.add_mutually_exclusive_group()
package.add_argument('--archive', type=Path)
package.add_argument('--payload', type=Path)
args.add_argument('--team')
args.add_argument('--build-number')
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

# A group is shared with the host, never with the other extension.
host_id = 'digital.hareb.lukas'
voice = 'group.digital.hareb.lukas.voice'
widgets = 'group.digital.hareb.lukas.widgets'
groups_key = 'com.apple.security.application-groups'
signin_key = 'com.apple.developer.applesignin'
extensions = {
    'VoiceScreen': 'com.apple.broadcast-services-upload',
    'LukasWidgets': 'com.apple.widgetkit-extension',
}
groups = {'Lukas': [voice, widgets], 'VoiceScreen': [voice], 'LukasWidgets': [widgets]}


def bundle_id(name):
    return host_id if name == 'Lukas' else f'{host_id}.{name}'


def check_rights(name, rights, origin):
    label = f'{name} ({origin})'
    check(sorted(rights.get(groups_key, [])) == sorted(groups[name]), f'{label}: wrong app groups')
    if name == 'Lukas':
        check(rights.get(signin_key) == ['Default'], f'{label}: missing Apple sign-in')
        check(rights.get('aps-environment') == 'production', f'{label}: wrong APNs environment')
    else:
        check(signin_key not in rights and 'aps-environment' not in rights,
              f'{label}: unexpected host capabilities')


def entitlement_path(name):
    return 'Lukas.entitlements' if name == 'Lukas' else f'{name}/{name}.entitlements'


def check_sources():
    # Keep the offline source check usable on non-Apple hosts, too.
    for name in groups:
        path = entitlement_path(name)
        rights = plist(root/path)
        check_rights(name, rights, 'source')
        if name in extensions:
            check(set(rights) == {groups_key}, f'{name}: unexpected entitlement')
            check_extension(name, plist(root/name/'Info.plist'))
    if sys.platform != 'darwin':
        return
    project = root/'Lukas.xcodeproj/project.pbxproj'
    objects = plistlib.loads(subprocess.check_output(
        ['plutil', '-convert', 'xml1', '-o', '-', str(project)]))['objects']
    targets = {obj['name']: obj for obj in objects.values() if obj['isa'] == 'PBXNativeTarget'}
    for name in groups:
        check(name in targets, f'{name}: missing target')
        target = targets[name]
        configs = objects[target['buildConfigurationList']]['buildConfigurations']
        check({objects[key]['name'] for key in configs} >= {'Debug', 'Release'},
              f'{name}: missing configuration')
        for key in configs:
            settings = objects[key]['buildSettings']
            path = entitlement_path(name)
            check(settings.get('PRODUCT_BUNDLE_IDENTIFIER') == bundle_id(name) and
                  settings.get('CODE_SIGN_ENTITLEMENTS[sdk=iphoneos*]') == path and
                  settings.get('CODE_SIGN_STYLE') == 'Automatic',
                  f"{name}: incorrect signing settings in {objects[key]['name']}")
    phases = [objects[key] for key in targets['Lukas']['buildPhases']]
    embedded = [objects[file]['fileRef'] for phase in phases
                if phase['isa'] == 'PBXCopyFilesBuildPhase' and str(phase['dstSubfolderSpec']) == '13'
                for file in phase['files']]
    check(sorted(embedded) == sorted(targets[name]['productReference'] for name in extensions),
          'Incorrect embedded app extensions')


def check_extension(name, info):
    point = info.get('NSExtension', {})
    check(point.get('NSExtensionPointIdentifier') == extensions[name],
          f'{name}: wrong extension point')
    if name == 'VoiceScreen':
        # ReplayKit reads this directly under NSExtension. Nesting it in
        # NSExtensionAttributes builds successfully but fails Apple validation (90362).
        check(point.get('RPBroadcastProcessMode') == 'RPBroadcastProcessModeSampleBuffer',
              'VoiceScreen: expected RPBroadcastProcessModeSampleBuffer directly under NSExtension')


def signed_entitlements(name, bundle):
    # On current macOS the default display is a human-readable [Dict], not a plist.
    # Exercise the identical reader on CI's ad hoc archive and the distribution IPA.
    raw = subprocess.check_output(
        ['codesign', '--display', '--entitlements', '-', '--xml', str(bundle)])
    try:
        rights = plistlib.loads(raw)
    except (plistlib.InvalidFileException, ValueError):
        raise SystemExit(f'{name}: codesign did not return valid entitlement XML') from None
    check(isinstance(rights, dict) and rights, f'{name}: missing signed entitlements')
    return rights


def check_distribution(name, bundle, team, signed):
    profile = plistlib.loads(subprocess.check_output(
        ['security', 'cms', '-D', '-i', str(bundle/'embedded.mobileprovision')]))
    allowed = profile['Entitlements']
    check(profile['ExpirationDate'] > datetime.now(timezone.utc).replace(tzinfo=None),
          f'{name}: expired provisioning profile')
    check(profile.get('TeamIdentifier') == [team] and 'iOS' in profile.get('Platform', []),
          f'{name}: wrong team or platform')
    check('ProvisionedDevices' not in profile and not profile.get('ProvisionsAllDevices')
          and allowed.get('beta-reports-active') is True, f'{name}: expected App Store profile')
    # Older App ID prefixes can differ from the team identifier.
    identifiers = {f'{prefix}.{bundle_id(name)}' for prefix in profile['ApplicationIdentifierPrefix']}
    check(signed.get('application-identifier') == allowed.get('application-identifier') in identifiers,
          f'{name}: wrong signed or provisioned app identifier')
    for rights in (allowed, signed):
        check(rights.get('com.apple.developer.team-identifier') == team
              and not rights.get('get-task-allow'), f'{name}: incorrect signing team or debug rights')
    check_rights(name, signed, 'distribution')
    check(sorted(allowed.get(groups_key, [])) == sorted(groups[name]),
          f'{name}: profile has incorrect groups')
    if name == 'Lukas':
        check(allowed.get('aps-environment') == 'production' and
              any(value in allowed.get(signin_key, []) for value in ('Default', '*')),
              'Profile does not allow production push and Apple sign-in')
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(['codesign', '--display', '--extract-certificates', str(bundle.resolve())],
                       cwd=work, check=True)
        check((Path(work)/'codesign0').read_bytes() in profile['DeveloperCertificates'],
              f'{name}: profile does not contain signing certificate')


def check_package(app, team=None):
    info = plist(app/'Info.plist')
    check(info.get('LukasCloud', '') == a.cloud, 'Unexpected packaged host')
    versions = ('CFBundleShortVersionString', 'CFBundleVersion')
    check(all(info.get(k) for k in versions), 'Missing app version or build number')
    if team:
        check(info['CFBundleVersion'] == a.build_number, 'Export changed the reserved build number')
    plugins = app/'PlugIns'
    check({p.name for p in plugins.glob('*.appex')} == {n+'.appex' for n in extensions},
          'Unexpected or missing app extensions')
    for name in [*extensions, 'Lukas']:
        bundle = app if name == 'Lukas' else plugins/(name+'.appex')
        item = plist(bundle/'Info.plist')
        check(item.get('CFBundleIdentifier') == bundle_id(name), f'{name}: incorrect bundle ID')
        check(all(item.get(k) == info[k] for k in versions), f'{name}: version or build mismatch')
        if name in extensions:
            check_extension(name, item)
        # The archive has an ad hoc signature. Only the exported IPA has distribution profiles.
        subprocess.run(['codesign', '--verify', '--strict', str(bundle)], check=True)
        signed = signed_entitlements(name, bundle)
        if team:
            check_distribution(name, bundle, team, signed)
        else:
            check_rights(name, signed, 'archive')


check_sources()
if a.payload:
    check(a.team and a.build_number, 'Export check needs a team and build number')
    check([p.name for p in a.payload.glob('*.app')] == ['Lukas.app'], 'Unexpected IPA payload')
    check_package(a.payload/'Lukas.app', a.team)
    print('Distribution signatures, profiles and entitlements checked for all three targets')

if a.archive:
    app=a.archive/'Products/Applications/Lukas.app'
    actual=plist(app/'Info.plist')
    check_package(app)
    check(plist(app/'PrivacyInfo.xcprivacy')==plist(sources[0 if a.cloud else 1]),'Incorrect archived manifest')
    check(all(actual.get(k) for k in usage),'Archived usage descriptions missing')
    check(int(re.search(r'iphoneos(\d+)',actual['DTSDKName'])[1])>=26,'SDK below 26')
    check(actual['UIDeviceFamily']==[1],'Review iPad screenshots')
    print('Archive signatures, IDs, versions, host, SDK, purpose strings and manifest checked')
print('Source privacy profiles, selection and purpose strings OK')
