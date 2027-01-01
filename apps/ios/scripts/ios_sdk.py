# SPDX-License-Identifier: AGPL-3.0-only
"""Check the Apple metadata in the built app, not just the runner label."""
import json
import re
import sys


def check_device_sdk(name, info):
    sdk = re.fullmatch(r'iphoneos([1-9][0-9]*)(?:\.[0-9]+){0,2}', str(info.get('DTSDKName', '')))
    if not sdk or int(sdk[1]) < 27:
        raise SystemExit(f'{name}: iOS 27 or later device SDK required')
    # Xcode records 27.2 as 2720. The deployment target remains independent of the SDK.
    xcode = str(info.get('DTXcode', ''))
    if not re.fullmatch(r'[0-9]{4}', xcode) or int(xcode) < 2700:
        raise SystemExit(f'{name}: Xcode 27 or later required')
    if not re.fullmatch(r'17(?:\.0){0,2}', str(info.get('MinimumOSVersion', ''))):
        raise SystemExit(f'{name}: review the change to iOS 17 compatibility')
    print(f"{name}: {info['DTSDKName']}, Xcode {xcode}, minimum iOS {info['MinimumOSVersion']}")


def simulator_id(devices, sdk, device):
    # The same phone name can occur in several installed runtimes.
    runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-' + sdk.replace('.', '-')
    for item in devices.get(runtime, []):
        if item.get('isAvailable') and device in (item['name'], item['udid']):
            return item['udid']
    return ''


if __name__ == '__main__':
    print(simulator_id(json.load(sys.stdin)['devices'], sys.argv[1], sys.argv[2]))
